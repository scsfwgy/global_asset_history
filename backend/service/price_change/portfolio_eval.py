"""Multi-asset portfolio historical return evaluation service."""

from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timezone
import logging
from typing import Callable, Dict, List, Optional, Tuple

from .calculations import _compute_money_weighted_annualized_return
from .common import PriceSeries, normalize_asset_symbol
from .fx import (
    SUPPORTED_PORTFOLIO_BASE_CURRENCIES,
    build_fx_rate_lookup,
)

logger = logging.getLogger(__name__)

VALID_ASSET_TYPES = {"stock", "hk_stock", "cn_stock", "crypto", "global_stock"}
VALID_SIDES = {"buy", "sell"}
MAX_PORTFOLIO_TRADES = 200
MAX_PORTFOLIO_ASSETS = 30

BENCHMARK_PRESETS: Dict[str, Tuple[str, str, str]] = {
    "SPY": ("SPY", "stock", "标普500 (SPY)"),
    "QQQ": ("QQQ", "stock", "纳指100 (QQQ)"),
    "000300.SS": ("000300.SS", "cn_stock", "沪深300"),
    "^HSI": ("^HSI", "hk_stock", "恒生指数"),
    "BTC": ("BTC", "crypto", "比特币 (BTC)"),
}


def _parse_iso_date(raw: str, field_name: str = "date") -> date:
    text = str(raw or "").strip()
    if not text:
        raise ValueError(f"{field_name} is required")
    try:
        return datetime.strptime(text, "%Y-%m-%d").date()
    except ValueError as exc:
        raise ValueError(f"{field_name} must be YYYY-MM-DD, got '{text}'") from exc


def _infer_currency(symbol: str, asset_type: str) -> str:
    if asset_type == "cn_stock":
        return "CNY"
    if asset_type == "hk_stock":
        return "HKD"
    if asset_type in ("stock", "crypto"):
        return "USD"
    upper = symbol.upper()
    if upper.endswith(".HK"):
        return "HKD"
    if upper.endswith((".SS", ".SZ", ".BJ")):
        return "CNY"
    if upper.endswith(".T"):
        return "JPY"
    if upper.endswith(".L"):
        return "GBP"
    if upper.endswith((".DE", ".PA", ".AS", ".MI", ".MC")):
        return "EUR"
    if upper.endswith(".TO"):
        return "CAD"
    if upper.endswith(".AX"):
        return "AUD"
    if upper.endswith(".TW"):
        return "TWD"
    if upper.endswith(".KS"):
        return "KRW"
    if upper.endswith(".SI"):
        return "SGD"
    if upper.endswith(".SW"):
        return "CHF"
    return "USD"


def _series_points(series: PriceSeries) -> Tuple[List[date], List[float]]:
    if series.error:
        raise ValueError(series.error)
    points = sorted(
        (
            (datetime.fromtimestamp(ts, tz=timezone.utc).date(), float(close))
            for ts, close in zip(series.timestamps, series.closes)
            if close is not None and close > 0
        ),
        key=lambda item: item[0],
    )
    if not points:
        raise ValueError("price series has no valid points")
    return [p[0] for p in points], [p[1] for p in points]


def _lookup_price(dates: List[date], closes: List[float], target_date: date) -> float:
    if not dates:
        raise ValueError("price series has no valid points")
    idx = bisect_right(dates, target_date) - 1
    if idx < 0:
        idx = 0
    return closes[idx]


def _parse_benchmark(raw_benchmark) -> Optional[Tuple[str, str, str]]:
    if not raw_benchmark:
        return None
    if isinstance(raw_benchmark, str):
        code = raw_benchmark.strip().upper()
        if not code or code == "NONE":
            return None
        if code in BENCHMARK_PRESETS:
            return BENCHMARK_PRESETS[code]
        return (code, "stock", code)
    if isinstance(raw_benchmark, dict):
        sym = str(raw_benchmark.get("symbol") or "").strip().upper()
        if not sym or sym == "NONE":
            return None
        atype = str(raw_benchmark.get("asset_type") or "stock").strip().lower()
        if atype not in VALID_ASSET_TYPES:
            raise ValueError(f"unsupported benchmark asset_type '{atype}'")
        label = str(raw_benchmark.get("name") or "").strip() or (
            BENCHMARK_PRESETS[sym][2] if sym in BENCHMARK_PRESETS else sym
        )
        return (normalize_asset_symbol(sym, atype), atype, label)
    return None


