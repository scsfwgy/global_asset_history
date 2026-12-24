"""Unit tests for the detail current-position waterline dashboard metrics."""

from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch

import pytest

from service.price_change.common import PriceSeries
import service.price_change.price_change_service as svc


def _make_daily_series(start: date, closes: list[float], source: str = "yahoo") -> PriceSeries:
    timestamps = [
        int(datetime(
            (start + timedelta(days=idx)).year,
            (start + timedelta(days=idx)).month,
            (start + timedelta(days=idx)).day,
            12,
            tzinfo=timezone.utc,
        ).timestamp())
        for idx in range(len(closes))
    ]
    return PriceSeries(
        timestamps=timestamps,
        closes=closes,
        raw_closes=closes,
        source=source,
        fetched_at=timestamps[-1] if timestamps else 0.0,
    )


class TestBuildDetailPosition:
    """Verify ATH drawdown, 52W range, MA200 deviation, and similar-level forward stats."""

    def test_drawdown_mode_computes_all_waterline_metrics_and_forward_returns(self):
        # Build 900 calendar days (~2.5 years) with two distinct >=10% drawdowns
        # and a current ~15% drawdown at the end.
        closes: list[float] = []
        for day in range(900):
            if day < 100:
                # Rise from 100 to 150
                closes.append(100.0 + day * 0.5)
            elif day < 140:
                # Episode 1: drop from 150 down to 120 (-20%)
                closes.append(150.0 - (day - 100) * 0.75)
            elif day < 420:
                # Recover and rally to 200
                closes.append(120.0 + (day - 140) * (80.0 / 280.0))
            elif day < 460:
                # Episode 2: drop from 200 down to 170 (-15%)
                closes.append(200.0 - (day - 420) * 0.75)
            elif day < 860:
                # Recover and rally to ATH = 250
                closes.append(170.0 + (day - 460) * (80.0 / 400.0))
            else:
                # Current drawdown: from 250 down to 212.5 (-15%)
                closes.append(250.0 - (day - 860) * (37.5 / 39.0))

        series = _make_daily_series(date(2023, 1, 1), closes)
        pos = svc._build_detail_position(series)

        assert pos["ath_close"] == pytest.approx(250.0, abs=0.25)
        assert pos["current_close"] == pytest.approx(212.5, abs=0.01)
        assert pos["current_drawdown_pct"] == pytest.approx(-15.0, abs=0.2)
        assert pos["days_since_ath"] >= 39

        # 52W range checks
        assert pos["high_52w"] == pytest.approx(250.0, abs=0.25)
        assert pos["low_52w"] is not None
        assert 0.0 <= pos["range_52w_pct"] <= 100.0
        assert pos["from_high_52w_pct"] == pytest.approx(pos["current_drawdown_pct"], abs=0.05)
        assert pos["from_low_52w_pct"] >= 0.0

        # MA200 checks
        expected_ma200 = sum(closes[-200:]) / 200.0
        assert pos["ma200"] == pytest.approx(expected_ma200, rel=1e-4)
        assert pos["ma200_deviation_pct"] == pytest.approx(
            (closes[-1] / expected_ma200 - 1) * 100, abs=0.02
        )
        assert pos["above_ma200"] is (closes[-1] >= expected_ma200)

        # Similar-level forward history should detect drawdown mode with -10% bucket
        sim = pos["similar_history"]
        assert sim["mode"] == "drawdown"
        assert sim["threshold_pct"] == -10.0
        # Episode 1 + Episode 2 + current ongoing episode = 3 triggers
        assert sim["episode_count"] == 3
        # Episode 1 and Episode 2 have completed 3m/6m/12m forward windows
        assert sim["horizons"]["3m"]["count"] == 2
        assert sim["horizons"]["6m"]["count"] == 2
        assert sim["horizons"]["12m"]["count"] == 2
        assert sim["horizons"]["12m"]["win_rate"] == 100.0
        assert sim["horizons"]["12m"]["median_return"] > 0

    def test_near_ath_mode_uses_cooldown_and_computes_forward_returns(self):
        # Monotonically rising series over 600 days -> ends at ATH (0% drawdown)
        closes = [100.0 + day * 0.2 for day in range(600)]
        series = _make_daily_series(date(2024, 1, 1), closes)
        pos = svc._build_detail_position(series)

        assert pos["current_drawdown_pct"] == 0.0
        assert pos["days_since_ath"] == 0
        assert pos["range_52w_pct"] == 100.0
        assert pos["above_ma200"] is True
        assert pos["ma200_deviation_pct"] > 0

        sim = pos["similar_history"]
        assert sim["mode"] == "near_ath"
        # 600 days with 60-day cooldown => ~10 samples, not 599
        assert 8 <= sim["episode_count"] <= 11
        assert sim["horizons"]["3m"]["count"] >= 6
        assert sim["horizons"]["3m"]["win_rate"] == 100.0
        assert sim["horizons"]["12m"]["count"] >= 3
        assert sim["horizons"]["12m"]["median_return"] > 0

    def test_short_series_gracefully_omits_ma200(self):
        closes = [100.0 + i for i in range(50)]
        series = _make_daily_series(date(2025, 1, 1), closes)
        pos = svc._build_detail_position(series)

        assert pos["ma200"] is None
        assert pos["ma200_deviation_pct"] is None
        assert pos["above_ma200"] is None
        assert pos["range_52w_pct"] == 100.0

    @patch("service.price_change.price_change_service.search_asset_symbols", return_value=[])
    @patch("service.price_change.price_change_service._fetch_daily_series_cached")
    def test_fetch_return_detail_includes_position_in_yearly_and_daily_modes(
        self, mock_fetch, _mock_search
    ):
        closes = [100.0 + i * 0.1 for i in range(400)]
        mock_fetch.return_value = _make_daily_series(date(2024, 1, 1), closes, source="binance")

        yearly = svc.fetch_return_detail("BTC", "crypto")
        daily = svc.fetch_return_detail("BTC", "crypto", 2025)

        assert "position" in yearly
        assert yearly["position"]["ma200"] is not None
        assert yearly["position"]["range_52w_pct"] is not None
        assert "position" in daily
        assert daily["position"]["current_drawdown_pct"] == yearly["position"]["current_drawdown_pct"]
