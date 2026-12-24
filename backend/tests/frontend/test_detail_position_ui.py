"""Static integration checks for the detail current-position waterline dashboard."""

import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[3]


def _source(relative_path: str) -> str:
    return (ROOT / relative_path).read_text(encoding="utf-8")


def test_detail_page_has_waterline_dashboard_markup_and_styles():
    page = _source("frontend/price-change.html")
    styles = _source("frontend/css/price-change.css")

    for element_id in (
        "pdPositionSection",
        "pdPositionBadge",
        "pdPositionGrid",
        "pdPositionHistory",
        "pdPositionNote",
    ):
        assert f'id="{element_id}"' in page

    for selector in (
        ".pd-position-badge",
        ".pd-position-grid",
        ".pd-position-card",
        ".pd-position-track",
        ".pd-position-midline",
        ".pd-position-dot",
        ".pd-position-history",
        ".pd-position-history-grid",
    ):
        assert selector in styles


def test_detail_script_renders_position_on_load_and_fundamentals_update():
    script = _source("frontend/js/price-detail.js")

    assert "function renderPosition(result, fundamentalsHistory)" in script
    assert "renderPosition(result, null);" in script
    assert "renderPosition(result, cached);" in script
    assert "renderPosition(result, payload);" in script
    assert 'gahResearch.link("crash"' in script


def test_waterline_dashboard_i18n_keys_complete_in_all_locales():
    expected_keys = {
        "positionTitle",
        "positionDescription",
        "positionZoneHigh",
        "positionZonePullback",
        "positionZoneCorrection",
        "positionZoneBear",
        "positionAthLabel",
        "positionAtAth",
        "positionDaysSinceAth",
        "positionAthMeta",
        "position52wLabel",
        "position52wTag",
        "position52wMeta",
        "positionLowPrefix",
        "positionHighPrefix",
        "positionMa200Label",
        "positionAboveMa200",
        "positionBelowMa200",
        "positionMa200Meta",
        "positionValuationLabel",
        "positionValuationTag",
        "positionHistoryDrawdownTitle",
        "positionHistoryNearAthTitle",
        "positionHorizon3m",
        "positionHorizon6m",
        "positionHorizon12m",
        "positionHorizonMeta",
        "positionNoSamples",
        "positionFootnote",
    }
    for locale_path in (
        "frontend/locales/zh-CN.json",
        "frontend/locales/zh-TW.json",
        "frontend/locales/en.json",
    ):
        detail_copy = json.loads(_source(locale_path))["detail"]
        missing = expected_keys - detail_copy.keys()
        assert not missing, f"Missing keys in {locale_path}: {missing}"
