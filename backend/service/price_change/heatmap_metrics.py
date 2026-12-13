"""Calendar-aligned returns and compact daily previews for the overview."""
import math
from datetime import date, datetime, timedelta, timezone

TRAILING = {"1y": 1, "3y": 3, "5y": 5, "10y": 10}


def years_before(day: date, years: int) -> date:
    try:
        return day.replace(year=day.year - years)
    except ValueError:  # Feb 29 in a non-leap target year
        return day.replace(year=day.year - years, day=28)


def change(points, anchor: date):
    """Use the last close on or before the anchor, allowing for market holidays."""
    if not points or points[-1][0] <= anchor:
        return None
    for day, price in reversed(points):
        if day <= anchor:
            if (anchor - day).days > 14:
                return None
            return (points[-1][1] / price - 1) * 100
    return None


def preview(series):
    points = [(datetime.fromtimestamp(ts, timezone.utc).date(), price)
              for ts, price in zip(series.timestamps, series.closes)
              if price and price > 0 and math.isfinite(price)]
    if not points:
        return {}
    day, price = points[-1]
    anchor = years_before(day, 1)
    recent = [v for d, v in points if d >= anchor]
    # Bound the payload and keep both endpoints.
    line = [recent[round(i * (len(recent) - 1) / 99)] for i in range(100)] if len(recent) > 100 else recent
    return {
        "as_of": day.isoformat(), "line": line,
        "month": change(points, day.replace(day=1) - timedelta(days=1)),
        "year": change(points, day.replace(month=1, day=1) - timedelta(days=1)),
        "1y": change(points, anchor),
        "peak": (price / max(v for _, v in points) - 1) * 100,
    }
