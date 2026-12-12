"""Month-end entry cohorts and exact-date comparisons from daily closes."""
from datetime import timedelta
from statistics import median


def _window(days, prices, start, end):
    base = peak = prices[start]
    high = low = peak_idx = start
    loss_run = longest = 0
    loss_end = None
    drawdown = 0.0
    for i in range(start + 1, end + 1):
        price = prices[i]
        if price >= peak:
            peak, peak_idx = price, i
        fall = price / peak - 1
        if fall < drawdown:
            drawdown, high, low = fall, peak_idx, i
        loss_run = loss_run + 1 if price < base else 0
        if loss_run > longest:
            longest = loss_run
            loss_end = i
    recovery = next((i for i in range(low + 1, end + 1)
                     if prices[i] >= prices[high]), None) if drawdown else None
    return {
        "return_pct": round((prices[end] / base - 1) * 100, 8),
        "drawdown_pct": round(drawdown * 100, 4),
        "peak": days[high].isoformat() if drawdown else None,
        "trough": days[low].isoformat() if drawdown else None,
        "recovered": days[recovery].isoformat() if recovery is not None else None,
        "loss_days": longest,
        "breakeven": days[loss_end + 1].isoformat() if loss_end is not None and loss_end < end else None,
    }


def holding_windows(primary, benchmark, years, today):
    """Only complete calendar months with observations near month-end qualify."""
    days = sorted(primary.keys() & benchmark.keys() if benchmark else primary)
    prices = [[series[day] for day in days] for series in (primary, benchmark) if series]
    months = {}
    for i, day in enumerate(days):
        if day >= today.replace(day=1):
            break
        next_month = (day.replace(day=28) + timedelta(days=4)).replace(day=1)
        if (next_month - day).days <= 10:
            months[day.year * 12 + day.month] = i
    rows = []
    span = years * 12
    for month, start in months.items():
        end = months.get(month + span)
        if end is None or any(m not in months for m in range(month + 1, month + span)):
            continue
        rows.append({
            "start": days[start].isoformat(), "end": days[end].isoformat(),
            "results": [_window(days, series, start, end) for series in prices],
        })
    returns = [row["results"][0]["return_pct"] for row in rows]
    return {
        "windows": rows, "loss_count": sum(r < 0 for r in returns),
        "median_pct": median(returns) if rows else None,
        "worst_pct": min(returns, default=None),
    }
