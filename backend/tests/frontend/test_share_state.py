"""Tests for one-click URL parameter sharing across all analysis tools."""

import json
from pathlib import Path
import shutil
import subprocess

import pytest

from app import app


ROOT = Path(__file__).resolve().parents[3]
SHARE_JS = ROOT / "frontend" / "js" / "share-state.js"
LOCALES_DIR = ROOT / "frontend" / "locales"

TOOL_ROUTES = [
    "/zh/heatmap",
    "/zh/yearly",
    "/zh/detail",
    "/zh/backtest",
    "/zh/stock-compare",
    "/zh/crash",
    "/zh/download",
    "/zh/vix",
    "/zh/exchange-loss",
]

TOOL_REGISTRATION_FILES = {
    "heatmap": ROOT / "frontend" / "js" / "heatmap.js",
    "yearly": ROOT / "frontend" / "js" / "price-change.js",
    "detail": ROOT / "frontend" / "js" / "price-detail.js",
    "backtest": ROOT / "frontend" / "js" / "backtest.js",
    "stock-compare": ROOT / "frontend" / "js" / "stock-compare.js",
    "crash": ROOT / "frontend" / "js" / "crash-stats.js",
    "download": ROOT / "frontend" / "js" / "data-download.js",
    "vix": ROOT / "frontend" / "js" / "vix-chart.js",
    "exchange-loss": ROOT / "frontend" / "js" / "exchange-loss.js",
}


@pytest.mark.parametrize("route", TOOL_ROUTES)
def test_route_pruned_tool_pages_include_share_button_and_script(route):
    client = app.test_client()
    resp = client.get(route)
    assert resp.status_code == 200
    html = resp.get_data(as_text=True)
    assert 'id="headerShareBtn"' in html
    assert '/js/share-state.js' in html


def test_all_nine_tools_register_share_serializers():
    for tab_name, path in TOOL_REGISTRATION_FILES.items():
        source = path.read_text(encoding="utf-8")
        assert f'gahShare.register("{tab_name}"' in source, f"Missing gahShare.register for {tab_name} in {path.name}"


def test_share_locales_exist_in_all_languages():
    required = {"button", "tooltip", "copiedShort", "copiedToast", "copyFailed"}
    for lang in ("zh-CN", "zh-TW", "en"):
        data = json.loads((LOCALES_DIR / f"{lang}.json").read_text(encoding="utf-8"))
        assert "share" in data
        assert required.issubset(data["share"].keys())
        for key in required:
            assert str(data["share"][key]).strip()


def test_share_state_js_pure_helpers():
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")

    script = r"""
const assert = require("assert");
const share = require(process.argv[1]);

// isIsoDate
assert.strictEqual(share.isIsoDate("2025-01-15"), true);
assert.strictEqual(share.isIsoDate("2025-02-30"), false);
assert.strictEqual(share.isIsoDate("2025-1-5"), false);
assert.strictEqual(share.isIsoDate(""), false);

// formatTypedSymbols / parseTypedSymbols
const formatted = share.formatTypedSymbols([
  { symbol: "qqq", type: "stock" },
  { symbol: "BTC", type: "crypto" },
  { symbol: "QQQ", type: "stock" },
  { symbol: "bad symbol!", type: "stock" },
]);
assert.strictEqual(formatted, "stock:QQQ,crypto:BTC");
assert.deepStrictEqual(share.parseTypedSymbols(formatted, "stock", 10), [
  { symbol: "QQQ", type: "stock" },
  { symbol: "BTC", type: "crypto" },
]);
assert.deepStrictEqual(share.parseTypedSymbols("AAPL,MSFT", "stock", 10), [
  { symbol: "AAPL", type: "stock" },
  { symbol: "MSFT", type: "stock" },
]);

// formatPortfolio / parsePortfolio
const pf = share.formatPortfolio([
  { type: "stock", symbol: "qqq", weight: 60 },
  { type: "stock", symbol: "tlt", weight: 40 },
  { type: "stock", symbol: "BAD", weight: 0 },
]);
assert.strictEqual(pf, "stock:QQQ:60,stock:TLT:40");
assert.deepStrictEqual(share.parsePortfolio(pf, 15), [
  { type: "stock", symbol: "QQQ", weight: 60 },
  { type: "stock", symbol: "TLT", weight: 40 },
]);
assert.deepStrictEqual(share.parsePortfolio("invalid:QQQ:50,stock:SPY:-10,stock:QQQ:100"), [
  { type: "stock", symbol: "QQQ", weight: 100 },
]);

// buildUrlFromParts omits empty/null/undefined values
const built = share.buildUrlFromParts("https://qqq.tools24.uk", "/zh/backtest", {
  mode: "single",
  symbol: "QQQ",
  type: "stock",
  empty: "",
  missing: null,
  undef: undefined,
  amount: "1000",
});
assert.strictEqual(
  built,
  "https://qqq.tools24.uk/zh/backtest?mode=single&symbol=QQQ&type=stock&amount=1000"
);
"""
    proc = subprocess.run([node, "-e", script, str(SHARE_JS)], capture_output=True, text=True, check=False)
    assert proc.returncode == 0, f"Node test failed:\nstdout: {proc.stdout}\nstderr: {proc.stderr}"


def test_dynamic_og_metadata_for_shared_urls_keeps_clean_canonical():
    client = app.test_client()

    resp = client.get("/zh/backtest?mode=single&symbol=NVDA&strategy=dca&start=2022-01-01")
    assert resp.status_code == 200
    html = resp.get_data(as_text=True)
    assert "<title>NVDA DCA 投资回测 - GlobalAssetHistory</title>" in html
    assert 'property="og:title" content="NVDA DCA 投资回测 - GlobalAssetHistory"' in html
    assert 'rel="canonical" href="' in html
    assert 'symbol=NVDA' not in html.split('rel="canonical"', 1)[1].split(">", 1)[0]

    resp_en = client.get("/en/yearly?symbols=stock:AAPL,crypto:BTC")
    assert resp_en.status_code == 200
    html_en = resp_en.get_data(as_text=True)
    assert "<title>AAPL / BTC Yearly Returns - GlobalAssetHistory</title>" in html_en
    assert 'property="og:title" content="AAPL / BTC Yearly Returns - GlobalAssetHistory"' in html_en

    resp_pf = client.get("/zh/backtest?mode=portfolio&portfolio=stock:QQQ:60,stock:TLT:40")
    assert resp_pf.status_code == 200
    assert "QQQ 60% + TLT 40% 组合回测" in resp_pf.get_data(as_text=True)

    # Malicious query values must be ignored instead of injected into title/meta.
    resp_bad = client.get("/zh/detail?symbol=<script>alert(1)</script>")
    assert resp_bad.status_code == 200
    assert "<script>alert(1)</script>" not in resp_bad.get_data(as_text=True)


def test_ux_fixes_and_export_card_wiring():
    settings_js = (ROOT / "frontend" / "js" / "site-settings.js").read_text(encoding="utf-8")
    assert '"/settings"' not in settings_js

    vix_badge_js = (ROOT / "frontend" / "js" / "vix-badge.js").read_text(encoding="utf-8")
    assert "vix-badge-short" in vix_badge_js
    assert "vix-badge-full" in vix_badge_js

    share_js = SHARE_JS.read_text(encoding="utf-8")
    assert "exportCard:" in share_js
    assert 'id="pcExportCardBtn"' in (ROOT / "frontend" / "price-change.html").read_text(encoding="utf-8")
