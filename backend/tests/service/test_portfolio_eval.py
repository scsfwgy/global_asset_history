"""Tests for multi-asset portfolio historical return evaluation."""

from datetime import datetime, timezone
import pytest

from service.price_change.common import PriceSeries
from service.price_change.portfolio_eval import evaluate_portfolio_history


def _make_series(points_data):
    timestamps = [
        int(datetime.strptime(d, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp())
        for d, _ in points_data
    ]
    closes = [c for _, c in points_data]
    return PriceSeries(
        timestamps=timestamps,
        closes=closes,
        source="mock",
        fetched_at=0.0,
    )


def _mock_fetcher(symbol: str, asset_type: str) -> PriceSeries:
    if symbol == "AAPL":
        return _make_series(
            [
                ("2024-01-02", 100.0),
                ("2024-01-03", 110.0),
                ("2024-01-04", 90.0),
                ("2024-01-05", 120.0),
            ],
        )
    if symbol == "000001.SS":
        return _make_series(
            [("2024-01-02", 10.0), ("2024-01-04", 11.0), ("2024-01-05", 12.0)],
        )
    if symbol == "CNY=X":
        return _make_series(
            [
                ("2024-01-02", 7.0),
                ("2024-01-03", 7.0),
                ("2024-01-04", 7.0),
                ("2024-01-05", 7.0),
            ],
        )
    if symbol == "SPY":
        return _make_series(
            [
                ("2024-01-02", 400.0),
                ("2024-01-03", 410.0),
                ("2024-01-04", 405.0),
                ("2024-01-05", 440.0),
            ],
        )
    raise ValueError(f"unexpected symbol {symbol}")


def test_portfolio_eval_buy_and_partial_sell():
    result = evaluate_portfolio_history(
        {
            "base_currency": "CNY",
            "trades": [
                {
                    "symbol": "AAPL",
                    "name": "Apple",
                    "asset_type": "stock",
                    "side": "buy",
                    "date": "2024-01-02",
                    "quantity": 2,
                },
                {
                    "symbol": "AAPL",
                    "asset_type": "stock",
                    "side": "sell",
                    "date": "2024-01-03",
                    "quantity": 1,
                },
                {
                    "symbol": "000001.SS",
                    "asset_type": "cn_stock",
                    "side": "buy",
                    "date": "2024-01-02",
                    "amount": 100,
                },
            ],
        },
        fetch_series_fn=_mock_fetcher,
    )

    summary = result["summary"]
    assert summary["base_currency"] == "CNY"
    assert summary["end_date"] == "2024-01-05"
    # Bought: 2*100*7 (1400) + 100 (100) = 1500
    assert summary["total_bought"] == 1500.0
    # Sold: 1*110*7 = 770
    assert summary["total_sold"] == 770.0
    # End value (2024-01-05): 1*120*7 (840) + 10*12 (120) = 960
    assert summary["current_value"] == 960.0
    # Total PnL: 960 + 770 - 1500 = 230 (realized 70 + unrealized 160)
    assert summary["total_pnl"] == 230.0
    assert summary["realized_pnl"] == 70.0
    assert summary["unrealized_pnl"] == 160.0
    assert summary["max_drawdown_pct"] < 0
    assert len(result["chart"]["dates"]) == 4
    assert len(result["holdings"]) == 2


def test_portfolio_eval_respects_end_date():
    result = evaluate_portfolio_history(
        {
            "base_currency": "USD",
            "end_date": "2024-01-03",
            "trades": [
                {
                    "symbol": "AAPL",
                    "asset_type": "stock",
                    "side": "buy",
                    "date": "2024-01-02",
                    "quantity": 1,
                }
            ],
        },
        fetch_series_fn=_mock_fetcher,
    )
    assert result["summary"]["end_date"] == "2024-01-03"
    assert result["summary"]["current_value"] == 110.0
    assert result["summary"]["total_pnl"] == 10.0
    assert result["chart"]["dates"] == ["2024-01-02", "2024-01-03"]


def test_portfolio_eval_rejects_trade_after_end_date():
    with pytest.raises(ValueError, match="after end_date"):
        evaluate_portfolio_history(
            {
                "base_currency": "USD",
                "end_date": "2024-01-02",
                "trades": [
                    {
                        "symbol": "AAPL",
                        "asset_type": "stock",
                        "side": "buy",
                        "date": "2024-01-03",
                        "quantity": 1,
                    }
                ],
            },
            fetch_series_fn=_mock_fetcher,
        )


def test_portfolio_eval_per_trade_end_date():
    result = evaluate_portfolio_history(
        {
            "base_currency": "CNY",
            "trades": [
                {
                    "symbol": "AAPL",
                    "asset_type": "stock",
                    "side": "buy",
                    "date": "2024-01-02",
                    "end_date": "2024-01-03",
                    "quantity": 1,
                },
                {
                    "symbol": "000001.SS",
                    "asset_type": "cn_stock",
                    "side": "buy",
                    "date": "2024-01-02",
                    "quantity": 10,
                },
            ],
        },
        fetch_series_fn=_mock_fetcher,
    )
    # AAPL auto-closed on 2024-01-03: bought 700, sold 770 -> realized +70, held 0
    # 000001.SS held to 2024-01-05: bought 100, end value 120 -> unrealized +20
    summary = result["summary"]
    assert summary["end_date"] == "2024-01-05"
    assert summary["current_value"] == 120.0
    assert summary["realized_pnl"] == 70.0
    assert summary["unrealized_pnl"] == 20.0
    assert summary["total_pnl"] == 90.0
    aapl = next(h for h in result["holdings"] if h["symbol"] == "AAPL")
    assert aapl["is_closed"] is True
    assert aapl["realized_pnl_base"] == 70.0


def test_portfolio_eval_benchmark_fx_attribution_and_periodic():
    def _fx_moving_fetcher(symbol: str, asset_type: str) -> PriceSeries:
        if symbol == "AAPL":
            return _make_series(
                [
                    ("2024-01-02", 100.0),
                    ("2024-02-01", 110.0),
                ],
            )
        if symbol == "CNY=X":
            # USD/CNY rises from 7.0 -> 7.5
            return _make_series(
                [
                    ("2024-01-02", 7.0),
                    ("2024-02-01", 7.5),
                ],
            )
        if symbol == "SPY":
            return _make_series(
                [
                    ("2024-01-02", 400.0),
                    ("2024-02-01", 420.0),
                ],
            )
        raise ValueError(f"unexpected symbol {symbol}")

    result = evaluate_portfolio_history(
        {
            "base_currency": "CNY",
            "benchmark": "SPY",
            "trades": [
                {
                    "symbol": "AAPL",
                    "asset_type": "stock",
                    "side": "buy",
                    "date": "2024-01-02",
                    "quantity": 1,
                }
            ],
        },
        fetch_series_fn=_fx_moving_fetcher,
    )
    summary = result["summary"]
    # Bought 100 USD @ 7.0 = 700 CNY; End 110 USD @ 7.5 = 825 CNY; Total PnL = 125 CNY
    # Asset price PnL = (110 - 100) * 7.5 = 75 CNY
    # FX PnL = 100 * (7.5 - 7.0) = 50 CNY
    assert summary["total_pnl"] == 125.0
    assert summary["price_pnl"] == 75.0
    assert summary["fx_pnl"] == 50.0
    assert summary["benchmark_symbol"] == "SPY"
    assert summary["benchmark_return_pct"] == 5.0
    assert summary["alpha_pct"] is not None
    assert len(result["chart"]["benchmark_pct_series"]) == 2
    assert len(result["periodic"]["monthly"]) == 2
    assert len(result["periodic"]["yearly"]) == 1
    assert result["allocation"]["by_market"][0]["key"] == "stock"
    assert result["allocation"]["by_currency"][0]["key"] == "USD"


def test_portfolio_eval_rejects_oversell():
    with pytest.raises(ValueError, match="超过"):
        evaluate_portfolio_history(
            {
                "base_currency": "USD",
                "trades": [
                    {
                        "symbol": "AAPL",
                        "asset_type": "stock",
                        "side": "buy",
                        "date": "2024-01-02",
                        "quantity": 1,
                    },
                    {
                        "symbol": "AAPL",
                        "asset_type": "stock",
                        "side": "sell",
                        "date": "2024-01-03",
                        "quantity": 2,
                    },
                ],
            },
            fetch_series_fn=_mock_fetcher,
        )
