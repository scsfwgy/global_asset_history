from calendar import monthrange
from datetime import date, datetime, timezone

import pytest

from service.price_change import price_change_service as svc
from service.price_change.common import PriceSeries
from service.price_change.calculations import _holding_pressure
from service.price_change.holding import holding_windows


def make_series(points, **kwargs):
    return PriceSeries(
        timestamps=[int(datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp()) for d in points],
        closes=list(points.values()), source="test", fetched_at=1, **kwargs,
    )


def months():
    result = {}
    for i in range(15):
        year, month = 2020 + i // 12, i % 12 + 1
        result[date(year, month, monthrange(year, month)[1])] = 100
    return result


@pytest.mark.parametrize("period", ["daily", "weekly", "monthly", "yearly"])
def test_history_converts_before_grouping(monkeypatch, period):
    series = make_series({date(2024, 1, 2): 50, date(2024, 1, 3): 82},
                         raw_closes=[100, 82], opens=[98, 80], highs=[106, 90],
                         lows=[90, 77], volumes=[10, 20])
    monkeypatch.setattr(svc, "_fetch_daily_series_cached", lambda *_: series)
    args = ("QQQ", "stock", period, "2024-01-01", "2024-01-31")
    adj = svc.fetch_price_history(*args)["data"]
    assert (adj[0]["open"], max(r["high"] for r in adj), adj[0]["low"]) == (49, 90, 45)
    assert all(r["low"] <= r["close"] <= r["high"] for r in adj)
    assert sum(r["volume"] for r in adj) == 30
    raw = svc.fetch_price_history(*args, basis="raw")["data"]
    both = svc.fetch_price_history(*args, basis="both")["data"]
    assert raw[0]["open"] == 98 and raw[0]["high"] == 106
    assert both[0]["adjusted_close"] == adj[0]["close"]
    assert both[0]["close"] == raw[0]["close"]
    assert series.opens == [98, 80]


def test_high_equal_to_close_remains_equal_after_scaling(monkeypatch):
    series = make_series({date(2024, 1, 2): 0.1}, raw_closes=[11.0], highs=[11.0], lows=[11.0])
    monkeypatch.setattr(svc, "_fetch_daily_series_cached", lambda *_: series)
    row = svc.fetch_price_history("QQQ", "stock", "daily", "2024-01-01", "2024-01-31")["data"][0]
    assert row["low"] == row["close"] == row["high"]


def test_holding_window_alignment_and_drawdown():
    primary = months()
    primary[date(2020, 2, 29)] = 120
    primary[date(2020, 3, 31)] = 60
    primary[date(2020, 4, 30)] = 80
    primary[date(2020, 5, 31)] = 120
    primary[date(2021, 1, 31)] = 90
    primary[date(2020, 7, 4)] = 1  # not on the comparison calendar
    result = holding_windows(primary, months(), 1, date(2021, 3, 31))
    assert len(result["windows"]) == 2  # March is still open
    row = result["windows"][0]
    assert row["results"][0] == {
        "return_pct": -10, "drawdown_pct": -50, "loss_days": 2,
        "breakeven": "2020-05-31", "peak": "2020-02-29", "trough": "2020-03-31", "recovered": "2020-05-31",
    }
    assert row["results"][1]["return_pct"] == 0
    assert result["loss_count"] == 2
    assert result["windows"][1]["results"][0]["breakeven"] is None
    assert result["median_pct"] == pytest.approx((-10 - 100 / 6) / 2)
    assert result["windows"][1]["results"][0]["recovered"] == "2020-05-31"


def test_month_gaps_do_not_shorten_windows():
    prices = months()
    del prices[date(2020, 5, 31)]
    assert not holding_windows(prices, {}, 1, date(2022, 1, 1))["windows"]


def test_holding_route_and_unavailable_peer(monkeypatch):
    from app import app
    client = app.test_client()
    monkeypatch.setattr(svc, "_fetch_daily_series_cached", lambda s, _: make_series(months() if s == "QQQ" else {}))
    url = "/api/price-change/holding-period"
    response = client.post(url, json={"symbol": "qqq", "years": 1, "benchmark": "SPY"})
    assert response.status_code == 200
    assert len(response.json["windows"]) == 3 and response.json["benchmark"] is None
    for body in ({"years": 2, "symbol": "QQQ"}, {"symbol": "QQQ", "benchmark": "QQQ"},
                 {"symbol": "..." + "A" * 30}, {"symbol": "QQQ", "type": "invalid"}, []):
        assert client.post(url, json=body).status_code == 400


def test_pressure_distinguishes_deposits_and_recovery():
    curve = [{"date": d, "value": v, "invested": c} for d, v, c in [
        ("2023-12-31", 0, 0), ("2024-01-01", 100, 100), ("2024-01-02", 180, 200),
        ("2024-01-03", 140, 200), ("2024-01-04", 250, 200), ("2025-01-01", 180, 100),
    ]]
    flows = [{"date": curve[i]["date"], "amount": a, "kind": k}
             for i, a, k in [(1,100,"initial"), (2,100,"vca_buy"), (2,300,"rebalance"), (5,-100,"vca_sell")]]
    p = _holding_pressure(curve, flows, [150,100,80,60,100,110])
    assert p["min_profit"] == -60 and p["min_return_pct"] == -30
    assert p["longest_loss"]["days"] == 2
    assert p["underwater_pct"] == 40
    assert p["longest_without_high"]["days"] == 3
    assert p["longest_underwater"]["days"] == 2
    assert p["max_month"] == "2024-01" and p["max_contribution"] == 200
    assert p["worst_year"]["pct"] == 10
    assert _holding_pressure(curve[:2], flows[:1], [100,100])["worst_year"] is None
    assert _holding_pressure([], [], []) is None


@pytest.mark.parametrize("portfolio", [False, True])
@pytest.mark.parametrize("strategy", ["dca", "vca"])
def test_backtest_pressure_integrated(monkeypatch, portfolio, strategy):
    monkeypatch.setattr(svc, "_fetch_daily_series_cached", lambda *_: make_series(months()))
    payload = dict(symbol="QQQ", amount=100, strategy=strategy, frequency="monthly",
                   start_date="2020-01-01", end_date="2021-03-31")
    if portfolio:
        payload.update(target_mode="portfolio", portfolio=[{"symbol": sym, "weight": 50} for sym in ["SPY","QQQ"]])
    result = svc.run_dca_backtest(payload)
    assert result["target_mode"] == ("portfolio" if portfolio else "single")
    p = result["summary"]["pressure"]
    assert p["max_contribution"] == 100 and p["min_profit"] == 0
    assert p["worst_year"]["pct"] == 0
