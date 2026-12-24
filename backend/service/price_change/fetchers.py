"""Market data fetchers for stocks, crypto, and China A-share indices."""

import json
import logging
import math
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .common import (
    BINANCE_MAX_LIMIT,
    REQUEST_TIMEOUT,
    YAHOO_BASE,
    PriceSeries,
    ThreadLocalSession,
    empty_series,
    normalize_asset_symbol,
    series_from_points,
)
from .config import binance_base_url, coingecko_base_url, coingecko_ids, okx_base_url
from .calculations import _compute_yearly_returns
from .homepage_quotes import quote_number

logger = logging.getLogger(__name__)
_session = ThreadLocalSession()
_session.headers.update({"User-Agent": "Mozilla/5.0"})
_HOME_QUOTE_TIMEOUT = 6

try:
    import yfinance as _yf
    _HAS_YFINANCE = True
except ImportError:
    _HAS_YFINANCE = False

# ---------------------------------------------------------------------------
# Stock fetcher — Yahoo Finance
# ---------------------------------------------------------------------------

def _parse_yahoo_dividends(result: Dict) -> List[Dict]:
    """Normalize Yahoo chart dividend events into timestamp/amount pairs."""
    raw_events = result.get("events", {}).get("dividends", {})
    if not isinstance(raw_events, dict):
        return []

    dividends = []
    for event_key, event in raw_events.items():
        if not isinstance(event, dict):
            continue
        try:
            timestamp = int(event.get("date", event_key))
            amount = float(event["amount"])
        except (KeyError, TypeError, ValueError):
            continue
        if timestamp <= 0 or not math.isfinite(amount) or amount <= 0:
            continue
        dividends.append({"timestamp": timestamp, "amount": amount})
    dividends.sort(key=lambda item: item["timestamp"])
    return dividends


def _fetch_stock(symbol: str) -> Dict[str, float]:
    """Fetch yearly returns for a stock symbol.

    Tries direct Yahoo Finance chart API first (lightweight),
    falls back to yfinance for better cookie/crumb handling.
    """
    series = _fetch_daily_series_stock(symbol)
    if series.error:
        return {}
    return _compute_yearly_returns(series.timestamps, series.closes)


def _fetch_stock_yfinance(symbol: str) -> Dict[str, float]:
    """Fetch via yfinance library (handles cookies/crumbs/rate limits)."""
    try:
        ticker = _yf.Ticker(symbol)
        hist = ticker.history(period="max")
        if hist.empty:
            logger.warning("yfinance returned empty for %s", symbol)
            return {}

        timestamps = [int(t.timestamp()) for t in hist.index]
        # yfinance versions handle auto_adjust differently; be safe:
        # use Adj Close if available (includes dividends), fall back to Close
        if "Adj Close" in hist.columns and not hist["Adj Close"].isna().all():
            closes = hist["Adj Close"].tolist()
        else:
            closes = hist["Close"].tolist()
        return _compute_yearly_returns(timestamps, closes)
    except Exception as e:
        logger.error("yfinance failed for %s: %s", symbol, e)
        return {}


def _fetch_stock_direct(symbol: str) -> Dict[str, float]:
    """Fetch via direct Yahoo Finance chart API (no authentication)."""
    try:
        resp = _session.get(
            f"{YAHOO_BASE}/{symbol}",
            params={
                "period1": 0,
                "period2": int(time.time()),
                "interval": "1d",
            },
            timeout=REQUEST_TIMEOUT,
        )
        resp.raise_for_status()
        data = resp.json()
    except Exception as e:
        logger.error("Direct Yahoo fetch failed for %s: %s", symbol, e)
        return {}

    try:
        result = data["chart"]["result"][0]
        timestamps = result["timestamp"]
        # Prefer adjclose over close for total-return accuracy (includes dividends)
        adjclose = result.get("indicators", {}).get("adjclose")
        if adjclose and adjclose[0].get("adjclose"):
            closes = adjclose[0]["adjclose"]
        else:
            closes = result["indicators"]["quote"][0]["close"]
    except (KeyError, IndexError, TypeError):
        logger.error("Unexpected Yahoo response format for %s", symbol)
        return {}

    return _compute_yearly_returns(timestamps, closes)


def _fetch_daily_series_stock(symbol: str) -> PriceSeries:
    """Fetch daily close data for a stock via Yahoo, with yfinance fallback."""
    direct = _fetch_daily_series_stock_direct(symbol)
    if not direct.error:
        return direct

    if _HAS_YFINANCE:
        yf_series = _fetch_daily_series_stock_yfinance(symbol)
        if not yf_series.error:
            return yf_series
        return empty_series(
            source="yahoo/yfinance",
            error=f"{direct.error}; {yf_series.error}",
        )

    return direct