def _aggregate_periodic_returns(
    timeline: List[date],
    pnl_series: List[float],
    twr_nav_series: List[float],
    key_fn: Callable[[date], str],
) -> List[Dict]:
    """Aggregate daily P&L and TWR NAV into monthly or yearly return buckets."""
    if not timeline:
        return []
    buckets: List[Dict] = []
    prev_period_end_pnl = 0.0
    prev_period_end_nav = 1.0

    current_key = key_fn(timeline[0])
    last_pnl = pnl_series[0]
    last_nav = twr_nav_series[0]

    for i, d in enumerate(timeline):
        k = key_fn(d)
        if k != current_key:
            period_pnl = last_pnl - prev_period_end_pnl
            period_ret = (
                ((last_nav / prev_period_end_nav) - 1.0) * 100.0
                if prev_period_end_nav > 1e-10
                else 0.0
            )
            buckets.append(
                {
                    "period": current_key,
                    "pnl": round(period_pnl, 2),
                    "return_pct": round(period_ret, 2),
                }
            )
            prev_period_end_pnl = last_pnl
            prev_period_end_nav = last_nav
            current_key = k
        last_pnl = pnl_series[i]
        last_nav = twr_nav_series[i]

    period_pnl = last_pnl - prev_period_end_pnl
    period_ret = (
        ((last_nav / prev_period_end_nav) - 1.0) * 100.0
        if prev_period_end_nav > 1e-10
        else 0.0
    )
    buckets.append(
        {
            "period": current_key,
            "pnl": round(period_pnl, 2),
            "return_pct": round(period_ret, 2),
        }
    )
    return buckets


