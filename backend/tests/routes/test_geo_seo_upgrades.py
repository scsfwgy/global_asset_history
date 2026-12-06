"""Regression & verification tests for SEO and GEO upgrades."""

import json
import os
from pathlib import Path
import re
import xml.etree.ElementTree as ET

import pytest

import app as app_module
from app import FRONTEND_DIR, KNOWLEDGE_ARTICLES, app as flask_app
from service.price_change.common import PriceSeries

SITE_URL = "https://test.local"
SITEMAP_NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
ROOT_DIR = Path(__file__).resolve().parents[3]


@pytest.fixture
def client():
    os.environ["SITE_URL"] = SITE_URL
    flask_app.config["TESTING"] = True
    with flask_app.test_client() as c:
        yield c


def _sitemap_locs(client):
    resp = client.get("/sitemap.xml")
    assert resp.status_code == 200
    root = ET.fromstring(resp.get_data(as_text=True))
    return [u.findtext(f"{SITEMAP_NS}loc") for u in root.findall(f"{SITEMAP_NS}url")]


def _json_ld(html: str) -> dict:
    match = re.search(
        r'<script type="application/ld\+json">\s*(.*?)\s*</script>',
        html,
        flags=re.DOTALL,
    )
    assert match
    return json.loads(match.group(1))


def test_every_sitemap_url_returns_http_200(client):
    """Zero 500s or 404s across all sitemap URLs, including all zh-TW articles and /assets/*."""
    locs = _sitemap_locs(client)
    assert len(locs) > 100
    for loc in locs:
        path = loc.replace(SITE_URL, "")
        resp = client.get(path)
        assert resp.status_code == 200, f"{path} returned {resp.status_code}"


def test_zh_tw_knowledge_articles_render_traditional_metadata_and_breadcrumbs(client):
    resp = client.get("/zh-TW/knowledge/value-investing")
    assert resp.status_code == 200
    html = resp.get_data(as_text=True)
    assert '<html lang="zh-TW"' in html
    assert "何為價值投資 - GlobalAssetHistory" in html
    graph = _json_ld(html)["@graph"]
    crumbs = next(n for n in graph if n["@type"] == "BreadcrumbList")["itemListElement"]
    assert crumbs[0]["item"] == f"{SITE_URL}/zh-TW/"


def test_html_payload_size_and_body_offset_after_asset_extraction(client):
    for path in ("/zh/yearly", "/en/backtest", "/zh/knowledge/spy-volatility-history"):
        html = client.get(path).get_data(as_text=True)
        body_offset = html.find("<body")
        assert body_offset != -1
        assert body_offset < 15_000, f"{path}: <body at byte {body_offset}"
        assert len(html.encode("utf-8")) < 75_000, f"{path}: HTML too large ({len(html)})"
        assert '/css/price-change.css?v=' in html
        assert '/js/page-init.js?v=' in html
        assert '/js/page-router.js?v=' in html


def test_ssr_i18n_localizes_english_and_traditional_chinese_tools(client):
    en_bt = client.get("/en/backtest").get_data(as_text=True)
    assert ">Backtest</h1>" in en_bt
    assert ">Yearly Returns</a>" in en_bt
    assert "价值投资，相信长期的力量" not in en_bt
    assert "Tools &amp; Trackers" in en_bt

    en_etf = client.get("/en/etf-market").get_data(as_text=True)
    assert ">A-Share ETF Live Quotes</h1>" in en_etf
    assert "513100" in en_etf
    assert "513300" in en_etf

    tw_yearly = client.get("/zh-TW/yearly").get_data(as_text=True)
    assert ">歷年漲跌幅</h1>" in tw_yearly
    assert "價值投資，相信長期的力量" in tw_yearly


def test_qdii_funds_ssr_renders_cached_snapshot_rows(client):
    resp = client.get("/zh/qdii-funds")
    assert resp.status_code == 200
    assert resp.headers["X-Robots-Tag"] == "index,follow"
    html = resp.get_data(as_text=True)
    assert "建信纳斯达克100" in html


