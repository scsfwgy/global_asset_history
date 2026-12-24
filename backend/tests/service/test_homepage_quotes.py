"""Provider and cache regressions for the homepage quote path."""

from datetime import datetime, timezone
from unittest.mock import Mock

import pytest

from service.price_change import fetchers, homepage_quotes, price_change_service as svc


@pytest.fixture(autouse=True)
def clear_quote_cache(monkeypatch):
    monkeypatch.setattr(homepage_quotes, "_cache", {source: {} for source in homepage_quotes._locks})


@pytest.mark.parametrize(
    ("symbol", "pair", "change_str", "expected_change"),
    [
        ("BTC", "BTCUSDT", "-2.35", -2.35),
        ("TON", "GRAMUSDT", "0.00", 0.0),
    ],
)
def test_binance_uses_24h_rolling_ticker_in_single_request(
    monkeypatch, symbol, pair, change_str, expected_change
):
    now = datetime(2026, 11, 10, 12, 30, tzinfo=timezone.utc)
    close_ms = int(now.timestamp() * 1000)
    clock = Mock(wraps=datetime)
    clock.now.return_value = now
    monkeypatch.setattr(fetchers, "datetime", clock)
    current = Mock()
    current.json.return_value = [
        {
            "symbol": pair,
            "lastPrice": "101",
            "priceChangePercent": change_str,
            "quoteVolume": "1200000",
            "count": 20,
            "closeTime": close_ms,
        },
        {
            "symbol": "ETHUSDT",
            "lastPrice": "2500",
            "priceChangePercent": "1.50",
            "quoteVolume": "0",
            "count": 0,
            "closeTime": close_ms,
        },
    ]
    get = Mock(return_value=current)
    monkeypatch.setattr(fetchers._session, "get", get)

    result = fetchers.fetch_binance_home_quotes([symbol, "ETH"], {})
    assert len(result) == 1
    quote = result[0]
    assert quote["symbol"] == symbol
    assert quote["price"] == 101
    assert quote["change_pct"] == pytest.approx(expected_change)
    assert quote["turnover"] == 1200000
    assert quote["trade_date"] == "2026-11-10"
    assert quote["trade_time"] == pytest.approx(close_ms / 1000.0)
    assert get.call_count == 1
    assert get.call_args.args[0].endswith("/api/v3/ticker/24hr")
    assert "timeZone" not in get.call_args.kwargs["params"]


def test_binance_cache_stays_fresh_across_utc_midnight_within_ttl(monkeypatch):
    # 2026-11-10 23:59:50 UTC -> 20 seconds later is 2026-11-11 00:00:10 UTC
    now = [int(datetime(2026, 11, 10, 23, 59, 50, tzinfo=timezone.utc).timestamp())]
    monkeypatch.setattr(homepage_quotes.time, "time", lambda: now[0])
    monkeypatch.setattr(homepage_quotes.cache_store, "cache_get", lambda _k: None)
    monkeypatch.setattr(homepage_quotes.cache_store, "cache_set", lambda _k, _v, _ttl: None)
    fetch = Mock(return_value=[{"symbol": "BTC", "price": 95000, "change_pct": 1.25}])

    first = homepage_quotes.cached_quotes("binance-quote", ["BTC"], fetch)["BTC"]
    now[0] += 20
    second = homepage_quotes.cached_quotes("binance-quote", ["BTC"], fetch)["BTC"]
    assert second == first
    assert fetch.call_count == 1


def test_tencent_uses_previous_close_exchange_timestamp_and_actual_turnover(monkeypatch):
    fields = [""] * 39
    fields[1], fields[2], fields[3], fields[4] = "贵州茅台", "600519", "1439.00", "1444.99"
    fields[30], fields[37] = "20261110161453", "331608"
    response = Mock(content=('v_sh600519="' + "~".join(fields) + '";\nv_sz000858="";').encode("gb18030"))
    monkeypatch.setattr(fetchers._session, "get", Mock(return_value=response))
    quote, = fetchers.fetch_tencent_home_quotes(["600519", "000858"], {})
    assert quote["trade_date"] == "2026-11-10"
    assert homepage_quotes.iso_time(quote["trade_time"]) == "2026-11-10T08:14:53+00:00"
    assert quote["price"] == 1439
    assert quote["change_pct"] == pytest.approx(-0.414536, abs=1e-6)
    assert quote["turnover"] == 3316080000


def test_cache_uses_shared_snapshot_throttles_force_and_labels_failed_refresh(monkeypatch):
    now = [1794304800]
    monkeypatch.setattr(homepage_quotes.time, "time", lambda: now[0])
    stored = {}
    monkeypatch.setattr(homepage_quotes.cache_store, "cache_get", stored.get)
    monkeypatch.setattr(homepage_quotes.cache_store, "cache_set", lambda key, value, ttl: stored.update({key: value}))
    fetch = Mock(side_effect=[[{"symbol": "BTC", "price": 100}], [], [{"symbol": "BTC", "price": 103}]])
    def load(force=False):
        return homepage_quotes.cached_quotes("binance-quote", ["BTC"], fetch, force)["BTC"]

    first = load()
    homepage_quotes._cache["binance-quote"].clear()
    now[0] += 5
    assert load(force=True) == first
    assert fetch.call_count == 1

    now[0] += 6
    stale = load(force=True)
    assert stale["price"] == 100
    assert stale["fetched_ts"] == first["fetched_ts"]
    assert stale["stale"] is True
    assert load() == stale
    assert fetch.call_count == 2

    now[0] += 61
    latest = load()
    assert latest["price"] == 103 and not latest["stale"]


