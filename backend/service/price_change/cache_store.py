"""Tiny dependency-free Upstash Redis (REST) client with graceful fallback.

Used as a shared L2 cache across serverless instances. When no Upstash/Vercel KV
env vars are configured (e.g. local dev), every call returns None / False so
callers transparently fall back to in-memory / file-based behaviour.

Env vars (either naming scheme works):
  UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN   (Upstash native)
  KV_REST_API_URL        / KV_REST_API_TOKEN          (Vercel KV integration)
"""

import logging
import os
import threading
from typing import List, Optional

import requests

logger = logging.getLogger(__name__)

_REST_TIMEOUT = 4  # seconds — keep short, this sits in the request path
_KEY_PREFIX = "gah:"  # GlobalAssetHistory namespace

_BASE_URL = (os.getenv("UPSTASH_REDIS_REST_URL") or os.getenv("KV_REST_API_URL") or "").rstrip("/")
_TOKEN = os.getenv("UPSTASH_REDIS_REST_TOKEN") or os.getenv("KV_REST_API_TOKEN") or ""

_local = threading.local()


def is_enabled() -> bool:
    return bool(_BASE_URL and _TOKEN)


def ping() -> bool:
    """Round-trip PING to confirm the cache is actually reachable (not merely
    configured). Returns False when disabled or on any error."""
    return _command(["PING"]) == "PONG"


def _session() -> requests.Session:
    s = getattr(_local, "session", None)
    if s is None:
        s = requests.Session()
        s.headers.update({"Authorization": f"Bearer {_TOKEN}"})
        _local.session = s
    return s


def _command(args: List[str]):
    """Run one Redis command via the Upstash REST endpoint. Returns the raw
    `result` value, or None on any failure (network, auth, redis error)."""
    if not is_enabled():
        return None
    try:
        resp = _session().post(_BASE_URL, json=args, timeout=_REST_TIMEOUT)
        resp.raise_for_status()
        payload = resp.json()
    except Exception as e:  # noqa: BLE001 — never let cache layer break a request
        logger.warning("Upstash command %s failed: %s", args[0], e)
        return None
    if isinstance(payload, dict) and payload.get("error"):
        logger.warning("Upstash command %s error: %s", args[0], payload["error"])
        return None
    return payload.get("result") if isinstance(payload, dict) else None


def cache_get(key: str) -> Optional[str]:
    result = _command(["GET", _KEY_PREFIX + key])
    return result if isinstance(result, str) else None


def cache_set(key: str, value: str, ttl_seconds: int) -> bool:
    result = _command(["SET", _KEY_PREFIX + key, value, "EX", str(int(ttl_seconds))])
    return result == "OK"


def cache_incr(key: str) -> Optional[int]:
    result = _command(["INCR", _KEY_PREFIX + key])
    try:
        return int(result) if result is not None else None
    except (TypeError, ValueError):
        return None


def cache_del(key: str) -> bool:
    result = _command(["DEL", _KEY_PREFIX + key])
    return isinstance(result, int) and result > 0


def cache_expire(key: str, ttl_seconds: int) -> bool:
    result = _command(["EXPIRE", _KEY_PREFIX + key, str(int(ttl_seconds))])
    return result == 1


def cache_lpush(key: str, value: str) -> Optional[int]:
    result = _command(["LPUSH", _KEY_PREFIX + key, value])
    try:
        return int(result) if result is not None else None
    except (TypeError, ValueError):
        return None


def cache_lrange(key: str, start: int, stop: int) -> List[str]:
    result = _command(["LRANGE", _KEY_PREFIX + key, str(int(start)), str(int(stop))])
    return [v for v in result if isinstance(v, str)] if isinstance(result, list) else []


def cache_ltrim(key: str, start: int, stop: int) -> bool:
    result = _command(["LTRIM", _KEY_PREFIX + key, str(int(start)), str(int(stop))])
    return result == "OK"


def cache_lrem(key: str, count: int, value: str) -> Optional[int]:
    result = _command(["LREM", _KEY_PREFIX + key, str(int(count)), value])
    try:
        return int(result) if result is not None else None
    except (TypeError, ValueError):
        return None


def cache_sadd(key: str, value: str) -> Optional[int]:
    result = _command(["SADD", _KEY_PREFIX + key, value])
    try:
        return int(result) if result is not None else None
    except (TypeError, ValueError):
        return None


def cache_scard(key: str) -> Optional[int]:
    result = _command(["SCARD", _KEY_PREFIX + key])
    try:
        return int(result) if result is not None else None
    except (TypeError, ValueError):
        return None


def cache_smembers(key: str) -> List[str]:
    result = _command(["SMEMBERS", _KEY_PREFIX + key])
    return [value for value in result if isinstance(value, str)] if isinstance(result, list) else []


def cache_hincrby(key: str, field: str, amount: int = 1) -> Optional[int]:
    """Increment a hash field by amount. Returns the new value or None on failure."""
    result = _command(["HINCRBY", _KEY_PREFIX + key, field, str(int(amount))])
    try:
        return int(result) if result is not None else None
    except (TypeError, ValueError):
        return None


def cache_hgetall(key: str, *, strict: bool = False) -> dict:
    """Get hash fields. Strict reads raise on failure instead of returning empty data.
    Upstash REST returns hash data as a flat list: [k1, v1, k2, v2, ...]."""
    result = _command(["HGETALL", _KEY_PREFIX + key])
    try:
        return _decode_hash(result)
    except ValueError:
        if strict:
            raise RuntimeError("Redis hash read unavailable") from None
        return {}


def _decode_hash(result) -> dict:
    if isinstance(result, dict):
        return result
    if not isinstance(result, list) or len(result) % 2:
        raise ValueError("Missing or invalid Redis hash")
    data = {}
    for i in range(0, len(result), 2):
        if i + 1 < len(result):
            data[result[i]] = result[i + 1]
    return data


def cache_count_with_ttl(key: str, field: str, ttl_seconds: int) -> bool:
    """Increment and expire together so a disconnected client cannot leave permanent keys."""
    script = ("redis.call('HINCRBY', KEYS[1], ARGV[1], 1) "
              "return redis.call('EXPIRE', KEYS[1], ARGV[2])")
    return _command(["EVAL", script, "1", _KEY_PREFIX + key, field, str(ttl_seconds)]) == 1


def cache_hashes(keys: List[str]) -> Optional[List[dict]]:
    """Read several small hashes in one round trip. Never rank partial results."""
    if not is_enabled():
        return None
    commands = [["HGETALL", _KEY_PREFIX + key] for key in keys]
    try:
        response = _session().post(_BASE_URL + "/pipeline", json=commands, timeout=_REST_TIMEOUT)
        response.raise_for_status()
        results = response.json()
        if not isinstance(results, list) or len(results) != len(keys):
            return None
        return [_decode_hash(item["result"]) for item in results]
    except (requests.RequestException, TypeError, ValueError, KeyError):
        return None