def _normalize_exchange_day_timestamp(
    ts: int,
    tz_name: Optional[str] = None,
    gmtoffset: Optional[int] = None,
) -> int:
    """Convert an exchange timestamp to UTC midnight of the exchange-local trading date."""
    tz = timezone.utc
    if tz_name:
        try:
            tz = ZoneInfo(str(tz_name))
        except (ValueError, ZoneInfoNotFoundError):
            tz = timezone.utc
    elif gmtoffset is not None:
        try:
            tz = timezone(timedelta(seconds=int(gmtoffset)))
        except (TypeError, ValueError):
            tz = timezone.utc
    local_day = datetime.fromtimestamp(ts, tz=tz).date()
    return int(datetime.combine(local_day, datetime.min.time(), tzinfo=timezone.utc).timestamp())


def _fetch_daily_series_stock_direct(symbol: str) -> PriceSeries:
    try:
        resp = _session.get(
            f"{YAHOO_BASE}/{symbol}",
            params={
                "period1": 0,
                "period2": int(time.time()),
                "interval": "1d",
                "events": "div,splits",
            },
            timeout=REQUEST_TIMEOUT,
        )
        resp.raise_for_status()
        data = resp.json()
    except Exception as e:
        logger.error("Yahoo daily fetch failed for %s: %s", symbol, e)
        return empty_series("yahoo", str(e))

    try:
        result = data["chart"]["result"][0]
        meta = result.get("meta") or {}
        tz_name = meta.get("exchangeTimezoneName")
        gmtoffset = meta.get("gmtoffset")
        raw_timestamps = result["timestamp"]
        timestamps = [
            _normalize_exchange_day_timestamp(ts, tz_name=tz_name, gmtoffset=gmtoffset)
            for ts in raw_timestamps
        ]
        quote = result["indicators"]["quote"][0]
        raw_closes = quote["close"]
        adjclose = result.get("indicators", {}).get("adjclose")
        if adjclose and adjclose[0].get("adjclose"):
            closes = adjclose[0]["adjclose"]
        else:
            closes = raw_closes
        opens = quote.get("open")
        highs = quote.get("high")
        lows = quote.get("low")
        volumes = quote.get("volume")
        dividends = _parse_yahoo_dividends(result)
    except (KeyError, IndexError, TypeError) as e:
        logger.error("Unexpected Yahoo response for %s", symbol)
        return empty_series("yahoo", f"unexpected response: {e}")

    if not timestamps:
        return empty_series("yahoo", "empty data")
    return series_from_points(
        timestamps,
        closes,
        "yahoo",
        opens=opens,
        highs=highs,
        lows=lows,
        volumes=volumes,
        raw_closes=raw_closes,
        dividends=dividends,
    )


def _fetch_daily_series_stock_yfinance(symbol: str) -> PriceSeries:
    try:
        ticker = _yf.Ticker(symbol)
        hist = ticker.history(period="max", auto_adjust=False)
        if hist.empty:
            logger.warning("yfinance returned empty for %s", symbol)
            return empty_series("yfinance", "empty data")

        timestamps = [
            int(datetime(t.year, t.month, t.day, tzinfo=timezone.utc).timestamp())
            for t in hist.index
        ]
        if "Adj Close" in hist.columns and not hist["Adj Close"].isna().all():
            closes = hist["Adj Close"].tolist()
        else:
            closes = hist["Close"].tolist()
        raw_closes = hist["Close"].tolist() if "Close" in hist.columns else closes
        opens = hist["Open"].tolist() if "Open" in hist.columns else None
        highs = hist["High"].tolist() if "High" in hist.columns else None
        lows = hist["Low"].tolist() if "Low" in hist.columns else None
        volumes = hist["Volume"].tolist() if "Volume" in hist.columns else None
        dividends = []
        if "Dividends" in hist.columns:
            for event_date, amount in hist["Dividends"].items():
                try:
                    numeric_amount = float(amount)
                    timestamp = int(event_date.timestamp())
                except (TypeError, ValueError, OverflowError):
                    continue
                if math.isfinite(numeric_amount) and numeric_amount > 0:
                    dividends.append({"timestamp": timestamp, "amount": numeric_amount})
        return series_from_points(
            timestamps,
            closes,
            "yfinance",
            opens=opens,
            highs=highs,
            lows=lows,
            volumes=volumes,
            raw_closes=raw_closes,
            dividends=dividends,
        )
    except Exception as e:
        logger.error("yfinance daily fetch failed for %s: %s", symbol, e)
        return empty_series("yfinance", str(e))


def _fetch_hk_stock(symbol: str) -> Dict[str, float]:
    """Fetch yearly returns for a Hong Kong listing through Yahoo Finance."""
    series = _fetch_daily_series_hk_stock(symbol)
    if series.error:
        return {}
    return _compute_yearly_returns(series.timestamps, series.closes)


def _fetch_daily_series_hk_stock(symbol: str) -> PriceSeries:
    """Fetch a Hong Kong listing using its canonical Yahoo ``.HK`` symbol."""
    return _fetch_daily_series_stock(normalize_asset_symbol(symbol, "hk_stock"))


def _fetch_global_stock(symbol: str) -> Dict[str, float]:
    """Fetch yearly returns for an international Yahoo Finance listing."""
    return _fetch_stock(normalize_asset_symbol(symbol, "global_stock"))


def _fetch_daily_series_global_stock(symbol: str) -> PriceSeries:
    """Fetch an international listing while preserving its exchange suffix."""
    return _fetch_daily_series_stock(normalize_asset_symbol(symbol, "global_stock"))


