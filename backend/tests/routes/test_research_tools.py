"""Regression checks for the server-rendered research tools and API contracts."""
from types import SimpleNamespace

import pytest


@pytest.mark.parametrize("lang", ["zh", "zh-TW", "en"])
def test_picker_and_holding_scripts_survive_route_pruning(client, lang):
    for path in ("heatmap", "detail", "backtest", "yearly", "download", "crash", "stock-compare", "etf-market"):
        response = client.get(f"/{lang}/{path}")
        assert response.status_code == 200
        page = response.get_data(as_text=True)
        assert 'id="researchOpen"' in page
        assert '/js/tool-nav.js' in page
        assert page.index("/js/api.js") < page.index("/js/research.js")
        assert ('id="holding"' in page) == (path == "detail")
        assert ("/js/holding.js" in page) == (path == "detail")
        if path == "detail":
            assert page.index("/js/research.js") < page.index("/js/holding.js") < page.index("/js/price-detail.js")
        if path == "backtest":
            assert 'id="btPressure"' in page
            assert 'value="0"' in page.split('id="pcBtAnimSeconds"', 1)[1].split(">", 1)[0]
        if path == "download":
            assert 'id="downloadBasis"' in page


def test_research_locales_match(client):
    locales = [client.get(f"/locales/{lang}.json").json["research"] for lang in ("zh-CN", "zh-TW", "en")]
    assert locales[0].keys() == locales[1].keys() == locales[2].keys()
    for locale in locales:
        assert all(locale.values())
        assert locale["emptyWatch"] and "openIn" not in locale
        assert set(locale["quick"]) == {"detail", "yearly", "backtest", "crash", "download", "stock-compare"}
        assert all(locale["quick"].values())


def test_download_rejects_unknown_basis(client):
    response = client.post("/api/price-change/history-download", json={
        "type": "stock", "symbol": "QQQ", "start_date": "2024-01-01",
        "end_date": "2024-12-31", "basis": "mixed",
    })
    assert response.status_code == 400
    assert "basis" in response.json["error"]


def test_preview_validates_input(client, monkeypatch):
    monkeypatch.setattr("routes.price_change._fetch_daily_series_cached", lambda *_: SimpleNamespace(timestamps=[], closes=[]))
    url = "/api/price-change/heatmap-preview"
    assert client.post(url, json={"symbol": "0700.HK", "type": "hk_stock"}).json == {}
    assert client.post(url, json={"symbol": "AAPL", "type": "watch"}).status_code == 400
    assert client.post(url, json={"symbol": "../", "type": "stock"}).status_code == 400
