"""Daily aggregate counts only. No queries or visitor identifiers."""
from collections import Counter
from datetime import datetime, timedelta, timezone

from . import cache_store
from .config import coingecko_ids

_WINDOW = 7
_MIN_SEARCHES = 3
_MIN_COINS = 3
_MAX_COINS = 5
_MARKET_TZ = timezone(timedelta(hours=8))


def _keys():
    today = datetime.now(_MARKET_TZ).date()
    return [f"crypto_search:{today - timedelta(days=i)}" for i in range(_WINDOW)]


def record_search(symbol: str) -> bool:
    if symbol not in coingecko_ids() or not cache_store.is_enabled():
        return False
    return cache_store.cache_count_with_ttl(_keys()[0], symbol, _WINDOW * 86400)


def trending_symbols() -> list[str]:
    daily = cache_store.cache_hashes(_keys())
    if not daily:
        return []
    counts = Counter()
    allowed = coingecko_ids()
    for day in daily:
        for symbol, count in day.items():
            if symbol in allowed and str(count).isdecimal():
                counts[symbol] += int(count)
    ranked = sorted((s for s in counts if counts[s] >= _MIN_SEARCHES), key=lambda s: (-counts[s], s))
    return ranked[:_MAX_COINS] if len(ranked) >= _MIN_COINS else []
