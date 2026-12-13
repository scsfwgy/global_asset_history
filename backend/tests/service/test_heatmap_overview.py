"""Overview regression tests for trailing returns, mixed assets and compact cards."""
from datetime import date, datetime, timezone, timedelta
from types import SimpleNamespace

import pytest

from service.price_change import heatmap_metrics as metrics, price_change_service as svc


def series(rows):
    return SimpleNamespace(
        timestamps=[datetime.combine(day, datetime.min.time(), tzinfo=timezone.utc).timestamp() for day, _ in rows],
        closes=[value for _, value in rows], volumes=[1] * len(rows), error=None)


def test_calendar_and_peak_in_preview():
    data = metrics.preview(series([(date(2023, 2, 28), 100), (date(2023, 12, 29), 200),
                                   (date(2024, 1, 31), 150), (date(2024, 2, 29), 120)]))
    assert data["month"] == pytest.approx(-20)
    assert data["year"] == pytest.approx(-40)
    assert data["1y"] == pytest.approx(20)
    assert data["peak"] == pytest.approx(-40)
    assert data["line"] == [100, 200, 150, 120]


def test_no_short_history_substituted_for_full_year():
    data = metrics.preview(series([(date(2026, 1, 1) + timedelta(days=i), 100 + i) for i in range(210)]))
    assert data["1y"] is None
    assert data["line"][0] == 100 and data["line"][-1] == 309 and len(data["line"]) == 100
    assert metrics.preview(series([])) == {}


@pytest.mark.parametrize("years", [1, 3, 5, 10])
def test_mixed_symbols_and_annualization(monkeypatch, years):
    today = datetime.now(timezone.utc).date()
    def get_series(symbol, kind):
        target = metrics.years_before(today, years)
        if kind == "stock":
            return series([(target, 100), (today, 100 * 1.1 ** years)])
        return series([(today - timedelta(days=3), 100), (today, 101)])

    monkeypatch.setattr(svc, "_fetch_daily_series_cached", get_series)
    monkeypatch.setattr(svc, "_yahoo_quote_batch", lambda codes: [])
    result = svc.fetch_heatmap_data([{"symbol": "ABC", "type": kind} for kind in ["crypto", "stock"]], f"{years}y")
    crypto, stock = result["data"]
    assert crypto["type"] == "crypto" and crypto["return_pct"] is None
    assert stock["type"] == "stock" and stock["annualized_pct"] == 10
    assert stock["deep_loss"] is False
    if years == 1:
        assert stock["year_high"] is True
    assert "year_high" not in crypto
    assert stock["return_pct"] == round((1.1 ** years - 1) * 100, 2)