def test_qqq_return_calculator_is_differentiated_from_backtest(client):
    html = client.get("/en/tools/qqq-return-calculator").get_data(as_text=True)
    assert ">QQQ Return Calculator</h1>" in html
    assert 'id="btSymbolInput"' in html
    assert 'value="QQQ"' in html
    assert 'class="qqq-calc-context"' in html
    graph = _json_ld(html)["@graph"]
    assert any(node["@type"] == "FAQPage" for node in graph)


def test_footer_links_eliminate_orphan_pages(client):
    for prefix in ("/zh", "/en"):
        html = client.get(f"{prefix}/").get_data(as_text=True)
        for target in (
            f"{prefix}/etf-market",
            f"{prefix}/tools/qqq-return-calculator",
            f"{prefix}/knowledge/vix-vxn-investing-signal",
            f"{prefix}/assets",
            "/datasets/index.json",
            "/llms.txt",
        ):
            assert f'href="{target}"' in html


def test_differentiated_og_images_exist_and_emit_matching_dimensions(client):
    assert (FRONTEND_DIR / "doc" / "screenshot" / "monthly-trend.png").exists()
    assert (FRONTEND_DIR / "doc" / "screenshot" / "monthly-breakdown.png").exists()

    bt_html = client.get("/en/backtest").get_data(as_text=True)
    assert f"{SITE_URL}/doc/screenshot/monthly-trend.png" in bt_html
    assert 'property="og:image:width" content="2784"' in bt_html
    assert 'property="og:image:height" content="1302"' in bt_html

    etf_html = client.get("/en/etf-market").get_data(as_text=True)
    assert f"{SITE_URL}/doc/screenshot/monthly-breakdown.png" in etf_html
    assert 'property="og:image:height" content="1166"' in etf_html


def test_cdn_cache_headers_and_vary_for_prefixed_vs_unprefixed(client):
    prefixed = client.get("/en/yearly")
    assert prefixed.headers["Cache-Control"] == "no-cache, max-age=0, must-revalidate"
    assert "s-maxage=3600" in prefixed.headers["Vercel-CDN-Cache-Control"]

    unprefixed = client.get("/yearly")
    assert unprefixed.headers["Vercel-CDN-Cache-Control"] == "no-cache"
    assert "Accept-Language" in unprefixed.headers.get("Vary", "")


def test_unknown_paths_return_real_404(client):
    for bad in ("/nonexistent", "/en/nonexistent", "/zh/assets/UNKNOWN999", "/en/knowledge/missing.md"):
        resp = client.get(bad)
        assert resp.status_code == 404, f"{bad} returned {resp.status_code}"
        assert resp.headers.get("X-Robots-Tag") == "noindex,nofollow"


def test_enriched_json_ld_schemas(client):
    # FAQPage + Dataset on SPY volatility history
    spy_html = client.get("/en/knowledge/spy-volatility-history").get_data(as_text=True)
    spy_types = {n["@type"] for n in _json_ld(spy_html)["@graph"]}
    assert {"Organization", "WebSite", "Article", "BreadcrumbList", "Dataset", "FAQPage"} <= spy_types

    # DefinedTermSet on glossary
    terms_html = client.get("/zh/knowledge/financial-terms").get_data(as_text=True)
    terms_types = {n["@type"] for n in _json_ld(terms_html)["@graph"]}
    assert "DefinedTermSet" in terms_types

    # Organization logo + WebApplication featureList
    home_graph = _json_ld(client.get("/en/").get_data(as_text=True))["@graph"]
    org = next(n for n in home_graph if n["@type"] == "Organization")
    webapp = next(n for n in home_graph if n["@type"] == "WebApplication")
    assert "logo" in org
    assert "featureList" in webapp and len(webapp["featureList"]) >= 4