# ---------------------------------------------------------------------------
# Crypto fetcher — Binance (primary) + CoinGecko (fallback)
# ---------------------------------------------------------------------------

def _binance_pair(symbol: str) -> str:
    s = symbol.upper().strip()
    return s if s.endswith("USDT") else s + "USDT"


def _binance_home_pair(symbol: str) -> str:
    # Binance migrated Toncoin to GRAM at a 1:1 ratio in June 2026.
    return _binance_pair("GRAM" if symbol in {"TON", "TONUSDT"} else symbol)


def fetch_binance_home_quotes(symbols: list[str], _previous: dict) -> list[dict]:
    """Fetch a batch of 24h rolling ticker quotes matching Binance's default display."""
    base_url = binance_base_url()
    pairs = {_binance_home_pair(symbol): symbol for symbol in symbols if symbol.isascii() and symbol.isalnum()}
    if not pairs:
        return []
    response = _session.get(
        f"{base_url}/api/v3/ticker/24hr",
        params={"symbols": json.dumps(list(pairs), separators=(",", ":"))},
        timeout=_HOME_QUOTE_TIMEOUT,
    )
    response.raise_for_status()
    fetched = datetime.now(timezone.utc)
    quotes = []
    for row in response.json():
        symbol = pairs.get(row.get("symbol"))
        price = quote_number(row.get("lastPrice"))
        if not symbol or not price or price <= 0 or not row.get("count"):
            continue
        change_pct = quote_number(row.get("priceChangePercent"))
        close_time_ms = quote_number(row.get("closeTime"))
        trade_time = close_time_ms / 1000.0 if close_time_ms and close_time_ms > 0 else None
        trade_dt = datetime.fromtimestamp(trade_time, tz=timezone.utc) if trade_time else fetched
        quote = {
            "symbol": symbol,
            "price": price,
            "change_pct": change_pct,
            "trade_date": trade_dt.date().isoformat(),
            "turnover": quote_number(row.get("quoteVolume")),
            "currency": "USDT",
            "fetched_ts": fetched.timestamp(),
        }
        if trade_time is not None:
            quote["trade_time"] = trade_time
        quotes.append(quote)
    return quotes


def _fetch_crypto(symbol: str) -> Dict[str, float]:
    """Fetch yearly returns for crypto via Binance → OKX → CoinGecko."""
    series = _fetch_daily_series_crypto(symbol)
    if series.error:
        return {}
    return _compute_yearly_returns(series.timestamps, series.closes)


