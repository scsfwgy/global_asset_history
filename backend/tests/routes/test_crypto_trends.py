"""Exercise search aggregates without writing to the shared Redis instance."""
from datetime import date, timedelta
from unittest.mock import Mock

import pytest

from service.price_change import cache_store

URL = "/api/price-change/crypto-trends"


def test_disabled_stats_and_config(client):
    assert {"BTC", "ETH", "SUI"} <= set(client.get("/api/price-change/config").json["crypto_symbols"])
    res = client.get(URL)
    assert res.json == {"symbols": []}
    assert res.headers.get("Cache-Control") == "public, max-age=300, s-maxage=300"
    assert client.post(URL, json={"symbol": "BTC"}).json == {"ok": False}


@pytest.mark.parametrize("body", [
    {}, ["ETH"], {"symbol": []}, {"symbol": "AAPL"}, {"symbol": "ETH/USDT"},
    {"symbol": "BTC", "query": "anything"}, {"symbol": "BTC", "count": 12},
])
def test_only_configured_codes_and_no_extra_fields(client, body):
    assert client.post(URL, json=body).status_code == 400


def test_write_only_code_and_counter_with_expiry(client, monkeypatch):
    command = Mock(return_value=1)
    monkeypatch.setattr(cache_store, "is_enabled", lambda: True)
    monkeypatch.setattr(cache_store, "_command", command)
    assert client.post(URL, json={"symbol": " btc "}).json == {"ok": True}
    command.assert_called_once()
    op, script, keys, key, field, ttl = command.call_args.args[0]
    assert (op, keys, field, ttl) == ("EVAL", "1", "BTC", "604800")
    assert key.startswith("gah:crypto_search:")
    assert "HINCRBY" in script and "EXPIRE" in script


def test_rank_seven_days_threshold_and_partial_failure(client, monkeypatch):
    session = Mock()
    monkeypatch.setattr(cache_store, "_session", lambda: session)
    monkeypatch.setattr(cache_store, "is_enabled", lambda: True)
    days = [{"result": []} for _ in range(7)]
    days[0]["result"] = ["BTC", "2", "ETH", "3", "SOL", "1", "INVALID", "999"]
    days[6]["result"] = {"BTC": "2", "SOL": "1"}
    session.post.return_value.json.return_value = days
    assert client.get(URL).json == {"symbols": []}
    commands = session.post.call_args.kwargs["json"]
    assert len(commands) == 7 and all(op == "HGETALL" for op, _ in commands)
    dates = [date.fromisoformat(key.split(":")[-1]) for _, key in commands]
    assert dates == [dates[0] - timedelta(days=i) for i in range(7)]
    days[3]["result"] = ["SOL", 1]
    assert client.get(URL).json == {"symbols": ["BTC", "ETH", "SOL"]}
    days[2]["result"] = {"SUI": 10, "DOT": 9, "XRP": 8, "LTC": 7}
    assert client.get(URL).json == {"symbols": ["SUI", "DOT", "XRP", "LTC", "BTC"]}
    days[6] = {"error": "unavailable"}
    assert client.get(URL).json == {"symbols": []}