def test_market_pulse_and_today_tiles_use_one_snapshot(monkeypatch):
    binance = Mock(return_value=[{"symbol": "BTC", "price": 74413.33, "change_pct": -1.23, "turnover": 100}])
    tencent = Mock(return_value=[{"symbol": "000001", "price": 3663.72, "change_pct": 0.08}])
    monkeypatch.setattr(svc, "fetch_binance_home_quotes", binance)
    monkeypatch.setattr(svc, "fetch_tencent_home_quotes", tencent)
    monkeypatch.setattr(svc, "_yahoo_quote_batch", lambda symbols: [])
    monkeypatch.setattr(svc, "_get_cached_daily_series", lambda *args: None)

    crypto = svc.fetch_heatmap_data([], "today", market_type="crypto", force_refresh=True)
    pulse = svc.fetch_market_pulse(force_refresh=True)
    china = svc.fetch_heatmap_data([{"symbol": "000001", "type": "cn_stock"}], "today", market_type="cn_stock")
    for symbol, tiles in (("BTC", crypto), ("000001", china)):
        tile = next(row for row in tiles["data"] if row["symbol"] == symbol)
        card = next(row for row in pulse["markets"] if row["symbol"] == symbol)
        for key in ("price", "source", "fetched_at", "stale"):
            assert tile[key] == card[key]
        assert tile["return_pct"] == card["change_pct"]
    assert binance.call_count == tencent.call_count == 1


def test_missing_quote_uses_daily_snapshot_with_original_date(monkeypatch):
    series = svc.PriceSeries([1794096000, 1794182400], [1453, 1444.99], "tencent", 1794291527)
    monkeypatch.setattr(svc, "_get_cached_daily_series", lambda *args: series)
    monkeypatch.setattr(svc, "fetch_tencent_home_quotes", lambda *args: [])
    result = svc.fetch_heatmap_data([{"symbol": "600519", "type": "cn_stock"}], "today")
    row, = result["data"]
    assert row["stale"] is True
    assert row["trade_date"] == "2026-11-09"
    assert row["fetched_at"] == homepage_quotes.iso_time(series.fetched_at)
    assert row["quote_at"] is None


def test_yahoo_daily_timestamp_normalizes_to_exchange_local_date():
    # Sydney summer time (AEDT, UTC+11): 2026-01-02 10:00 local == 2026-01-01 23:00 UTC.
    sydney_open_utc = int(datetime(2026, 1, 1, 23, 0, tzinfo=timezone.utc).timestamp())
    normalized = fetchers._normalize_exchange_day_timestamp(sydney_open_utc, tz_name="Australia/Sydney")
    assert datetime.fromtimestamp(normalized, tz=timezone.utc).date().isoformat() == "2026-01-02"

    # US market (America/New_York): 2026-01-02 14:30 UTC == 09:30 EST -> 2026-01-02.
    ny_open_utc = int(datetime(2026, 1, 2, 14, 30, tzinfo=timezone.utc).timestamp())
    assert datetime.fromtimestamp(
        fetchers._normalize_exchange_day_timestamp(ny_open_utc, tz_name="America/New_York"),
        tz=timezone.utc,
    ).date().isoformat() == "2026-01-02"


def test_heatmap_period_start_uses_market_timezone(monkeypatch):
    # 2026-05-31 17:00 UTC == 2026-06-01 01:00 Asia/Shanghai == 2026-05-31 13:00 America/New_York
    fixed_utc = datetime(2026, 5, 31, 17, 0, tzinfo=timezone.utc)

    class _FakeDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return fixed_utc.astimezone(tz) if tz else fixed_utc.replace(tzinfo=None)

    monkeypatch.setattr(svc, "datetime", _FakeDateTime)
    cn_start = datetime.fromtimestamp(svc._period_start_ts("month", "cn_stock"), tz=timezone.utc).date().isoformat()
    us_start = datetime.fromtimestamp(svc._period_start_ts("month", "stock"), tz=timezone.utc).date().isoformat()
    assert cn_start == "2026-06-01"
    assert us_start == "2026-05-01"
    assert svc._period_label("month", "cn_stock") == "2026-06"
    assert svc._period_label("month", "stock") == "2026-05"


def test_yahoo_home_quotes_expose_pre_and_post_market_extended_session(monkeypatch):
    monkeypatch.setattr(svc, "_yahoo_quote_batch", lambda symbols: [
        {
            "symbol": "NVDA",
            "price": 135.0,
            "change_pct": 1.5,
            "trade_time": 1794340800,
            "exchange_timezone": "America/New_York",
            "market_state": "PRE",
            "pre_market_price": 136.35,
            "pre_market_change_pct": 1.0,
            "volume": 1000,
        },
        {
            "symbol": "AAPL",
            "price": 220.0,
            "change_pct": -0.5,
            "trade_time": 1794340800,
            "exchange_timezone": "America/New_York",
            "market_state": "POST",
            "post_market_price": 218.9,
            "post_market_change_pct": -0.5,
            "volume": 2000,
        },
    ])
    quotes = {q["symbol"]: q for q in svc._yahoo_home_quotes(["NVDA", "AAPL"], {})}
    nvda_fields = svc._home_quote_fields(quotes["NVDA"])
    aapl_fields = svc._home_quote_fields(quotes["AAPL"])
    assert nvda_fields["extended_session"] == "pre"
    assert nvda_fields["extended_change_pct"] == 1.0
    assert aapl_fields["extended_session"] == "post"
    assert aapl_fields["extended_change_pct"] == -0.5