def _fetch_crypto_binance(symbol: str) -> Dict[str, float]:
    """Fetch yearly returns via Binance public klines API."""
    pair = _binance_pair(symbol)
    base_url = binance_base_url()
    all_klines: List[list] = []
    start_ms = int(datetime(2013, 1, 1, tzinfo=timezone.utc).timestamp() * 1000)

    for _ in range(20):  # max 20 requests = ~55 years of daily data
        try:
            resp = _session.get(
                f"{base_url}/api/v3/klines",
                params={
                    "symbol": pair,
                    "interval": "1d",
                    "startTime": start_ms,
                    "limit": BINANCE_MAX_LIMIT,
                },
                timeout=REQUEST_TIMEOUT,
            )
            resp.raise_for_status()
            klines = resp.json()
            if not klines or not isinstance(klines, list):
                break
            all_klines.extend(klines)
            if len(klines) < BINANCE_MAX_LIMIT:
                break
            start_ms = klines[-1][0] + 1
            time.sleep(0.05)
        except Exception as e:
            logger.error("Binance fetch failed for %s via %s: %s", pair, base_url, e)
            break

    if not all_klines:
        return {}

    timestamps = [k[0] // 1000 for k in all_klines]  # ms → s
    closes = [float(k[4]) for k in all_klines]
    return _compute_yearly_returns(timestamps, closes)


def _fetch_daily_series_crypto_binance(symbol: str) -> PriceSeries:
    """Fetch daily close data for crypto via Binance."""
    pair = _binance_pair(symbol)
    base_url = binance_base_url()
    all_klines: List[list] = []
    start_ms = int(datetime(2013, 1, 1, tzinfo=timezone.utc).timestamp() * 1000)

    for _ in range(20):
        try:
            resp = _session.get(
                f"{base_url}/api/v3/klines",
                params={"symbol": pair, "interval": "1d", "startTime": start_ms, "limit": BINANCE_MAX_LIMIT},
                timeout=REQUEST_TIMEOUT,
            )
            resp.raise_for_status()
            klines = resp.json()
            if not klines or not isinstance(klines, list):
                break
            all_klines.extend(klines)
            if len(klines) < BINANCE_MAX_LIMIT:
                break
            start_ms = klines[-1][0] + 1
            time.sleep(0.05)
        except Exception as e:
            logger.error("Binance daily fetch failed for %s: %s", pair, e)
            return empty_series("binance", str(e))

    if not all_klines:
        return empty_series("binance", "empty data")

    timestamps = [k[0] // 1000 for k in all_klines]
    opens = [float(k[1]) for k in all_klines]
    highs = [float(k[2]) for k in all_klines]
    lows = [float(k[3]) for k in all_klines]
    closes = [float(k[4]) for k in all_klines]
    volumes = [float(k[5]) for k in all_klines]
    return series_from_points(timestamps, closes, "binance", opens=opens, highs=highs, lows=lows, volumes=volumes)


def _okx_pair(symbol: str) -> str:
    s = symbol.upper().strip()
    return f"{s}-USDT"


def _fetch_crypto_okx(symbol: str) -> Dict[str, float]:
    """Fetch yearly returns via OKX public history-candles API.

    Paginates backwards using the 'before' parameter (max 100 per page).
    """
    pair = _okx_pair(symbol)
    base_url = okx_base_url()
    all_candles: List[list] = []

    for _ in range(100):  # max 100 pages = 10000 days = ~27 years
        try:
            params: Dict = {
                "instId": pair,
                "bar": "1Dutc",
                "limit": "100",
            }
            if all_candles:
                # OKX returns newest-first; use oldest candle's ts for pagination
                params["before"] = str(all_candles[-1][0])

            resp = _session.get(
                f"{base_url}/api/v5/market/history-candles",
                params=params,
                timeout=REQUEST_TIMEOUT,
            )
            resp.raise_for_status()
            body = resp.json()
            if body.get("code") != "0":
                logger.warning("OKX API error for %s: %s", pair, body.get("msg"))
                break

            candles = body.get("data", [])
            if not candles:
                break
            all_candles.extend(candles)
            if len(candles) < 100:
                break
            time.sleep(0.1)
        except Exception as e:
            logger.error("OKX fetch failed for %s: %s", pair, e)
            break

    if not all_candles:
        return {}

    # OKX returns newest-first; reverse to oldest-first for compute
    all_candles.reverse()
    timestamps = [int(c[0]) // 1000 for c in all_candles]  # ms → s
    closes = [float(c[4]) for c in all_candles]
    return _compute_yearly_returns(timestamps, closes)


def _fetch_daily_series_crypto_okx(symbol: str) -> PriceSeries:
    """Fetch daily close data for crypto via OKX."""
    pair = _okx_pair(symbol)
    base_url = okx_base_url()
    all_candles: List[list] = []

    for _ in range(100):
        try:
            params: Dict = {"instId": pair, "bar": "1Dutc", "limit": "100"}
            if all_candles:
                params["before"] = str(all_candles[-1][0])
            resp = _session.get(
                f"{base_url}/api/v5/market/history-candles",
                params=params,
                timeout=REQUEST_TIMEOUT,
            )
            resp.raise_for_status()
            body = resp.json()
            if body.get("code") != "0":
                msg = body.get("msg") or "api error"
                logger.warning("OKX API error for %s: %s", pair, msg)
                return empty_series("okx", msg)
            candles = body.get("data", [])
            if not candles:
                break
            all_candles.extend(candles)
            if len(candles) < 100:
                break
            time.sleep(0.1)
        except Exception as e:
            logger.error("OKX daily fetch failed for %s: %s", pair, e)
            return empty_series("okx", str(e))

    if not all_candles:
        return empty_series("okx", "empty data")

    all_candles.reverse()
    timestamps = [int(c[0]) // 1000 for c in all_candles]
    opens = [float(c[1]) for c in all_candles]
    highs = [float(c[2]) for c in all_candles]
    lows = [float(c[3]) for c in all_candles]
    closes = [float(c[4]) for c in all_candles]
    volumes = [float(c[5]) for c in all_candles]
    return series_from_points(timestamps, closes, "okx", opens=opens, highs=highs, lows=lows, volumes=volumes)


def _fetch_crypto_coingecko(symbol: str) -> Dict[str, float]:
    """Fetch yearly returns via CoinGecko OHLC API."""
    ids = coingecko_ids()
    coin_id = ids.get(symbol.upper())
    if not coin_id:
        logger.warning("No CoinGecko ID mapping for %s in config", symbol)
        return {}

    base_url = coingecko_base_url()
    try:
        resp = _session.get(
            f"{base_url}/coins/{coin_id}/ohlc",
            params={"vs_currency": "usd", "days": "max"},
            timeout=REQUEST_TIMEOUT,
        )
        resp.raise_for_status()
        data = resp.json()
    except Exception as e:
        logger.error("CoinGecko fetch failed for %s (%s): %s", symbol, coin_id, e)
        return {}

    if not data or not isinstance(data, list):
        return {}

    timestamps = [int(item[0] / 1000) for item in data]  # ms → s
    closes = [float(item[4]) for item in data]

    return _compute_yearly_returns(timestamps, closes)


def _fetch_daily_series_crypto_coingecko(symbol: str) -> PriceSeries:
    """Fetch daily close data for crypto via CoinGecko OHLC."""
    ids = coingecko_ids()
    coin_id = ids.get(symbol.upper())
    if not coin_id:
        return empty_series("coingecko", "missing coin id mapping")

    base_url = coingecko_base_url()
    try:
        resp = _session.get(
            f"{base_url}/coins/{coin_id}/ohlc",
            params={"vs_currency": "usd", "days": "max"},
            timeout=REQUEST_TIMEOUT,
        )
        resp.raise_for_status()
        data = resp.json()
    except Exception as e:
        logger.error("CoinGecko daily fetch failed for %s (%s): %s", symbol, coin_id, e)
        return empty_series("coingecko", str(e))

    if not data or not isinstance(data, list):
        return empty_series("coingecko", "empty data")

    timestamps = [int(item[0] / 1000) for item in data]
    opens = [float(item[1]) for item in data]
    highs = [float(item[2]) for item in data]
    lows = [float(item[3]) for item in data]
    closes = [float(item[4]) for item in data]
    return series_from_points(timestamps, closes, "coingecko", opens=opens, highs=highs, lows=lows)


def _fetch_daily_series_crypto(symbol: str) -> PriceSeries:
    """Fetch crypto daily close data via Binance → OKX → CoinGecko."""
    errors = []
    for fetcher in (
        _fetch_daily_series_crypto_binance,
        _fetch_daily_series_crypto_okx,
        _fetch_daily_series_crypto_coingecko,
    ):
        series = fetcher(symbol)
        if not series.error:
            return series
        errors.append(f"{series.source}: {series.error}")
    logger.warning("All crypto data sources failed for %s", symbol)
    return empty_series("crypto", "; ".join(errors))


# ---------------------------------------------------------------------------
# Intraday fetchers used by the data-download tool
# ---------------------------------------------------------------------------

def _aggregate_intraday_hours(series: PriceSeries, hours: int) -> PriceSeries:
    """Aggregate an intraday series into fixed UTC hour buckets."""
    buckets: Dict[int, List[int]] = {}
    bucket_seconds = hours * 3600
    for index, timestamp in enumerate(series.timestamps):
        buckets.setdefault(timestamp // bucket_seconds * bucket_seconds, []).append(index)

    timestamps = []
    opens = []
    highs = []
    lows = []
    closes = []
    volumes = []
    for bucket, indices in sorted(buckets.items()):
        valid_closes = [series.closes[i] for i in indices if series.closes[i] is not None]
        if not valid_closes:
            continue
        bucket_opens = [series.opens[i] for i in indices if series.opens and i < len(series.opens) and series.opens[i] is not None]
        bucket_highs = [series.highs[i] for i in indices if series.highs and i < len(series.highs) and series.highs[i] is not None]
        bucket_lows = [series.lows[i] for i in indices if series.lows and i < len(series.lows) and series.lows[i] is not None]
        bucket_volumes = [series.volumes[i] for i in indices if series.volumes and i < len(series.volumes) and series.volumes[i] is not None]
        timestamps.append(bucket)
        opens.append(bucket_opens[0] if bucket_opens else valid_closes[0])
        highs.append(max(bucket_highs) if bucket_highs else max(valid_closes))
        lows.append(min(bucket_lows) if bucket_lows else min(valid_closes))
        closes.append(valid_closes[-1])
        volumes.append(sum(bucket_volumes) if bucket_volumes else None)
    return series_from_points(
        timestamps, closes, series.source or "intraday",
        opens=opens, highs=highs, lows=lows, volumes=volumes,
    )


def _fetch_intraday_crypto_binance(
    symbol: str, interval: str, start_date: date, end_date: date,
) -> PriceSeries:
    pair = _binance_pair(symbol)
    start_ms = int(datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc).timestamp() * 1000)
    end_exclusive = datetime.combine(end_date + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc)
    end_ms = int(end_exclusive.timestamp() * 1000) - 1
    all_klines: List[list] = []

    for _ in range(20):
        try:
            response = _session.get(
                f"{binance_base_url()}/api/v3/klines",
                params={
                    "symbol": pair,
                    "interval": interval,
                    "startTime": start_ms,
                    "endTime": end_ms,
                    "limit": BINANCE_MAX_LIMIT,
                },
                timeout=REQUEST_TIMEOUT,
            )
            response.raise_for_status()
            klines = response.json()
        except Exception as exc:
            return empty_series("binance", str(exc))
        if not klines or not isinstance(klines, list):
            break
        all_klines.extend(klines)
        next_start = int(klines[-1][0]) + 1
        if len(klines) < BINANCE_MAX_LIMIT or next_start > end_ms:
            break
        start_ms = next_start
        time.sleep(0.02)

    if not all_klines:
        return empty_series("binance", "empty intraday data")
    unique = {int(item[0]): item for item in all_klines}
    ordered = [unique[key] for key in sorted(unique)]
    return series_from_points(
        [int(item[0]) // 1000 for item in ordered],
        [float(item[4]) for item in ordered],
        "binance",
        opens=[float(item[1]) for item in ordered],
        highs=[float(item[2]) for item in ordered],
        lows=[float(item[3]) for item in ordered],
        volumes=[float(item[5]) for item in ordered],
    )


def _fetch_intraday_stock_yahoo(
    symbol: str, interval: str, start_date: date, end_date: date,
) -> PriceSeries:
    yahoo_interval = "1h" if interval == "4h" else interval
    period1 = int(datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc).timestamp())
    period2 = int(datetime.combine(end_date + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc).timestamp())
    try:
        response = _session.get(
            f"{YAHOO_BASE}/{symbol}",
            params={"period1": period1, "period2": period2, "interval": yahoo_interval},
            timeout=REQUEST_TIMEOUT,
        )
        response.raise_for_status()
        result = response.json()["chart"]["result"][0]
        quote = result["indicators"]["quote"][0]
        series = series_from_points(
            result["timestamp"], quote.get("close", []), "yahoo",
            opens=quote.get("open"), highs=quote.get("high"),
            lows=quote.get("low"), volumes=quote.get("volume"),
        )
    except Exception as exc:
        return empty_series("yahoo", str(exc))
    if not series.timestamps:
        return empty_series("yahoo", "empty intraday data")
    return _aggregate_intraday_hours(series, 4) if interval == "4h" else series


def fetch_intraday_series(
    symbol: str,
    asset_type: str,
    interval: str,
    start_date: date,
    end_date: date,
) -> PriceSeries:
    """Fetch exact intraday OHLCV bars for supported asset types."""
    if asset_type == "crypto":
        return _fetch_intraday_crypto_binance(symbol, interval, start_date, end_date)
    if asset_type in {"stock", "hk_stock", "global_stock"}:
        clean_symbol = normalize_asset_symbol(symbol, asset_type)
        return _fetch_intraday_stock_yahoo(clean_symbol, interval, start_date, end_date)
    if asset_type == "cn_stock":
        return empty_series(None, "intraday download is not supported for A-shares")
    return empty_series(None, f"unknown asset type: {asset_type}")


# ---------------------------------------------------------------------------
# China A-share fetchers — Tencent Finance (primary) + East Money (fallback)
# ---------------------------------------------------------------------------

_EAST_MONEY_URL = "https://push2his.eastmoney.com/api/qt/stock/kline/get"

_CN_SHANGHAI_INDEX_SYMBOLS = {
    "000001",  # SSE Composite
    "000016",  # SSE 50
    "000300",  # CSI 300
    "000905",  # CSI 500
}


def _cn_secid(symbol: str) -> str:
    """Map A-share code to East Money secid format."""
    s = symbol.strip().upper()
    # 000xxx / 600xxx → Shanghai (1.), 399xxx / 002xxx / 300xxx → Shenzhen (0.)
    if s.startswith("399"):
        return f"0.{s}"
    return f"1.{s}"


def _cn_stock_secid(code: str) -> str:
    """Map individual A-share stock code to East Money secid format.

    Individual stock exchange mapping (not indices):
    - Shenzhen (0.): 000xxx, 001xxx, 002xxx, 003xxx, 300xxx, 301xxx
    - Shanghai (1.): 600xxx, 601xxx, 603xxx, 605xxx, 688xxx
    """
    s = code.strip().upper()
    if s[:3] in ("000", "001", "002", "003", "300", "301"):
        return f"0.{s}"
    if s[:3] in ("600", "601", "603", "605", "688"):
        return f"1.{s}"
    # Default: fall back to index-style mapping
    return _cn_secid(s)


# Tencent Finance API
_TENCENT_KLINE_URL = "https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get"


def _cn_tencent_symbol(symbol: str) -> str:
    """Map A-share code to Tencent Finance symbol format.

    SSE (Shanghai): sh prefix — 000xxx indices, 5xxxxx ETFs, 6xxxxx main board, 688xxx STAR
    SZSE (Shenzhen): sz prefix — 002xxx, 300xxx, 301xxx, 399xxx, 1xxxxx ETFs
    """
    s = symbol.strip().upper()
    if s in _CN_SHANGHAI_INDEX_SYMBOLS:
        return f"sh{s}"
    if s[:3] in ("600", "601", "603", "605", "688"):
        return f"sh{s}"
    if s[:3] in ("002", "300", "301", "399"):
        return f"sz{s}"
    # SSE: 5xx ETFs, 6xx, 9xx
    if s.startswith(("5", "6", "9")):
        return f"sh{s}"
    # SZSE: 0xx, 1xx, 2xx, 3xx
    return f"sz{s}"


def fetch_tencent_home_quotes(symbols: list[str], _previous: dict) -> list[dict]:
    """Normalize Tencent's batch quote using the exchange-local quote date."""
    codes = {_cn_tencent_symbol(symbol): symbol for symbol in symbols
             if len(symbol) == 6 and symbol.isascii() and symbol.isdigit()}
    if not codes:
        return []
    response = _session.get(
        f"https://qt.gtimg.cn/q={','.join(codes)}",
        headers={"Referer": "https://gu.qq.com/"},
        timeout=_HOME_QUOTE_TIMEOUT,
    )
    response.raise_for_status()
    shanghai = timezone(timedelta(hours=8))
    now = datetime.now(shanghai)
    local_hhmm = now.hour * 100 + now.minute
    in_session = 930 <= local_hhmm < 1130 or 1300 <= local_hhmm < 1500
    quotes = []
    for line in response.content.decode("gb18030", errors="replace").splitlines():
        prefix, separator, payload = line.partition('="')
        symbol = codes.get(prefix.removeprefix("v_"))
        fields = payload.split("~")
        if not separator or not symbol or len(fields) <= 37:
            continue
        price, previous_close = map(quote_number, fields[3:5])
        if not price or price < 0 or not previous_close or previous_close < 0:
            continue
        try:
            trade = datetime.strptime(fields[30], "%Y%m%d%H%M%S").replace(tzinfo=shanghai)
        except ValueError:
            continue
        # Tencent f37 is turnover in units of 10,000 CNY.
        turnover = quote_number(fields[37])
        quotes.append({
            "symbol": symbol, "name": fields[1], "price": price,
            "change_pct": (price / previous_close - 1) * 100,
            "trade_time": trade.timestamp(), "trade_date": trade.date().isoformat(),
            "market_closed": trade.date() != now.date() or not in_session,
            "turnover": turnover * 10_000 if turnover is not None else None, "currency": "CNY",
        })
    return quotes


def _parse_east_money_klines(data: List[str]) -> tuple:
    """Parse East Money kline strings into (timestamps, closes, opens, highs, lows, volumes).

    Each kline: "2024-01-02,open,close,high,low,volume,amount,..."
    Volume at index 5 (lots for stocks, contracts for indices).
    """
    timestamps = []
    closes = []
    opens = []
    highs = []
    lows = []
    volumes = []
    for line in data:
        parts = line.split(",")
        if len(parts) < 5:
            continue
        try:
            # Date format 2024-01-02 → timestamp
            dt = datetime.strptime(parts[0], "%Y-%m-%d")
            # Replace with timezone-aware: treat as UTC date
            ts = int(dt.replace(tzinfo=timezone.utc).timestamp())
            timestamps.append(ts)
            opens.append(float(parts[1]))
            closes.append(float(parts[2]))
            highs.append(float(parts[3]))
            lows.append(float(parts[4]))
            # Volume at index 5 (may be empty string for indices)
            vol = parts[5] if len(parts) > 5 and parts[5] else None
            volumes.append(float(vol) if vol is not None else None)
        except (ValueError, IndexError):
            continue
    return timestamps, closes, opens, highs, lows, volumes


def _parse_east_money_klines_full(data: List[str]) -> list:
    """Parse East Money kline strings returning full OHLC + change_pct.

    Each kline: "date,open,close,high,low,volume,amount,amplitude,
                  change_pct,change_amount,turnover_rate"

    Returns list of dicts with keys:
        date_str, open, close, high, low, change_pct
    """
    results = []
    for line in data:
        parts = line.split(",")
        if len(parts) < 9:
            continue
        try:
            results.append({
                "date_str": parts[0],
                "open": float(parts[1]),
                "close": float(parts[2]),
                "high": float(parts[3]),
                "low": float(parts[4]),
                "change_pct": float(parts[8]) if parts[8] != "-" else 0.0,
            })
        except (ValueError, IndexError):
            continue
    return results


_EAST_MONEY_PARAMS = {
    "ut": "fa5fd1943c7b386f172d6893dbfd32bb",
    "fields1": "f1,f2,f3,f4,f5,f6",
    "fields2": "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61",
    "klt": "101",
    "fqt": "1",
    "end": "20500101",
}


def _fetch_cn_stock(symbol: str) -> Dict[str, float]:
    """Fetch yearly returns for A-share indices."""
    series = _fetch_daily_series_cn_stock(symbol)
    if series.error:
        return {}
    return _compute_yearly_returns(series.timestamps, series.closes)


def _fetch_daily_series_cn_stock_tencent(symbol: str) -> PriceSeries:
    """Fetch daily OHLCV data for A-share indices via Tencent Finance API.

    Paginates backwards: each request returns up to 640 bars ending at
    end_date.  Uses the earliest returned date as the next end_date until
    fewer than 640 bars come back (reached the beginning of data).
    """
    tencent_sym = _cn_tencent_symbol(symbol)
    all_rows: List[list] = []
    end_date = datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d")
    max_pages = 100  # safety valve for infinite loop

    for _ in range(max_pages):
        try:
            resp = _session.get(
                _TENCENT_KLINE_URL,
                params={
                    "param": f"{tencent_sym},day,,{end_date},640,qfq",
                },
                timeout=REQUEST_TIMEOUT,
            )
        except Exception as e:
            logger.error("Tencent fetch failed for %s (end=%s): %s", tencent_sym, end_date, e)
            reason = "connection failed" if "Max retries" in str(e) else str(e)
            return empty_series("tencent", reason[:80])

        if resp.status_code != 200:
            logger.error("Tencent returned HTTP %d for %s", resp.status_code, tencent_sym)
            return empty_series("tencent", f"HTTP {resp.status_code}")

        try:
            body = resp.json()
        except Exception as e:
            logger.error("Tencent JSON parse failed for %s: %s", tencent_sym, e)
            return empty_series("tencent", "invalid JSON response")

        if body.get("code") != 0:
            break

        data = body.get("data", {})
        stock_data = data.get(tencent_sym, {})
        days = stock_data.get("day") or stock_data.get("qfqday", [])
        if not days:
            break

        all_rows.extend(days)
        if len(days) < 640:
            break  # reached beginning of data

        # Next page: fetch bars ending just before the oldest bar we have
        end_date = days[0][0]  # oldest date in this page
        time.sleep(0.05)

    if not all_rows:
        return empty_series("tencent", "empty data")

    # Tencent kline format: [date, open, close, high, low, volume, {}, change%, amount, 0, 0]
    # Note: close comes before high in Tencent's format
    # Data arrives newest-first across pages, but each page is oldest→newest.
    # Collect then deduplicate by date and sort.
    seen_dates: set = set()
    rows: list = []
    for row in all_rows:
        date_str = row[0]
        if date_str in seen_dates:
            continue
        seen_dates.add(date_str)
        rows.append(row)

    timestamps = []
    opens = []
    highs = []
    lows = []
    closes = []
    volumes = []
    for row in rows:
        try:
            dt = datetime.strptime(row[0], "%Y-%m-%d")
            ts = int(dt.replace(tzinfo=timezone.utc).timestamp())
            timestamps.append(ts)
            opens.append(float(row[1]))
            closes.append(float(row[2]))
            highs.append(float(row[3]))
            lows.append(float(row[4]))
            # Tencent kline: index 5 = volume (lots for stocks, contracts for indices)
            vol = row[5] if len(row) > 5 and row[5] else None
            volumes.append(float(vol) if vol is not None else None)
        except (ValueError, IndexError, TypeError):
            continue

    if not timestamps:
        return empty_series("tencent", "parse failed")

    # Sort oldest-first
    combined = sorted(zip(timestamps, opens, highs, lows, closes, volumes))
    timestamps = [t for t, _, _, _, _, _ in combined]
    opens = [o for _, o, _, _, _, _ in combined]
    highs = [h for _, _, h, _, _, _ in combined]
    lows = [l for _, _, _, l, _, _ in combined]
    closes = [c for _, _, _, _, c, _ in combined]
    volumes = [v for _, _, _, _, _, v in combined]

    return series_from_points(timestamps, closes, "tencent", opens=opens, highs=highs, lows=lows, volumes=volumes)


def _fetch_daily_series_cn_stock(symbol: str) -> PriceSeries:
    """Fetch A-share daily data via Tencent Finance → East Money."""
    errors = []
    for fetcher in (
        _fetch_daily_series_cn_stock_tencent,
        _fetch_daily_series_cn_stock_eastmoney,
    ):
        series = fetcher(symbol)
        if not series.error:
            return series
        errors.append(f"{series.source}: {series.error}")
    logger.warning("All CN stock data sources failed for %s", symbol)
    return empty_series("cn_stock", "; ".join(errors))


def _fetch_daily_series_cn_stock_eastmoney(symbol: str) -> PriceSeries:
    """Fetch daily OHLCV data for A-share indices and stocks via East Money."""
    clean_symbol = symbol.strip().upper()
    secid = (
        _cn_secid(clean_symbol)
        if clean_symbol in _CN_SHANGHAI_INDEX_SYMBOLS
        else _cn_stock_secid(clean_symbol)
    )
    try:
        resp = _session.get(
            _EAST_MONEY_URL,
            params={**_EAST_MONEY_PARAMS, "secid": secid, "lmt": "5000"},
            timeout=REQUEST_TIMEOUT,
        )
        resp.raise_for_status()
        body = resp.json()
    except Exception as e:
        logger.error("East Money daily fetch failed for %s: %s", symbol, e)
        # Extract a short, human-readable reason — full URL + proxy stack is noise
        msg = str(e)
        if "Max retries exceeded" in msg:
            msg = "connection failed"
        elif "Timeout" in msg or "timeout" in msg:
            msg = "timeout"
        elif len(msg) > 60:
            # Take just the first sentence
            msg = msg.split(":")[0] if ":" in msg else msg[:60]
        return empty_series("eastmoney", msg)

    klines = (body.get("data") or {}).get("klines", [])
    if not klines:
        logger.warning("East Money returned no data for %s", symbol)
        return empty_series("eastmoney", "empty data")

    timestamps, closes, opens, highs, lows, volumes = _parse_east_money_klines(klines)
    if not timestamps:
        return empty_series("eastmoney", "parse failed")
    return series_from_points(timestamps, closes, "eastmoney", opens=opens, highs=highs, lows=lows, volumes=volumes)


def _fetch_daily_closes_cn_stock(symbol: str) -> tuple:
    """Fetch daily close data for A-share. Returns (timestamps, closes)."""
    series = _fetch_daily_series_cn_stock(symbol)
    return series.timestamps, series.closes



FETCHERS = {
    "crypto": _fetch_crypto,
    "stock": _fetch_stock,
    "hk_stock": _fetch_hk_stock,
    "global_stock": _fetch_global_stock,
    "cn_stock": _fetch_cn_stock,
}

DAILY_SERIES_FETCHERS = {
    "crypto": _fetch_daily_series_crypto,
    "stock": _fetch_daily_series_stock,
    "hk_stock": _fetch_daily_series_hk_stock,
    "global_stock": _fetch_daily_series_global_stock,
    "cn_stock": _fetch_daily_series_cn_stock,
}