def test_robots_llms_and_markdown_endpoints(client):
    robots = client.get("/robots.txt").get_data(as_text=True)
    for bot in ("OAI-SearchBot", "PerplexityBot", "Claude-SearchBot", "GPTBot"):
        assert f"User-agent: {bot}" in robots

    llms = client.get("/llms.txt").get_data(as_text=True)
    assert "/datasets/index.json" in llms
    assert "/datasets/spy-major-drawdowns.csv" in llms
    assert "/llms-full.txt" in llms
    assert "/en/assets/SPY" in llms

    llms_full = client.get("/llms-full.txt")
    assert llms_full.status_code == 200
    assert "SPY Volatility History" in llms_full.get_data(as_text=True)

    md_resp = client.get("/en/knowledge/spy-volatility-history.md")
    assert md_resp.status_code == 200
    assert "text/markdown" in md_resp.mimetype
    md_text = md_resp.get_data(as_text=True)
    assert md_text.startswith("# SPY Volatility History")
    assert "| Episode | Peak | Trough |" in md_text


def test_public_datasets_index_and_csvs(client):
    idx = client.get("/datasets/index.json")
    assert idx.status_code == 200
    data = idx.get_json()
    assert len(data["datasets"]) >= 7

    for path, header in [
        ("/datasets/spy-major-drawdowns.csv", "episode,peak_date,trough_date,drawdown"),
        ("/datasets/spy-extreme-days.csv", "date,direction,return,context"),
        ("/datasets/vix-vxn-threshold-stats.csv", "entry_condition,samples,mean_1y,median_1y"),
        ("/datasets/cn-us-etf-fees.csv", "group,code,name,mgmt_fee,custody_fee"),
        ("/datasets/qdii-funds.csv", "index,code,name,share_class,company"),
    ]:
        resp = client.get(path)
        assert resp.status_code == 200
        assert resp.mimetype == "text/csv"
        lines = resp.get_data(as_text=True).strip().splitlines()
        assert lines[0].startswith(header)
        assert len(lines) > 2


def test_asset_landing_pages_and_cached_metrics_hydration(client, monkeypatch):
    hub = client.get("/en/assets")
    assert hub.status_code == 200
    hub_html = hub.get_data(as_text=True)
    assert "/en/assets/SPY" in hub_html
    assert "/css/price-change.css?v=" in hub_html

    # Without cache: still renders cleanly
    monkeypatch.setattr("seo_assets._get_cached_daily_series", lambda symbol, asset_type: None)
    resp_nocache = client.get("/zh/assets/QQQ")
    assert resp_nocache.status_code == 200
    assert "QQQ" in resp_nocache.get_data(as_text=True)

    # With cached PriceSeries: renders computed annual return rows & Dataset schema
    sample_series = PriceSeries(
        timestamps=[1672531200, 1703980800, 1735603200],  # 2023-01-01, 2023-12-31, 2024-12-31
        closes=[380.0, 475.0, 580.0],
        source="test-cache",
        fetched_at=9999999999,
    )
    monkeypatch.setattr("seo_assets._get_cached_daily_series", lambda symbol, asset_type: sample_series)
    resp_cached = client.get("/zh-TW/assets/SPY")
    assert resp_cached.status_code == 200
    html = resp_cached.get_data(as_text=True)
    assert "2024" in html
    assert "+22.11%" in html
    graph_types = {n["@type"] for n in _json_ld(html)["@graph"]}
    assert {"Organization", "WebSite", "FinancialProduct", "FAQPage", "BreadcrumbList", "Dataset"} <= graph_types


def test_vercel_json_rewrites_include_new_geo_and_asset_routes():
    cfg = json.loads((ROOT_DIR / "vercel.json").read_text(encoding="utf-8"))
    sources = {item["source"] for item in cfg["rewrites"]}
    for required in (
        "/llms-full.txt",
        "/assets",
        "/assets/:slug",
        "/:lang(en|zh-TW|zh)/assets",
        "/:lang(en|zh-TW|zh)/assets/:slug",
        "/knowledge/:sub.md",
        "/:lang(en|zh-TW|zh)/knowledge/:sub.md",
    ):
        assert required in sources