def evaluate_portfolio_history(
    payload: Dict,
    fetch_series_fn: Optional[Callable[[str, str], PriceSeries]] = None,
) -> Dict:
    """Evaluate historical returns for a multi-asset portfolio with buy/sell trades."""
    if not isinstance(payload, dict):
        raise ValueError("request body must be a JSON object")

    base_currency = str(payload.get("base_currency") or "CNY").strip().upper()
    if base_currency not in SUPPORTED_PORTFOLIO_BASE_CURRENCIES:
        raise ValueError(
            f"base_currency must be one of {', '.join(sorted(SUPPORTED_PORTFOLIO_BASE_CURRENCIES))}"
        )

    raw_end_date = str(payload.get("end_date") or "").strip()
    requested_end_date: Optional[date] = (
        _parse_iso_date(raw_end_date, "end_date") if raw_end_date else None
    )

    benchmark_spec = _parse_benchmark(payload.get("benchmark"))

    raw_trades = payload.get("trades")
    if not isinstance(raw_trades, list) or not raw_trades:
        raise ValueError("trades must be a non-empty list")
    if len(raw_trades) > MAX_PORTFOLIO_TRADES:
        raise ValueError(f"trades count exceeds maximum limit of {MAX_PORTFOLIO_TRADES}")

    parsed_trades: List[Dict] = []
    unique_assets: Dict[Tuple[str, str], str] = {}

    for idx, item in enumerate(raw_trades):
        if not isinstance(item, dict):
            raise ValueError(f"trade #{idx + 1} must be an object")

        asset_type = str(item.get("asset_type") or "stock").strip().lower()
        if asset_type not in VALID_ASSET_TYPES:
            raise ValueError(f"trade #{idx + 1}: unsupported asset_type '{asset_type}'")

        raw_symbol = str(item.get("symbol") or "").strip().upper()
        if not raw_symbol:
            raise ValueError(f"trade #{idx + 1}: symbol is required")
        symbol = normalize_asset_symbol(raw_symbol, asset_type)

        side = str(item.get("side") or "buy").strip().lower()
        if side not in VALID_SIDES:
            raise ValueError(f"trade #{idx + 1}: side must be 'buy' or 'sell'")

        trade_date = _parse_iso_date(item.get("date"), f"trade #{idx + 1} date")
        if requested_end_date is not None and trade_date > requested_end_date:
            raise ValueError(
                f"trade #{idx + 1} ({symbol}) date {trade_date.isoformat()} "
                f"is after end_date {requested_end_date.isoformat()}"
            )

        raw_qty = item.get("quantity")
        raw_amount = item.get("amount")
        quantity: Optional[float] = None
        amount: Optional[float] = None

        if raw_qty is not None and str(raw_qty).strip() != "":
            quantity = float(raw_qty)
            if quantity <= 0:
                raise ValueError(f"trade #{idx + 1}: quantity must be > 0")
        elif raw_amount is not None and str(raw_amount).strip() != "":
            amount = float(raw_amount)
            if amount <= 0:
                raise ValueError(f"trade #{idx + 1}: amount must be > 0")
        else:
            raise ValueError(f"trade #{idx + 1}: quantity or amount is required")

        raw_price = item.get("price")
        custom_price: Optional[float] = None
        if raw_price is not None and str(raw_price).strip() != "":
            custom_price = float(raw_price)
            if custom_price <= 0:
                raise ValueError(f"trade #{idx + 1}: price must be > 0")

        raw_trade_end = str(item.get("end_date") or "").strip()
        trade_end_date: Optional[date] = (
            _parse_iso_date(raw_trade_end, f"trade #{idx + 1} end_date")
            if raw_trade_end
            else None
        )
        if trade_end_date is not None:
            if side != "buy":
                raise ValueError(f"trade #{idx + 1}: end_date is only supported for buy trades")
            if trade_end_date < trade_date:
                raise ValueError(
                    f"trade #{idx + 1} ({symbol}) end_date {trade_end_date.isoformat()} "
                    f"must be on or after trade date {trade_date.isoformat()}"
                )
            if requested_end_date is not None and trade_end_date > requested_end_date:
                trade_end_date = requested_end_date

        display_name = str(item.get("name") or "").strip()
        key = (symbol, asset_type)
        if key not in unique_assets or (display_name and unique_assets[key] == symbol):
            unique_assets[key] = display_name or symbol

        parsed_trades.append(
            {
                "index": idx,
                "symbol": symbol,
                "name": display_name or symbol,
                "asset_type": asset_type,
                "side": side,
                "date": trade_date,
                "end_date": trade_end_date,
                "quantity": quantity,
                "amount": amount,
                "custom_price": custom_price,
                "auto_close": False,
            }
        )

    if len(unique_assets) > MAX_PORTFOLIO_ASSETS:
        raise ValueError(f"unique assets count exceeds maximum limit of {MAX_PORTFOLIO_ASSETS}")

    if fetch_series_fn is None:
        from .price_change_service import _fetch_daily_series_cached

        fetch_series_fn = _fetch_daily_series_cached

    fetch_keys = list(unique_assets.keys())
    benchmark_key: Optional[Tuple[str, str]] = None
    if benchmark_spec is not None:
        benchmark_key = (benchmark_spec[0], benchmark_spec[1])
        if benchmark_key not in unique_assets:
            fetch_keys.append(benchmark_key)

    series_map: Dict[Tuple[str, str], PriceSeries] = {}
    points_map: Dict[Tuple[str, str], Tuple[List[date], List[float]]] = {}
    benchmark_error: Optional[str] = None

    if len(fetch_keys) == 1:
        only_key = fetch_keys[0]
        s = fetch_series_fn(only_key[0], only_key[1])
        series_map[only_key] = s
        points_map[only_key] = _series_points(s)
    else:
        with ThreadPoolExecutor(max_workers=min(6, len(fetch_keys))) as executor:
            futures = {
                executor.submit(fetch_series_fn, sym, atype): (sym, atype)
                for sym, atype in fetch_keys
            }
            for fut in as_completed(futures):
                key = futures[fut]
                try:
                    s = fut.result()
                    pts = _series_points(s)
                    series_map[key] = s
                    points_map[key] = pts
                except Exception as exc:
                    if benchmark_key is not None and key == benchmark_key and key not in unique_assets:
                        benchmark_error = str(exc)
                        logger.warning("Benchmark %s unavailable: %s", key[0], exc)
                    else:
                        raise

    currencies = [_infer_currency(sym, atype) for sym, atype in unique_assets]
    fx_lookup = build_fx_rate_lookup(currencies, base_currency, fetch_series_fn)

    # Sort trades chronologically; buys before sells on the same day.
    parsed_trades.sort(key=lambda t: (t["date"], 0 if t["side"] == "buy" else 1, t["index"]))

    earliest_date = parsed_trades[0]["date"]
    latest_market_date = max(points_map[k][0][-1] for k in unique_assets)

    has_open_buy = any(t["side"] == "buy" and t["end_date"] is None for t in parsed_trades)
    if requested_end_date is not None:
        effective_end_date = min(requested_end_date, latest_market_date)
    elif not has_open_buy:
        latest_explicit_end = max((t["end_date"] or t["date"]) for t in parsed_trades)
        effective_end_date = min(latest_explicit_end, latest_market_date)
    else:
        effective_end_date = latest_market_date
    if effective_end_date < earliest_date:
        effective_end_date = earliest_date

    all_dates_set = set()
    for key in unique_assets:
        for d in points_map[key][0]:
            if earliest_date <= d <= effective_end_date:
                all_dates_set.add(d)
    for t in parsed_trades:
        all_dates_set.add(t["date"])
        if t["end_date"] is not None:
            all_dates_set.add(min(t["end_date"], effective_end_date))
    all_dates_set.add(effective_end_date)

    timeline = sorted(all_dates_set)
    if not timeline:
        raise ValueError("no market data available for the given trade dates")

    trades_by_date: Dict[date, List[Dict]] = {}
    for t in parsed_trades:
        trades_by_date.setdefault(t["date"], []).append(t)

    # Detect trades dated earlier than the asset's earliest available market price
    warnings: List[Dict] = []
    warned_early_assets = set()
    for t in parsed_trades:
        key = (t["symbol"], t["asset_type"])
        asset_first_date = points_map[key][0][0]
        if t["date"] < asset_first_date and key not in warned_early_assets:
            warned_early_assets.add(key)
            warnings.append(
                {
                    "type": "early_trade_date",
                    "symbol": t["symbol"],
                    "trade_date": t["date"].isoformat(),
                    "earliest_date": asset_first_date.isoformat(),
                }
            )

    # Portfolio state (tracking both base-currency and native-currency cost basis for exact FX attribution)
    pos_qty: Dict[Tuple[str, str], float] = {k: 0.0 for k in unique_assets}
    pos_cost_base: Dict[Tuple[str, str], float] = {k: 0.0 for k in unique_assets}
    pos_cost_native: Dict[Tuple[str, str], float] = {k: 0.0 for k in unique_assets}
    realized_pnl_base: Dict[Tuple[str, str], float] = {k: 0.0 for k in unique_assets}
    realized_price_pnl_base: Dict[Tuple[str, str], float] = {k: 0.0 for k in unique_assets}
    realized_fx_pnl_base: Dict[Tuple[str, str], float] = {k: 0.0 for k in unique_assets}
    total_bought_asset_base: Dict[Tuple[str, str], float] = {k: 0.0 for k in unique_assets}

    total_bought_base = 0.0
    total_sold_base = 0.0
    max_net_invested_base = 0.0

    cashflows: List[Tuple[date, float]] = []
    enriched_trades: List[Dict] = []

    chart_dates: List[str] = []
    portfolio_values: List[float] = []
    net_invested_series: List[float] = []
    pnl_series: List[float] = []
    return_pct_series: List[float] = []
    twr_pct_series: List[float] = []
    twr_nav_series: List[float] = []

    prev_eod_value = 0.0
    twr_nav = 1.0
    peak_nav = 1.0
    max_drawdown_pct = 0.0

    for d in timeline:
        # 1. Pre-trade valuation of existing positions on date d (for TWR & drawdown)
        if prev_eod_value > 1e-8:
            pre_trade_value = 0.0
            for key, qty in pos_qty.items():
                if qty <= 1e-10:
                    continue
                dates_list, closes_list = points_map[key]
                px = _lookup_price(dates_list, closes_list, d)
                fx_rate = fx_lookup.rate_to_base(_infer_currency(key[0], key[1]), d)
                pre_trade_value += qty * px * fx_rate
            daily_ret = (pre_trade_value - prev_eod_value) / prev_eod_value
            twr_nav *= max(0.0, 1.0 + daily_ret)
            if twr_nav > peak_nav:
                peak_nav = twr_nav
            if peak_nav > 0:
                dd_pct = ((twr_nav - peak_nav) / peak_nav) * 100.0
                if dd_pct < max_drawdown_pct:
                    max_drawdown_pct = dd_pct

        # 2. Process trades executed on date d
        day_trades = trades_by_date.get(d, [])
        i_trade = 0
        while i_trade < len(day_trades):
            t = day_trades[i_trade]
            i_trade += 1
            key = (t["symbol"], t["asset_type"])
            dates_list, closes_list = points_map[key]
            market_close = _lookup_price(dates_list, closes_list, d)
            price_source = (
                "auto_close"
                if t.get("auto_close")
                else ("custom" if t["custom_price"] is not None else "close")
            )
            exec_price = t["custom_price"] if t["custom_price"] is not None else market_close
            asset_currency = _infer_currency(t["symbol"], t["asset_type"])
            fx_rate = fx_lookup.rate_to_base(asset_currency, d)

            qty = t["quantity"]
            if qty is None:
                qty = t["amount"] / exec_price

            if t["side"] == "buy":
                trade_val_native = qty * exec_price
                trade_val_base = trade_val_native * fx_rate
                pos_qty[key] += qty
                pos_cost_native[key] += trade_val_native
                pos_cost_base[key] += trade_val_base
                total_bought_asset_base[key] += trade_val_base
                total_bought_base += trade_val_base
                cashflows.append((d, -trade_val_base))

                if t.get("end_date") is not None:
                    close_date = min(t["end_date"], effective_end_date)
                    close_event = {
                        "index": t["index"],
                        "symbol": t["symbol"],
                        "name": t["name"],
                        "asset_type": t["asset_type"],
                        "side": "sell",
                        "date": close_date,
                        "end_date": None,
                        "quantity": qty,
                        "amount": None,
                        "custom_price": None,
                        "auto_close": True,
                    }
                    trades_by_date.setdefault(close_date, []).append(close_event)
            else:
                held = pos_qty[key]
                if t.get("auto_close"):
                    if held <= 1e-10:
                        continue
                    sell_qty = min(qty, held)
                else:
                    if qty > held + 1e-8:
                        raise ValueError(
                            f"卖出数量 {qty:.4f} 超过 {t['symbol']} 在 {d.isoformat()} 的可用持仓 {held:.4f}"
                        )
                    sell_qty = min(qty, held)
                qty = sell_qty
                trade_val_native = sell_qty * exec_price
                trade_val_base = trade_val_native * fx_rate

                avg_cost_native = (pos_cost_native[key] / held) if held > 0 else 0.0
                avg_cost_base = (pos_cost_base[key] / held) if held > 0 else 0.0
                cost_removed_native = avg_cost_native * sell_qty
                cost_removed_base = avg_cost_base * sell_qty
                avg_entry_fx = (
                    (cost_removed_base / cost_removed_native)
                    if cost_removed_native > 1e-10
                    else fx_rate
                )

                # Exact decomposition: price_pnl + fx_pnl == trade_val_base - cost_removed_base
                step_price_pnl = (trade_val_native - cost_removed_native) * fx_rate
                step_fx_pnl = cost_removed_native * (fx_rate - avg_entry_fx)

                pos_qty[key] = max(0.0, held - sell_qty)
                pos_cost_native[key] = max(0.0, pos_cost_native[key] - cost_removed_native)
                pos_cost_base[key] = max(0.0, pos_cost_base[key] - cost_removed_base)
                realized_pnl_base[key] += trade_val_base - cost_removed_base
                realized_price_pnl_base[key] += step_price_pnl
                realized_fx_pnl_base[key] += step_fx_pnl
                total_sold_base += trade_val_base
                cashflows.append((d, trade_val_base))

            net_invested = total_bought_base - total_sold_base
            if net_invested > max_net_invested_base:
                max_net_invested_base = net_invested

            enriched_trades.append(
                {
                    "date": d.isoformat(),
                    "symbol": t["symbol"],
                    "name": unique_assets[key],
                    "asset_type": t["asset_type"],
                    "side": t["side"],
                    "quantity": round(qty, 6),
                    "price": round(exec_price, 4),
                    "price_source": price_source,
                    "currency": asset_currency,
                    "fx_rate": round(fx_rate, 6),
                    "amount_native": round(trade_val_native, 2),
                    "amount_base": round(trade_val_base, 2),
                }
            )

        # 3. End-of-day portfolio valuation
        day_value_base = 0.0
        for key, qty in pos_qty.items():
            if qty <= 1e-10:
                continue
            dates_list, closes_list = points_map[key]
            px = _lookup_price(dates_list, closes_list, d)
            fx_rate = fx_lookup.rate_to_base(_infer_currency(key[0], key[1]), d)
            day_value_base += qty * px * fx_rate

        prev_eod_value = day_value_base

        net_invested = total_bought_base - total_sold_base
        day_pnl = day_value_base + total_sold_base - total_bought_base
        day_ret_pct = (
            (day_pnl / max_net_invested_base) * 100.0
            if max_net_invested_base > 0
            else 0.0
        )

        chart_dates.append(d.isoformat())
        portfolio_values.append(round(day_value_base, 2))
        net_invested_series.append(round(net_invested, 2))
        pnl_series.append(round(day_pnl, 2))
        return_pct_series.append(round(day_ret_pct, 2))
        twr_pct_series.append(round((twr_nav - 1.0) * 100.0, 2))
        twr_nav_series.append(twr_nav)

    # Benchmark series aligned to timeline
    benchmark_pct_series: Optional[List[float]] = None
    benchmark_return_pct: Optional[float] = None
    alpha_pct: Optional[float] = None
    benchmark_label: Optional[str] = None
    benchmark_symbol: Optional[str] = None

    if benchmark_spec is not None and benchmark_key in points_map:
        b_dates, b_closes = points_map[benchmark_key]
        if b_dates and timeline[0] < b_dates[0]:
            warnings.append(
                {
                    "type": "early_benchmark_date",
                    "symbol": benchmark_spec[0],
                    "trade_date": timeline[0].isoformat(),
                    "earliest_date": b_dates[0].isoformat(),
                }
            )
        b_start = _lookup_price(b_dates, b_closes, timeline[0])
        if b_start > 0:
            benchmark_pct_series = [
                round(((_lookup_price(b_dates, b_closes, d) / b_start) - 1.0) * 100.0, 2)
                for d in timeline
            ]
            benchmark_return_pct = benchmark_pct_series[-1]
            alpha_pct = round((twr_nav - 1.0) * 100.0 - benchmark_return_pct, 2)
            benchmark_symbol = benchmark_spec[0]
            benchmark_label = benchmark_spec[2]

    end_date = timeline[-1]
    final_value = portfolio_values[-1]
    final_pnl = pnl_series[-1]
    final_ret_pct = return_pct_series[-1]

    xirr_raw = _compute_money_weighted_annualized_return(
        cashflows=cashflows,
        final_date=end_date,
        final_value=final_value,
    )
    xirr_pct = round(xirr_raw * 100.0, 2) if xirr_raw is not None else None

    holdings: List[Dict] = []
    total_realized = 0.0
    total_unrealized = 0.0
    total_price_pnl = 0.0
    total_fx_pnl = 0.0

    market_totals: Dict[str, float] = {}
    currency_totals: Dict[str, float] = {}

    for key, display_name in unique_assets.items():
        dates_list, closes_list = points_map[key]
        curr_px = _lookup_price(dates_list, closes_list, end_date)
        asset_currency = _infer_currency(key[0], key[1])
        fx_rate = fx_lookup.rate_to_base(asset_currency, end_date)
        qty = pos_qty[key]
        is_closed = qty <= 1e-8
        curr_val_native = 0.0 if is_closed else qty * curr_px
        curr_val_base = 0.0 if is_closed else curr_val_native * fx_rate
        cost_native = 0.0 if is_closed else pos_cost_native[key]
        cost_base = 0.0 if is_closed else pos_cost_base[key]
        avg_entry_fx = (cost_base / cost_native) if cost_native > 1e-10 else fx_rate

        unrealized = curr_val_base - cost_base
        unrealized_price_pnl = (curr_val_native - cost_native) * fx_rate
        unrealized_fx_pnl = cost_native * (fx_rate - avg_entry_fx)

        realized = realized_pnl_base[key]
        asset_price_pnl = realized_price_pnl_base[key] + unrealized_price_pnl
        asset_fx_pnl = realized_fx_pnl_base[key] + unrealized_fx_pnl
        total_asset_pnl = unrealized + realized

        total_realized += realized
        total_unrealized += unrealized
        total_price_pnl += asset_price_pnl
        total_fx_pnl += asset_fx_pnl

        if not is_closed and curr_val_base > 0:
            market_totals[key[1]] = market_totals.get(key[1], 0.0) + curr_val_base
            currency_totals[asset_currency] = currency_totals.get(asset_currency, 0.0) + curr_val_base

        denom = total_bought_asset_base[key] if total_bought_asset_base[key] > 0 else max_net_invested_base
        asset_ret_pct = (total_asset_pnl / denom) * 100.0 if denom > 0 else 0.0
        weight_pct = (curr_val_base / final_value * 100.0) if final_value > 0 and not is_closed else 0.0

        holdings.append(
            {
                "symbol": key[0],
                "name": display_name,
                "asset_type": key[1],
                "currency": asset_currency,
                "quantity": 0.0 if is_closed else round(qty, 6),
                "is_closed": is_closed,
                "avg_cost_base": round(cost_base / qty, 4) if not is_closed else 0.0,
                "current_price": round(curr_px, 4),
                "current_value_base": round(curr_val_base, 2),
                "weight_pct": round(weight_pct, 2),
                "cost_basis_base": round(cost_base, 2),
                "unrealized_pnl_base": round(unrealized, 2),
                "realized_pnl_base": round(realized, 2),
                "price_pnl_base": round(asset_price_pnl, 2),
                "fx_pnl_base": round(asset_fx_pnl, 2),
                "total_pnl_base": round(total_asset_pnl, 2),
                "return_pct": round(asset_ret_pct, 2),
            }
        )

    holdings.sort(key=lambda h: (h["is_closed"], -abs(h["current_value_base"]), -abs(h["total_pnl_base"])))

    def _build_allocation(totals: Dict[str, float]) -> List[Dict]:
        total_sum = sum(totals.values())
        items = [
            {
                "key": k,
                "value": round(v, 2),
                "weight_pct": round((v / total_sum) * 100.0, 2) if total_sum > 0 else 0.0,
            }
            for k, v in totals.items()
            if v > 0
        ]
        items.sort(key=lambda x: -x["value"])
        return items

    monthly_returns = _aggregate_periodic_returns(
        timeline, pnl_series, twr_nav_series, lambda d: d.strftime("%Y-%m")
    )
    yearly_returns = _aggregate_periodic_returns(
        timeline, pnl_series, twr_nav_series, lambda d: d.strftime("%Y")
    )

    return {
        "summary": {
            "base_currency": base_currency,
            "start_date": timeline[0].isoformat(),
            "end_date": end_date.isoformat(),
            "requested_end_date": requested_end_date.isoformat() if requested_end_date else None,
            "current_value": round(final_value, 2),
            "total_bought": round(total_bought_base, 2),
            "total_sold": round(total_sold_base, 2),
            "net_invested": round(total_bought_base - total_sold_base, 2),
            "max_net_invested": round(max_net_invested_base, 2),
            "total_pnl": round(final_pnl, 2),
            "realized_pnl": round(total_realized, 2),
            "unrealized_pnl": round(total_unrealized, 2),
            "price_pnl": round(total_price_pnl, 2),
            "fx_pnl": round(total_fx_pnl, 2),
            "total_return_pct": round(final_ret_pct, 2),
            "twr_return_pct": round((twr_nav - 1.0) * 100.0, 2),
            "xirr_pct": xirr_pct,
            "max_drawdown_pct": round(max_drawdown_pct, 2),
            "benchmark_symbol": benchmark_symbol,
            "benchmark_label": benchmark_label,
            "benchmark_return_pct": benchmark_return_pct,
            "alpha_pct": alpha_pct,
            "benchmark_error": benchmark_error,
            "trade_count": len(enriched_trades),
        },
        "chart": {
            "dates": chart_dates,
            "portfolio_values": portfolio_values,
            "net_invested_series": net_invested_series,
            "pnl_series": pnl_series,
            "return_pct_series": return_pct_series,
            "twr_pct_series": twr_pct_series,
            "benchmark_pct_series": benchmark_pct_series,
        },
        "periodic": {
            "monthly": monthly_returns,
            "yearly": yearly_returns,
        },
        "allocation": {
            "by_market": _build_allocation(market_totals),
            "by_currency": _build_allocation(currency_totals),
        },
        "holdings": holdings,
        "trades": enriched_trades,
        "warnings": warnings,
    }
