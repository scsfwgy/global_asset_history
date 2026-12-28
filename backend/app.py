"""Standalone Flask app for Price Change feature."""
import hmac
import html
import csv
import hashlib
import io
import json
import logging
import os
import re
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from time import perf_counter
from uuid import uuid4

import qrcode
from qrcode.image.svg import SvgPathImage
from flask import Flask, Response, jsonify, redirect, request, send_from_directory
from flask_cors import CORS

from routes.price_change import price_change_bp
from routes.wishes import wishes_bp
from routes.etf_market import etf_market_bp
from service import traffic_diagnostics, visitor_geo, visitor_stats
from service.tools24_release import get_release as get_tools24_release
from service.tools24_release import set_release as set_tools24_release
from service.price_change.config import get_site_base_url
from service.price_change import cache_store, diagnostics
from service.price_change.price_change_service import _fetch_daily_series_cached
from seo_data import (
    ARTICLE_FAQS,
    FINANCIAL_GLOSSARY_TERMS,
    QQQM_TOP_HOLDINGS,
    SPY_EXTREME_DAYS,
    SPY_MAJOR_DRAWDOWNS,
    VIX_VXN_THRESHOLD_STATS,
    build_etf_market_ssr_rows,
    build_qdii_ssr_rows,
    build_qqq_calculator_context_html,
    iter_etf_fee_csv_rows,
    iter_qdii_csv_rows,
)
from seo_rendering import localize_html_document, prune_route_document
from seo_markdown import render_article_markdown
from seo_assets import (
    CORE_SEO_ASSETS,
    get_seo_asset,
    load_cached_asset_metrics,
    render_asset_detail_html,
    render_assets_index_html,
)

from routes.site_config import site_config_bp

app = Flask(__name__, static_folder=None)
app.register_blueprint(site_config_bp)
CORS(app)
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)
# Werkzeug's default access log includes the raw query string. The application
# emits a structured, sanitized API request log below instead.
logging.getLogger("werkzeug").setLevel(logging.WARNING)

app.register_blueprint(price_change_bp)
app.register_blueprint(wishes_bp)
app.register_blueprint(etf_market_bp)

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"
ROBOT_BLOCKED_PREFIXES = ("/api/", "/settings")
_FRONTEND_VERSION_LOCK = threading.Lock()
_FRONTEND_VERSION_SIGNATURE = None
_FRONTEND_VERSION_VALUE = None


def _frontend_asset_version() -> str:
    """Return a content fingerprint that changes for uncommitted frontend edits.

    The lightweight stat signature avoids re-hashing unchanged files on every
    HTML request, while file contents—not the Git commit—produce the version.
    """
    global _FRONTEND_VERSION_SIGNATURE, _FRONTEND_VERSION_VALUE
    files = sorted(
        path for path in FRONTEND_DIR.rglob("*")
        if path.is_file() and path.suffix.lower() in {".css", ".js", ".json", ".html"}
    )
    signature = tuple((str(path.relative_to(FRONTEND_DIR)), path.stat().st_mtime_ns, path.stat().st_size) for path in files)
    if signature == _FRONTEND_VERSION_SIGNATURE and _FRONTEND_VERSION_VALUE:
        return _FRONTEND_VERSION_VALUE
    with _FRONTEND_VERSION_LOCK:
        if signature != _FRONTEND_VERSION_SIGNATURE or not _FRONTEND_VERSION_VALUE:
            digest = hashlib.sha256()
            for path in files:
                digest.update(str(path.relative_to(FRONTEND_DIR)).encode("utf-8"))
                digest.update(b"\0")
                digest.update(path.read_bytes())
                digest.update(b"\0")
            _FRONTEND_VERSION_SIGNATURE = signature
            _FRONTEND_VERSION_VALUE = digest.hexdigest()[:12]
    return _FRONTEND_VERSION_VALUE


def _version_frontend_assets(html_text: str, version: str) -> str:
    """Append the current content version to local CSS and JavaScript URLs."""
    return re.sub(
        r'((?:src|href)="/(?:css|js)/[^"?]+)(?:\?[^"#]*)?("\s*)',
        rf'\1?v={version}\2',
        html_text,
    )

KNOWLEDGE_ARTICLES = {
    "/knowledge/how-to-buy-us-stocks": {
        "legacy_paths": ["/knowledge/how-to-buy"],
        "subtab": "how-to-buy",
        "en_indexable": True,
        "published": "2026-06-15",
        "updated": "2026-08-11",
        "title": {
            "zh-CN": "如何用稳定币购买美股和ETF - GlobalAssetHistory",
            "zh-TW": "如何用穩定幣購買美股和ETF - GlobalAssetHistory",
            "en": "How to Buy US Stocks and ETFs with Stablecoins — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "了解通过 BIT、币安和 Bitget 等平台用 USDT、USDC 参与美股和 ETF 的方式、产品结构、适合人群与风险提示。",
            "zh-TW": "瞭解透過 BIT、幣安和 Bitget 等平臺用 USDT、USDC 參與美股和 ETF 的方式、產品結構、適合人群與風險提示。",
            "en": "A practical guide to buying US stocks and ETFs with USDT or USDC through crypto platforms, including product structure, suitability, and risks.",
        },
        "keywords": {
            "zh-CN": "稳定币买美股,USDT买美股,USDC买美股,币安美股,Bitget Stocks,BIT美股,代币化股票,rToken,美股ETF",
            "zh-TW": "穩定幣買美股,USDT買美股,USDC買美股,幣安美股,Bitget Stocks,BIT美股,代幣化股票,rToken,美股ETF",
            "en": "buy US stocks with stablecoins,USDT US stocks,USDC ETFs,Binance stocks,Bitget Stocks,BIT stocks,tokenized stocks,rToken,US ETFs",
        },
    },
    "/knowledge/value-investing": {
        "legacy_paths": ["/knowledge/what-is-value-investing"],
        "subtab": "value-investing",
        "en_indexable": True,
        "published": "2026-07-09",
        "updated": "2026-08-11",
        "title": {
            "zh-CN": "何为价值投资 - GlobalAssetHistory",
            "zh-TW": "何為價值投資 - GlobalAssetHistory",
            "en": "What Is Value Investing — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "用科普方式理解价值投资：投资和交易的区别、好投资品的特征、长期持有的前提、回撤修复和普通投资者如何建立投资系统。",
            "zh-TW": "用科普方式理解價值投資：投資和交易的區別、好投資品的特徵、長期持有的前提、回撤修復和普通投資者如何建立投資系統。",
            "en": "A plain-language guide to value investing: investing vs trading, durable asset traits, long-term holding, drawdown recovery, and building an investing system.",
        },
        "keywords": {
            "zh-CN": "价值投资,长期投资,投资和交易,好公司,安全边际,投资体系,回撤修复,普通投资者",
            "zh-TW": "價值投資,長期投資,投資和交易,好公司,安全邊際,投資體系,回撤修復,普通投資者",
            "en": "value investing,long-term investing,investing vs trading,quality business,margin of safety,drawdown recovery,investment system",
        },
    },
    "/knowledge/core-etf-guide": {
        "legacy_paths": ["/knowledge/etf-intro"],
        "subtab": "etf-intro",
        "en_indexable": True,
        "published": "2026-06-15",
        "updated": "2026-08-11",
        "title": {
            "zh-CN": "核心美股ETF指南：SPY、VOO、QQQ、SMH、DRAM、EWY - GlobalAssetHistory",
            "zh-TW": "核心美股ETF指南：SPY、VOO、QQQ、SMH、DRAM、EWY - GlobalAssetHistory",
            "en": "Core US ETF Guide: SPY, VOO, QQQ, SMH, DRAM, EWY — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "对比核心美股 ETF、科技与半导体 ETF、DRAM 与 EWY 的历史表现、持仓特征、热门原因和主要风险。",
            "zh-TW": "對比核心美股 ETF、科技與半導體 ETF、DRAM 與 EWY 的歷史表現、持倉特徵、熱門原因和主要風險。",
            "en": "Compare core US ETFs, technology and semiconductor ETFs, plus DRAM and EWY by performance, holdings, investment use case, and key risks.",
        },
        "keywords": {
            "zh-CN": "核心ETF,美股ETF,SPY,VOO,QQQ,QQQM,VGT,XLK,SMH,SOXX,DRAM,EWY,ETF持仓,ETF配置",
            "zh-TW": "核心ETF,美股ETF,SPY,VOO,QQQ,QQQM,VGT,XLK,SMH,SOXX,DRAM,EWY,ETF持倉,ETF配置",
            "en": "core ETFs,US ETFs,SPY,VOO,QQQ,QQQM,VGT,XLK,SMH,SOXX,DRAM,EWY,ETF holdings,ETF allocation",
        },
    },
    "/knowledge/nasdaq-etf-guide": {
        "legacy_paths": ["/knowledge/nasdaq-etf"],
        "subtab": "nasdaq-etf",
        "en_indexable": True,
        "published": "2026-07-11",
        "updated": "2026-08-11",
        "title": {
            "zh-CN": "纳指ETF指南：QQQ、QQQM、IQQ、QNDX与衍生产品 - GlobalAssetHistory",
            "zh-TW": "納指ETF指南：QQQ、QQQM、IQQ、QNDX與衍生產品 - GlobalAssetHistory",
            "en": "Nasdaq ETF Guide: QQQ, QQQM, IQQ, QNDX and Variants — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "对比 QQQ、QQQM、IQQ、QNDX 的价格、发行商、费率、规模、优缺点，并介绍 ONEQ、QQEW、QQQJ、TQQQ、QLD、QYLD 等纳指衍生 ETF。",
            "zh-TW": "對比 QQQ、QQQM、IQQ、QNDX 的價格、發行商、費率、規模、優缺點，並介紹 ONEQ、QQEW、QQQJ、TQQQ、QLD、QYLD 等納指衍生 ETF。",
            "en": "Compare QQQ, QQQM, IQQ, and QNDX by price, issuer, fees, size, strengths, and drawbacks, then understand ONEQ, QQEW, QQQJ, TQQQ, QLD, and QYLD.",
        },
        "keywords": {
            "zh-CN": "纳指ETF,QQQ,QQQM,IQQ,QNDX,ONEQ,QQEW,QQQJ,TQQQ,QLD,SQQQ,QYLD,纳斯达克100ETF",
            "zh-TW": "納指ETF,QQQ,QQQM,IQQ,QNDX,ONEQ,QQEW,QQQJ,TQQQ,QLD,SQQQ,QYLD,納斯達克100ETF",
            "en": "Nasdaq ETFs,QQQ,QQQM,IQQ,QNDX,ONEQ,QQEW,QQQJ,TQQQ,QLD,SQQQ,QYLD,Nasdaq-100 ETF",
        },
    },
    "/knowledge/market-data-myths": {
        "legacy_paths": ["/knowledge/event-myth"],
        "subtab": "event-myth",
        "en_indexable": True,
        "published": "2026-06-15",
        "updated": "2026-08-11",
        "title": {
            "zh-CN": "美股数据魔咒统计：世界杯、选举、总统周期和奥运会 - GlobalAssetHistory",
            "zh-TW": "美股資料魔咒統計：世界盃、選舉、總統週期和奧運會 - GlobalAssetHistory",
            "en": "Market Data Myths: World Cup, Elections, Presidential Cycle, Olympics — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "用历史数据检验世界杯、美国中期选举、总统四年周期、奥运会等市场魔咒，区分统计现象与交易信号。",
            "zh-TW": "用歷史資料檢驗世界盃、美國中期選舉、總統四年週期、奧運會等市場魔咒，區分統計現象與交易訊號。",
            "en": "Use historical market data to test popular market myths around the World Cup, US elections, presidential cycles, and the Olympics.",
        },
        "keywords": {
            "zh-CN": "美股数据魔咒,世界杯魔咒,中期选举行情,总统周期,奥运会行情,历史统计,S&P 500",
            "zh-TW": "美股資料魔咒,世界盃魔咒,中期選舉行情,總統週期,奧運會行情,歷史統計,S&P 500",
            "en": "market data myths,World Cup stock market,midterm elections market,presidential cycle,Olympics market,S&P 500 history",
        },
    },
    "/knowledge/vix-vxn-investing-signal": {
        "legacy_paths": [],
        "subtab": "vix-overview",
        "section": "US Fear Index",
        "en_indexable": True,
        "published": "2026-08-02",
        "updated": "2026-12-06",
        "title": {
            "zh-CN": "VIX和VXN高位适合买入SPY与QQQ吗？历史相关性研究 - GlobalAssetHistory",
            "zh-TW": "VIX和VXN高位適合買入SPY與QQQ嗎？歷史相關性研究 - GlobalAssetHistory",
            "en": "Do High VIX and VXN Levels Signal a Time to Buy SPY and QQQ? — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "基于2000年至2026年历史数据，研究VIX与SPY、VXN与QQQ的同期相关性，以及恐慌指数高位后的1个月至1年收益和继续回撤风险。",
            "zh-TW": "基於2000年至2026年曆史資料，研究VIX與SPY、VXN與QQQ的同期相關性，以及恐慌指數高位後的1個月至1年收益和繼續回撤風險。",
            "en": "A 2000–2026 study of VIX versus SPY and VXN versus QQQ, including same-day correlations, forward returns after volatility spikes, and further drawdown risk.",
        },
        "keywords": {
            "zh-CN": "VIX,VXN,SPY,QQQ,恐慌指数,美股择时,纳指择时,高VIX买入,波动率指数,分批加仓",
            "zh-TW": "VIX,VXN,SPY,QQQ,恐慌指數,美股擇時,納指擇時,高VIX買入,波動率指數,分批加倉",
            "en": "VIX,VXN,SPY,QQQ,fear index,market timing,high VIX buying,volatility index,staged investing",
        },
    },
    "/knowledge/financial-terms": {
        "legacy_paths": ["/knowledge/terms"],
        "subtab": "terms",
        "en_indexable": True,
        "published": "2026-06-15",
        "updated": "2026-08-11",
        "title": {
            "zh-CN": "美股、A股ETF和基金专业术语表 - GlobalAssetHistory",
            "zh-TW": "美股、A股ETF和基金專業術語表 - GlobalAssetHistory",
            "en": "US Stock and ETF Glossary — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "整理 LOF、ETF、A类/C类、场内场外、折溢价、溢价率、跟踪误差、指数、费率、持仓、回撤和波动率等术语，方便快速查阅。",
            "zh-TW": "整理 LOF、ETF、A類/C類、場內場外、折溢價、溢價率、跟蹤誤差、指數、費率、持倉、回撤和波動率等術語，方便快速查閱。",
            "en": "A glossary for US stocks, ETFs, indexes, fees, holdings, premiums, drawdowns, volatility, and market data terms.",
        },
        "keywords": {
            "zh-CN": "美股术语,A股ETF术语,LOF,ETF,A类基金,C类基金,场内基金,场外基金,溢价率,跟踪误差,指数基金,管理费,持仓,最大回撤,波动率,金融术语",
            "zh-TW": "美股術語,A股ETF術語,LOF,ETF,A類基金,C類基金,場內基金,場外基金,溢價率,跟蹤誤差,指數基金,管理費,持倉,最大回撤,波動率,金融術語",
            "en": "US stock glossary,ETF glossary,index funds,expense ratio,holdings,premium,drawdown,volatility,financial terms",
        },
    },
    "/knowledge/svol-volatility-premium-etf": {
        "legacy_paths": [],
        "subtab": "svol",
        "en_indexable": True,
        "published": "2026-07-13",
        "updated": "2026-08-11",
        "title": {
            "zh-CN": "Simplify波动率溢价ETF：SVOL净值、走势与表现 - GlobalAssetHistory",
            "zh-TW": "Simplify波動率溢價ETF：SVOL淨值、走勢與表現 - GlobalAssetHistory",
            "en": "SVOL Volatility Premium ETF: NAV, Performance and Risk — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "理解 SVOL 的波动率溢价策略、净值与市价、历史表现、风险，以及为什么传统指数跟踪误差未必适用。",
            "zh-TW": "理解 SVOL 的波動率溢價策略、淨值與市價、歷史表現、風險，以及為什麼傳統指數跟蹤誤差未必適用。",
            "en": "Understand SVOL strategy, NAV versus market price, performance evaluation, volatility risks, and why index tracking error may not apply.",
        },
        "keywords": {
            "zh-CN": "SVOL,Simplify波动率溢价ETF,SVOL净值,SVOL走势,SVOL表现,波动率溢价,跟踪误差",
            "zh-TW": "SVOL,Simplify波動率溢價ETF,SVOL淨值,SVOL走勢,SVOL表現,波動率溢價,跟蹤誤差",
            "en": "SVOL,Simplify Volatility Premium ETF,SVOL NAV,SVOL performance,volatility premium,tracking error",
        },
    },
    "/knowledge/china-sp-500-equivalent": {
        "legacy_paths": [],
        "subtab": "china-sp500",
        "en_indexable": True,
        "published": "2026-07-13",
        "updated": "2026-12-06",
        "title": {
            "zh-CN": "中国版标普500是什么？沪深300、中证A500与上证50对比 - GlobalAssetHistory",
            "zh-TW": "中國版標普500是什麼？滬深300、中證A500與上證50對比 - GlobalAssetHistory",
            "en": "What Is China's Equivalent of the S&P 500? — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "对比沪深300、中证A500和上证50，理解不同语境下哪个指数更接近标普500。",
            "zh-TW": "對比滬深300、中證A500和上證50，理解不同語境下哪個指數更接近標普500。",
            "en": "Compare the CSI 300, CSI A500 and SSE 50 to understand which Chinese index is closest to the S&P 500 for different use cases.",
        },
        "keywords": {
            "zh-CN": "中国版标普500,沪深300,中证A500,上证50,中国宽基指数",
            "zh-TW": "中國版標普500,滬深300,中證A500,上證50,中國寬基指數",
            "en": "Chinese S&P 500 equivalent,China S&P 500,CSI 300,CSI A500,SSE 50,China index",
        },
    },
    "/knowledge/spy-volatility-history": {
        "legacy_paths": [],
        "subtab": "spy-volatility",
        "en_indexable": True,
        "published": "2026-08-20",
        "updated": "2026-12-06",
        "title": {
            "zh-CN": "SPY剧烈波动全史（1993–2026） - GlobalAssetHistory",
            "zh-TW": "SPY劇烈波動全史（1993–2026） - GlobalAssetHistory",
            "en": "SPY Volatility History: Every Major Move, 1993–2026 — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "复盘SPY自1993年发行以来15次至少10%的峰谷回撤与44个单日绝对涨跌至少5%的极端交易日，整理幅度、日期、恢复时间和主要原因。",
            "zh-TW": "復盤SPY自1993年發行以來15次至少10%的峰谷回撤與44個單日絕對漲跌至少5%的極端交易日，整理幅度、日期、恢復時間和主要原因。",
            "en": "A complete review of SPY's 15 peak-to-trough drawdowns of at least 10% and 44 daily moves of at least 5% from 1993 through 2026, with causes and recovery dates.",
        },
        "keywords": {
            "zh-CN": "SPY历史,标普500暴跌,标普500暴涨,SPY最大回撤,金融危机,新冠股灾,关税冲击,极端交易日",
            "zh-TW": "SPY歷史,標普500暴跌,標普500暴漲,SPY最大回撤,金融危機,新冠股災,關稅衝擊,極端交易日",
            "en": "SPY history,S&P 500 crashes,SPY drawdowns,stock market rallies,financial crisis,COVID crash,tariff shock,extreme trading days",
        },
    },
    "/us-etf/dram": {
        "legacy_paths": [],
        "subtab": "dram",
        "en_indexable": True,
        "published": "2026-07-13",
        "updated": "2026-08-11",
        "title": {
            "zh-CN": "DRAM持仓与官方CSV下载指南 - GlobalAssetHistory",
            "zh-TW": "DRAM持倉與官方CSV下載指南 - GlobalAssetHistory",
            "en": "DRAM Holdings & Official CSV Guide — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "查看 Roundhill Memory ETF 的主要持仓、暴露类型、数据口径和官方 DRAM 持仓下载入口。",
            "zh-TW": "檢視 Roundhill Memory ETF 的主要持倉、暴露型別、資料口徑和官方 DRAM 持倉下載入口。",
            "en": "Review Roundhill Memory ETF holdings, exposure types, data caveats, and the official DRAM holdings download source.",
        },
        "keywords": {
            "zh-CN": "DRAM持仓,Roundhill Memory ETF,DRAM CSV,内存ETF",
            "zh-TW": "DRAM持倉,Roundhill Memory ETF,DRAM CSV,記憶體ETF",
            "en": "DRAM holdings,Roundhill Memory ETF,DRAM CSV,memory ETF",
        },
    },
    "/us-etf/qqqm": {
        "legacy_paths": [],
        "subtab": "qqqm",
        "en_indexable": True,
        "published": "2026-07-13",
        "updated": "2026-12-06",
        "title": {
            "zh-CN": "QQQM持仓与行业配置 - GlobalAssetHistory",
            "zh-TW": "QQQM持倉與行業配置 - GlobalAssetHistory",
            "en": "QQQM Holdings & Sector Allocation — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "查看 QQQM 前十大持仓、行业配置、集中度、费率与有日期的数据来源。",
            "zh-TW": "檢視 QQQM 前十大持倉、行業配置、集中度、費率與有日期的資料來源。",
            "en": "Explore QQQM top holdings, sector allocation, concentration, fees, and dated official sources.",
        },
        "keywords": {
            "zh-CN": "QQQM持仓,QQQM行业配置,纳斯达克100ETF",
            "zh-TW": "QQQM持倉,QQQM行業配置,納斯達克100ETF",
            "en": "QQQM holdings,QQQM sector allocation,Nasdaq 100 ETF",
        },
    },
    "/us-etf/tqqq/historical-prices": {
        "legacy_paths": [],
        "subtab": "tqqq-csv",
        "en_indexable": True,
        "published": "2026-07-13",
        "updated": "2026-08-11",
        "title": {
            "zh-CN": "TQQQ历史价格CSV下载 - GlobalAssetHistory",
            "zh-TW": "TQQQ歷史價格CSV下載 - GlobalAssetHistory",
            "en": "TQQQ Historical Prices CSV Download — GlobalAssetHistory",
        },
        "description": {
            "zh-CN": "下载 TQQQ 历史日线复权价格 CSV，支持日期筛选，并查看杠杆 ETF 数据口径。",
            "zh-TW": "下載 TQQQ 歷史日線復權價格 CSV，支援日期篩選，並檢視槓桿 ETF 資料口徑。",
            "en": "Download TQQQ historical daily adjusted prices as CSV with date filtering and leveraged ETF methodology notes.",
        },
        "keywords": {
            "zh-CN": "TQQQ历史价格,TQQQ CSV,TQQQ下载",
            "zh-TW": "TQQQ歷史價格,TQQQ CSV,TQQQ下載",
            "en": "TQQQ historical prices,TQQQ CSV,TQQQ download",
        },
    },
}
KNOWLEDGE_LEGACY_PATHS = {
    legacy: path
    for path, meta in KNOWLEDGE_ARTICLES.items()
    for legacy in meta.get("legacy_paths", [])
}
INDEXABLE_TOOL_PATHS = {
    "/yearly",
    "/detail",
    "/stock-compare",
    "/backtest",
    "/portfolio-eval",
    "/tools/qqq-return-calculator",
    "/crash",
    "/vix",
    "/exchange-loss",
    "/qdii-funds",
    "/download",
}
ASSET_PATHS = {
    "/assets",
    *(f"/assets/{item['slug']}" for item in CORE_SEO_ASSETS),
}
INDEXABLE_PATHS = {
    "/", "/etf-market",
    *INDEXABLE_TOOL_PATHS,
    *KNOWLEDGE_ARTICLES.keys(),
    *ASSET_PATHS,
}

# Real last-modified dates per page group. Update these ONLY when the page's
# HTML/content actually changes — Google discounts <lastmod> if it always shows
# "today". Knowledge articles use the per-article "updated" field instead.
INDEX_LASTMOD = "2026-12-24"
TOOLS_LASTMOD = "2026-12-28"
ETF_MARKET_LASTMOD = "2026-12-12"
ASSETS_LASTMOD = "2026-12-06"

TOOL_SEO_KEYS = {
    "/": "index",
    "/heatmap": "heatmap",
    "/yearly": "yearly",
    "/detail": "detail",
    "/stock-compare": "stockCompare",
    "/download": "download",
    "/backtest": "backtest",
    "/portfolio-eval": "portfolioEval",
    "/tools/qqq-return-calculator": "qqqCalculator",
    "/crash": "crash",
    "/etf": "etf",
    "/etf/nasdaq100": "etf",
    "/etf/sp500": "etf",
    "/etf/global_others": "etf",
    "/qdii-funds": "qdii",
    "/vix": "vix",
    "/exchange-loss": "exchangeLoss",
    "/wishes": "wishes",
    "/settings": "index",
}

TAB_BY_PATH = {
    "/": "heatmap",
    "/heatmap": "heatmap",
    "/yearly": "yearly",
    "/detail": "detail",
    "/stock-compare": "stock-compare",
    "/download": "download",
    "/backtest": "backtest",
    "/portfolio-eval": "portfolio-eval",
    "/tools/qqq-return-calculator": "backtest",
    "/crash": "crash",
    "/etf": "etf",
    "/etf/nasdaq100": "etf",
    "/etf/sp500": "etf",
    "/etf/global_others": "etf",
    "/qdii-funds": "qdii-funds",
    "/vix": "vix",
    "/exchange-loss": "exchange-loss",
    "/wishes": "wishes",
    "/settings": "yearly",
}

TAB_I18N_KEYS = {
    "heatmap": "heatmap",
    "yearly": "yearlyReturns",
    "detail": "returnDetail",
    "stock-compare": "stockCompare",
    "download": "dataDownload",
    "backtest": "backtest",
    "portfolio-eval": "portfolioEval",
    "crash": "crashStats",
    "etf": "etfTracking",
    "qdii-funds": "qdiiFunds",
    "vix": "vixIndex",
    "exchange-loss": "exchangeLoss",
    "knowledge": "knowledge",
    "wishes": "wishes",
}

KNOWLEDGE_SUBTAB_I18N_KEYS = {
    "how-to-buy": "knowledge.howToBuy",
    "value-investing": "knowledge.valueInvesting",
    "etf-intro": "knowledge.etfIntro",
    "nasdaq-etf": "knowledge.nasdaqEtf",
    "event-myth": "knowledge.eventMyth",
    "terms": "knowledge.terms",
    "dram": "knowledge.dramTab",
    "qqqm": "knowledge.qqqmTab",
    "tqqq-csv": "knowledge.tqqqCsvTab",
    "svol": "knowledge.svolTab",
    "china-sp500": "knowledge.chinaSp500Tab",
    "spy-volatility": "knowledge.spyVolatilityTab",
}

COMMON_PAGE_SCRIPTS = {
    "i18n.js", "feature-updates.js", "knowledge-notices.js", "api.js", "history.js", "research.js", "share-state.js",
    "visitor-stats.js", "site-settings.js", "vix-badge.js", "page-init.js", "page-router.js", "tool-nav.js",
}

TAB_PAGE_SCRIPTS = {
    "heatmap": {"heatmap.js", "header-trend.js"},
    "yearly": {"price-change.js", "charts.js", "drilldown.js"},
    "detail": {"price-detail.js", "holding.js"},
    "stock-compare": {"stock-compare.js"},
    "download": {"data-download.js"},
    "backtest": {"price-change.js", "charts.js", "backtest.js"},
    "portfolio-eval": {"price-change.js", "charts.js", "portfolio-eval.js"},
    "crash": {"crash-stats.js"},
    "etf": {"etf-market.js"},
    "qdii-funds": {"qdii-funds.js"},
    "vix": {"vix-chart.js"},
    "exchange-loss": {"exchange-loss.js", "fx-calculator.js"},
    "knowledge": set(),
    "wishes": {"wishes.js"},
}


def site_url() -> str:
    return os.getenv("SITE_URL", get_site_base_url()).rstrip("/")


def _accept_lang() -> str:
    """Map the Accept-Language header to a supported language, defaulting to zh-CN."""
    header = request.headers.get("Accept-Language", "")
    for part in header.split(","):
        tag = part.split(";")[0].strip().lower()
        if not tag:
            continue
        if tag in ("zh-tw", "zh-hk", "zh-mo", "zh-hant") or tag.startswith("zh-hant"):
            return "zh-TW"
        if tag == "zh" or tag.startswith("zh"):
            return "zh-CN"
        if tag.startswith("en"):
            return "en"
    return "zh-CN"


def request_lang() -> str:
    m = re.match(r"^/(en|zh-TW|zh)(?:/|$)", request.path)
    if m:
        if m.group(1) == "en":
            return "en"
        if m.group(1) == "zh-TW":
            return "zh-TW"
        return "zh-CN"
    return _accept_lang()


def _load_locale(lang: str) -> dict:
    locale_file = {"en": "en.json", "zh-TW": "zh-TW.json"}.get(lang, "zh-CN.json")
    try:
        return json.loads((FRONTEND_DIR / "locales" / locale_file).read_text(encoding="utf-8"))
    except Exception:
        return {}


def _locale_value(locale: dict, key: str, fallback: str = "") -> str:
    val = locale
    for part in key.split("."):
        if not isinstance(val, dict):
            return fallback
        val = val.get(part)
    return val if isinstance(val, str) else fallback


def _json_script_value(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def _replace_meta_content(html: str, selector: str, value: str) -> str:
    pattern = rf'(<meta\s+{selector}\s+content=")[^"]*(")'
    return re.sub(pattern, rf'\g<1>{value}\2', html, count=1)


def _base_request_path() -> str:
    path = request.path.rstrip("/") or "/"
    m = re.match(r"^/(en|zh-TW|zh)(/.*)?$", path)
    return (m.group(2) or "/") if m else path


def _canonical_content_path(base_path: str, filename: str) -> str:
    if filename == "etf-market.html":
        return "/etf-market"
    if base_path == "/heatmap":
        return "/"
    if base_path == "/knowledge":
        return "/knowledge/how-to-buy-us-stocks"
    if base_path in KNOWLEDGE_LEGACY_PATHS:
        return KNOWLEDGE_LEGACY_PATHS[base_path]
    if base_path in KNOWLEDGE_ARTICLES:
        return base_path
    if base_path in TOOL_SEO_KEYS:
        return base_path
    return "/"


def _og_image_for_path(base_url: str, page_path: str) -> tuple[str, int, int]:
    if page_path in {
        "/backtest",
    "/portfolio-eval",
        "/tools/qqq-return-calculator",
        "/crash",
        "/vix",
        "/exchange-loss",
        "/knowledge/vix-vxn-investing-signal",
        "/knowledge/spy-volatility-history",
    }:
        return f"{base_url}/doc/screenshot/monthly-trend.png", 2784, 1302
    if (
        page_path in {"/detail", "/stock-compare", "/etf-market", "/qdii-funds", "/assets"}
        or page_path.startswith("/assets/")
    ):
        return f"{base_url}/doc/screenshot/monthly-breakdown.png", 2784, 1166
    return f"{base_url}/doc/screenshot/yearly-chart.png", 2784, 1304


def _apply_html_cache_headers(response: Response, asset_version: str) -> Response:
    """Ensure browser revalidation while caching language-prefixed routes at CDN."""
    response.headers["Cache-Control"] = "no-cache, max-age=0, must-revalidate"
    if _has_explicit_lang_prefix(request.path):
        response.headers["CDN-Cache-Control"] = "public, s-maxage=3600, stale-while-revalidate=86400"
        response.headers["Vercel-CDN-Cache-Control"] = "public, s-maxage=3600, stale-while-revalidate=86400"
    else:
        response.headers["CDN-Cache-Control"] = "no-cache"
        response.headers["Vercel-CDN-Cache-Control"] = "no-cache"
        response.headers["Vary"] = "Accept-Language"
    response.headers["X-Frontend-Version"] = asset_version
    return response


def _page_heading(title: str) -> str:
    return re.sub(r"\s+(?:-|—)\s+GlobalAssetHistory$", "", title).strip()


def _page_tab(base_path: str, page_path: str) -> str:
    if page_path in KNOWLEDGE_ARTICLES:
        if page_path == "/knowledge/vix-vxn-investing-signal":
            return "vix"
        return "knowledge"
    return TAB_BY_PATH.get(base_path, TAB_BY_PATH.get(page_path, "heatmap"))


def _knowledge_panel(page_path: str, lang: str) -> tuple[str | None, str | None]:
    if page_path not in KNOWLEDGE_ARTICLES:
        return None, None
    subtab = KNOWLEDGE_ARTICLES[page_path]["subtab"]
    panel_subtab = "vix-vxn-study" if page_path == "/knowledge/vix-vxn-investing-signal" else subtab
    suffix = "-en" if lang == "en" else ""
    return f"kb-{panel_subtab}{suffix}", panel_subtab


def _localized(mapping: dict, lang: str) -> str:
    return mapping.get(lang) or mapping.get("zh-CN") or next(iter(mapping.values()), "")


def _lang_prefix(lang: str) -> str:
    return {"en": "/en", "zh-TW": "/zh-TW"}.get(lang, "/zh")


def _has_explicit_lang_prefix(path: str) -> bool:
    return bool(re.match(r"^/(en|zh-TW|zh)(?:/|$)", path))


def _page_json_ld(
    *, page_path: str, page_url: str, title: str, description: str,
    image_url: str, html_lang: str, lang: str, prefix: str | None = None,
) -> dict:
    base_url = site_url()
    resolved_prefix = prefix or _lang_prefix(lang)
    organization_id = f"{base_url}/#organization"
    website_id = f"{base_url}/#website"
    graph = [
        {
            "@type": "Organization",
            "@id": organization_id,
            "name": "GlobalAssetHistory",
            "url": base_url,
            "logo": {
                "@type": "ImageObject",
                "url": f"{base_url}/doc/screenshot/yearly-chart.png",
            },
            "description": (
                "Bilingual historical return, maximum drawdown, ETF, market heatmap, and investment backtesting platform."
                if lang == "en"
                else "跨資產歷史收益、最大回撤、ETF 追蹤、市場熱力圖與定投回測研究平臺。"
                if lang == "zh-TW"
                else "跨资产历史收益、最大回撤、ETF 追踪、市场热力图与定投回测研究平台。"
            ),
            "sameAs": ["https://github.com/scsfwgy/global_asset_history"],
        },
        {
            "@type": "WebSite",
            "@id": website_id,
            "name": "GlobalAssetHistory",
            "url": base_url,
            "publisher": {"@id": organization_id},
            "inLanguage": ["zh-CN", "zh-TW", "en"],
        },
    ]
    if page_path in KNOWLEDGE_ARTICLES:
        article = KNOWLEDGE_ARTICLES[page_path]
        graph.append({
            "@type": "Article",
            "@id": f"{page_url}#article",
            "headline": _page_heading(title),
            "description": description,
            "url": page_url,
            "image": image_url,
            "author": {"@id": organization_id},
            "publisher": {"@id": organization_id},
            "isPartOf": {"@id": website_id},
            "mainEntityOfPage": page_url,
            "inLanguage": html_lang,
            "datePublished": article.get("published", TOOLS_LASTMOD),
            "dateModified": article.get("updated", TOOLS_LASTMOD),
            "articleSection": article.get("section", "Knowledge Base"),
            "keywords": _localized(article["keywords"], lang),
        })
    else:
        graph.append({
            "@type": "WebApplication",
            "@id": f"{page_url}#application",
            "name": _page_heading(title),
            "alternateName": [
                "GlobalAssetHistory",
                "Historical Asset Returns Tool",
                "DCA Backtest Tool",
            ],
            "url": page_url,
            "description": description,
            "applicationCategory": "FinanceApplication",
            "operatingSystem": "Web",
            "isPartOf": {"@id": website_id},
            "inLanguage": html_lang,
            "featureList": [
                "Global market heatmap",
                "Historical annual returns and maximum drawdowns",
                "Single-asset return detail and fundamentals history",
                "Lump-sum, DCA, and VCA investment backtesting",
                "A-share listed US ETF fee and premium tracking",
                "VIX/VXN fear index and crash recovery analysis",
            ],
            "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD" if lang == "en" else "CNY"},
        })
    crumbs = [
        {"@type": "ListItem", "position": 1, "name": "GlobalAssetHistory", "item": f"{base_url}{resolved_prefix}/"},
    ]
    if page_path != "/":
        crumbs.append({"@type": "ListItem", "position": 2, "name": _page_heading(title), "item": page_url})
    graph.append({"@type": "BreadcrumbList", "itemListElement": crumbs})

    if page_path == "/us-etf/qqqm":
        graph.append({
            "@type": "Dataset",
            "name": "QQQM Top 10 Holdings Snapshot",
            "description": description,
            "dateModified": "2026-07-10",
            "creator": {"@id": organization_id},
            "distribution": {
                "@type": "DataDownload",
                "encodingFormat": "text/csv",
                "contentUrl": f"{base_url}/datasets/qqqm-holdings.csv",
            },
        })
    elif page_path == "/us-etf/tqqq/historical-prices":
        graph.append({
            "@type": "Dataset",
            "name": "TQQQ Adjusted Historical Daily Prices",
            "description": description,
            "creator": {"@id": organization_id},
            "distribution": {
                "@type": "DataDownload",
                "encodingFormat": "text/csv",
                "contentUrl": f"{base_url}/datasets/tqqq-historical-prices.csv",
            },
        })
    elif page_path == "/knowledge/spy-volatility-history":
        graph.append({
            "@type": "Dataset",
            "name": "SPY Major Drawdowns (1993-2026)",
            "description": description,
            "dateModified": "2026-12-06",
            "creator": {"@id": organization_id},
            "distribution": {
                "@type": "DataDownload",
                "encodingFormat": "text/csv",
                "contentUrl": f"{base_url}/datasets/spy-major-drawdowns.csv",
            },
        })
    elif page_path == "/knowledge/vix-vxn-investing-signal":
        graph.append({
            "@type": "Dataset",
            "name": "VIX & VXN Threshold Forward Return Study (2000-2026)",
            "description": description,
            "dateModified": "2026-12-06",
            "creator": {"@id": organization_id},
            "distribution": {
                "@type": "DataDownload",
                "encodingFormat": "text/csv",
                "contentUrl": f"{base_url}/datasets/vix-vxn-threshold-stats.csv",
            },
        })
    elif page_path == "/etf-market":
        graph.append({
            "@type": "Dataset",
            "name": "China-Listed US Equity ETF Fee Schedule",
            "description": description,
            "dateModified": ETF_MARKET_LASTMOD,
            "creator": {"@id": organization_id},
            "distribution": {
                "@type": "DataDownload",
                "encodingFormat": "text/csv",
                "contentUrl": f"{base_url}/datasets/cn-us-etf-fees.csv",
            },
        })
    elif page_path == "/qdii-funds":
        graph.append({
            "@type": "Dataset",
            "name": "China OTC QDII Funds Snapshot",
            "description": description,
            "dateModified": TOOLS_LASTMOD,
            "creator": {"@id": organization_id},
            "distribution": {
                "@type": "DataDownload",
                "encodingFormat": "text/csv",
                "contentUrl": f"{base_url}/datasets/qdii-funds.csv",
            },
        })

    if page_path in ARTICLE_FAQS:
        faq_items = _localized(ARTICLE_FAQS[page_path], lang)
        if faq_items:
            graph.append({
                "@type": "FAQPage",
                "mainEntity": [
                    {
                        "@type": "Question",
                        "name": q,
                        "acceptedAnswer": {"@type": "Answer", "text": a},
                    }
                    for q, a in faq_items
                ],
            })

    if page_path == "/knowledge/financial-terms":
        graph.append({
            "@type": "DefinedTermSet",
            "name": _page_heading(title),
            "url": page_url,
            "hasDefinedTerm": [
                {
                    "@type": "DefinedTerm",
                    "name": term,
                    "alternateName": alt,
                    "description": desc_text,
                }
                for term, alt, desc_text in FINANCIAL_GLOSSARY_TERMS
            ],
        })
    return {"@context": "https://schema.org", "@graph": graph}


def _replace_json_ld(html: str, data: dict) -> str:
    script = (
        '<script type="application/ld+json">\n'
        + json.dumps(data, ensure_ascii=False, indent=2)
        + "\n    </script>"
    )
    return re.sub(
        r'<script type="application/ld\+json">.*?</script>',
        lambda _: script,
        html,
        count=1,
        flags=re.S,
    )


def _is_indexable_content_path(page_path: str, lang: str) -> bool:
    if page_path not in INDEXABLE_PATHS:
        return False
    if page_path in KNOWLEDGE_ARTICLES and lang == "en":
        return bool(KNOWLEDGE_ARTICLES[page_path].get("en_indexable"))
    return True


_SHARE_SYMBOL_RE = re.compile(r"^[A-Z0-9.^=_&-]{1,30}$")
_SHARE_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _clean_share_symbol(raw: str) -> str:
    s = str(raw or "").strip().upper()
    if ":" in s:
        s = s.split(":", 1)[1].strip()
    return s if _SHARE_SYMBOL_RE.match(s) else ""


def _clean_share_symbol_list(raw: str, limit: int = 4) -> list[str]:
    out = []
    for part in str(raw or "").split(","):
        sym = _clean_share_symbol(part)
        if sym and sym not in out:
            out.append(sym)
            if len(out) >= limit:
                break
    return out


def _clean_share_date(raw: str) -> str:
    s = str(raw or "").strip()
    return s if _SHARE_DATE_RE.match(s) else ""


def _apply_share_seo_overrides(page_path: str, lang: str, title: str, desc: str, args) -> tuple[str, str]:
    """Generate descriptive title/OG preview text when a tool URL carries share parameters."""
    if not args:
        return title, desc
    is_en = lang == "en"
    is_tw = lang == "zh-TW"
    brand = "GlobalAssetHistory"

    def pick(zh_cn: str, zh_tw: str, en: str) -> str:
        return en if is_en else (zh_tw if is_tw else zh_cn)

    if page_path == "/backtest":
        if args.get("tab") == "compare":
            syms = _clean_share_symbol_list(args.get("symbols", ""), 4)
            if syms:
                joined = " vs ".join(syms)
                start = _clean_share_date(args.get("start", ""))
                return (
                    pick(f"{joined} 回测对比 - {brand}", f"{joined} 回測對比 - {brand}", f"{joined} Backtest Comparison - {brand}"),
                    pick(
                        f"查看 {joined} 历史一次性投入收益与走势对比{f'（自 {start} 起）' if start else ''}。",
                        f"查看 {joined} 歷史一次性投入收益與走勢對比{f'（自 {start} 起）' if start else ''}。",
                        f"Compare historical lump-sum returns and trajectories for {joined}{f' since {start}' if start else ''}.",
                    ),
                )
        if args.get("mode") == "portfolio" or args.get("portfolio"):
            legs = []
            for part in str(args.get("portfolio", "")).split(","):
                segs = part.strip().split(":")
                if len(segs) == 3:
                    sym = _clean_share_symbol(segs[1])
                    try:
                        w = float(segs[2])
                    except ValueError:
                        continue
                    if sym and w > 0:
                        legs.append(f"{sym} {int(w) if w.is_integer() else round(w, 1)}%")
                        if len(legs) >= 4:
                            break
            if legs:
                label = " + ".join(legs)
                start = _clean_share_date(args.get("start", ""))
                return (
                    pick(f"{label} 组合回测 - {brand}", f"{label} 組合回測 - {brand}", f"{label} Portfolio Backtest - {brand}"),
                    pick(
                        f"查看 {label} 投资组合历史回测表现{f'（自 {start} 起）' if start else ''}，点击打开完整参数。",
                        f"查看 {label} 投資組合歷史回測表現{f'（自 {start} 起）' if start else ''}，點擊打開完整參數。",
                        f"Interactive portfolio backtest for {label}{f' since {start}' if start else ''}. Open to view full results.",
                    ),
                )
        sym = _clean_share_symbol(args.get("symbol", ""))
        if sym:
            start = _clean_share_date(args.get("start", ""))
            strategy = str(args.get("strategy", "")).upper()
            strat_tag = f" {strategy}" if strategy in ("DCA", "VCA") else ""
            return (
                pick(f"{sym}{strat_tag} 投资回测 - {brand}", f"{sym}{strat_tag} 投資回測 - {brand}", f"{sym}{strat_tag} Backtest - {brand}"),
                pick(
                    f"查看 {sym} 历史{strat_tag or ''}回测收益、年化回报与最大回撤{f'（自 {start} 起）' if start else ''}。",
                    f"查看 {sym} 歷史{strat_tag or ''}回測收益、年化回報與最大回撤{f'（自 {start} 起）' if start else ''}。",
                    f"Historical{strat_tag} backtest returns, IRR, and drawdown for {sym}{f' since {start}' if start else ''}.",
                ),
            )

    elif page_path == "/yearly":
        syms = _clean_share_symbol_list(args.get("symbols", "") or args.get("symbol", ""), 4)
        if syms:
            joined = " / ".join(syms)
            return (
                pick(f"{joined} 历年涨跌幅对比 - {brand}", f"{joined} 歷年漲跌幅對比 - {brand}", f"{joined} Yearly Returns - {brand}"),
                pick(
                    f"查看 {joined} 各年度涨跌幅、最大回撤与历史趋势对比。",
                    f"查看 {joined} 各年度漲跌幅、最大回撤與歷史趨勢對比。",
                    f"Compare annual returns, max drawdowns, and historical trends for {joined}.",
                ),
            )

    elif page_path == "/detail":
        sym = _clean_share_symbol(args.get("symbol", ""))
        if sym:
            return (
                pick(f"{sym} 历史收益与基本面详情 - {brand}", f"{sym} 歷史收益與基本面詳情 - {brand}", f"{sym} Historical Returns & Fundamentals - {brand}"),
                pick(
                    f"查看 {sym} 历史收益概览、持有期分析、最大回撤与基本面估值数据。",
                    f"查看 {sym} 歷史收益概覽、持有期分析、最大回撤與基本面估值資料。",
                    f"Historical performance, holding-period analysis, drawdowns, and fundamentals for {sym}.",
                ),
            )

    elif page_path == "/stock-compare":
        syms = _clean_share_symbol_list(args.get("symbols", ""), 4)
        if len(syms) >= 2:
            joined = " vs ".join(syms)
            return (
                pick(f"{joined} 美股收益对比 - {brand}", f"{joined} 美股收益對比 - {brand}", f"{joined} US Stock Comparison - {brand}"),
                pick(
                    f"对比 {joined} 的历史总回报、税后分红、最大回撤与同期回测表现。",
                    f"對比 {joined} 的歷史總回報、稅後分紅、最大回撤與同期回測表現。",
                    f"Compare total returns, dividends, max drawdowns, and backtest curves for {joined}.",
                ),
            )

    elif page_path == "/crash":
        sym = _clean_share_symbol(args.get("symbol", ""))
        if sym:
            th = str(args.get("threshold", "")).strip()
            th_ok = th if re.match(r"^\d+(\.\d{1,2})?$", th) else ""
            return (
                pick(
                    f"{sym} 历史暴跌统计{f'（≥{th_ok}%）' if th_ok else ''} - {brand}",
                    f"{sym} 歷史暴跌統計{f'（≥{th_ok}%）' if th_ok else ''} - {brand}",
                    f"{sym} Crash Statistics{f' (≥{th_ok}%)' if th_ok else ''} - {brand}",
                ),
                pick(
                    f"统计 {sym} 历史暴跌次数、最大跌幅与修复天数分布。",
                    f"統計 {sym} 歷史暴跌次數、最大跌幅與修復天數分佈。",
                    f"Historical crash events, peak-to-trough drops, and recovery days for {sym}.",
                ),
            )

    elif page_path == "/vix":
        if args.get("view") == "threshold":
            idx = "VXN" if str(args.get("index", "")).upper() == "VXN" else "VIX"
            th = str(args.get("threshold", "")).strip()
            th_ok = th if re.match(r"^\d+(\.\d{1,2})?$", th) else ""
            if th_ok:
                return (
                    pick(f"{idx} ≥ {th_ok} 历史远期收益统计 - {brand}", f"{idx} ≥ {th_ok} 歷史遠期收益統計 - {brand}", f"{idx} ≥ {th_ok} Forward Returns - {brand}"),
                    pick(
                        f"统计 {idx} 达到 {th_ok} 后未来 1 天、1 月与 1 年的历史收益与胜率。",
                        f"統計 {idx} 達到 {th_ok} 後未來 1 天、1 月與 1 年的歷史收益與勝率。",
                        f"Historical 1-day, 1-month, and 1-year forward returns after {idx} reaches {th_ok}.",
                    ),
                )

    elif page_path == "/exchange-loss":
        held = _clean_share_symbol(args.get("held", ""))
        target = _clean_share_symbol(args.get("target", ""))
        if held and target and len(held) == 3 and len(target) == 3:
            return (
                pick(f"{held} → {target} 汇率损益分析 - {brand}", f"{held} → {target} 匯率損益分析 - {brand}", f"{held} to {target} FX Loss Analysis - {brand}"),
                pick(
                    f"查看 {held} 兑换 {target} 的历史汇率走势与持有期间汇兑损益测算。",
                    f"查看 {held} 兌換 {target} 的歷史匯率走勢與持有期間匯兌損益試算。",
                    f"Historical exchange rate trend and currency gain/loss analysis for {held} to {target}.",
                ),
            )

    elif page_path == "/download":
        sym = _clean_share_symbol(args.get("symbol", ""))
        if sym:
            return (
                pick(f"{sym} 历史行情数据预览与下载 - {brand}", f"{sym} 歷史行情資料預覽與下載 - {brand}", f"{sym} Historical Data Download - {brand}"),
                pick(
                    f"预览并下载 {sym} 多周期原始及复权 OHLCV 历史行情数据。",
                    f"預覽並下載 {sym} 多週期原始及復權 OHLCV 歷史行情資料。",
                    f"Preview and download multi-timeframe raw or adjusted OHLCV data for {sym}.",
                ),
            )

    elif page_path in ("/", "/heatmap"):
        market_map = {
            "stock": ("美股", "美股", "US Stocks"),
            "cn_stock": ("A 股", "A 股", "A-Shares"),
            "hk_stock": ("港股", "港股", "HK Stocks"),
            "global_stock": ("全球热门股", "全球熱門股", "Global Stocks"),
            "crypto": ("数字货币", "數位貨幣", "Crypto"),
        }
        market = market_map.get(str(args.get("market", "")).strip())
        if market:
            m_label = pick(*market)
            return (
                pick(f"{m_label} 市场行情热力图 - {brand}", f"{m_label} 市場行情熱力圖 - {brand}", f"{m_label} Market Heatmap - {brand}"),
                pick(
                    f"查看 {m_label} 实时涨跌幅、成交额分布与多周期表现热力图。",
                    f"查看 {m_label} 即時漲跌幅、成交額分佈與多週期表現熱力圖。",
                    f"Live returns, turnover distribution, and multi-period market heatmap for {m_label}.",
                ),
            )

    return title, desc


def serve_frontend_html(filename: str):
    lang = request_lang()
    locale = _load_locale(lang)
    base_url = site_url()
    html_lang = {"en": "en", "zh-TW": "zh-TW"}.get(lang, "zh-CN")
    og_locale = {"en": "en_US", "zh-TW": "zh_TW"}.get(lang, "zh_CN")
    prefix = {"en": "/en", "zh-TW": "/zh-TW"}.get(lang, "/zh")
    base_request_path = _base_request_path()
    page_path = _canonical_content_path(base_request_path, filename)
    page_url = f"{base_url}{prefix}{page_path}"

    asset_version = _frontend_asset_version()
    html = (FRONTEND_DIR / filename).read_text(encoding="utf-8")
    html = _version_frontend_assets(html, asset_version)
    html = html.replace("__SITE_BASE_URL__", base_url)
    html = re.sub(r'<html lang="[^"]*"', f'<html lang="{html_lang}"', html, count=1)
    html = html.replace('window.__GAH_SITE_BASE_URL__ = "' + base_url + '";',
                        'window.__GAH_SITE_BASE_URL__ = "' + base_url + '";\n'
                        f'      window.__GAH_INITIAL_LANG__ = "{lang}";\n'
                        f'      window.__GAH_ASSET_VERSION__ = "{asset_version}";')

    image_url, image_w, image_h = _og_image_for_path(base_url, page_path)
    if filename == "etf-market.html":
        title = _locale_value(locale, "seo.etfMarketTitle", _locale_value(locale, "seo.etfTitle", "GlobalAssetHistory"))
        desc = _locale_value(locale, "seo.etfMarketDescription", _locale_value(locale, "seo.etfDescription", ""))
        keywords = _locale_value(locale, "seo.etfMarketKeywords", "")
        og_type = "website"
    elif page_path in KNOWLEDGE_ARTICLES:
        article = KNOWLEDGE_ARTICLES[page_path]
        title = _localized(article["title"], lang)
        desc = _localized(article["description"], lang)
        keywords = _localized(article["keywords"], lang)
        og_type = "article"
    elif page_path in TOOL_SEO_KEYS:
        seo_key = TOOL_SEO_KEYS[page_path]
        title = _locale_value(locale, f"seo.{seo_key}Title", "GlobalAssetHistory")
        desc = _locale_value(locale, f"seo.{seo_key}Description", "")
        keywords = _locale_value(locale, "seo.indexKeywords", "")
        og_type = "website"
    else:
        title = _locale_value(locale, "seo.indexTitle", "GlobalAssetHistory")
        desc = _locale_value(locale, "seo.indexDescription", "")
        keywords = _locale_value(locale, "seo.indexKeywords", "")
        og_type = "website"

    if filename == "price-change.html" and request.args:
        title, desc = _apply_share_seo_overrides(page_path, lang, title, desc, request.args)

    html = re.sub(r"<title>.*?</title>", f"<title>{title}</title>", html, count=1, flags=re.S)
    html = _replace_meta_content(html, r'name="description"', desc)
    if keywords:
        html = _replace_meta_content(html, r'name="keywords"', keywords)
    is_non_canonical_alias = (
        base_request_path in KNOWLEDGE_LEGACY_PATHS
        or base_request_path in {"/heatmap", "/knowledge"}
    )
    robots_content = (
        "index,follow"
        if _is_indexable_content_path(page_path, lang) and not is_non_canonical_alias
        else "noindex,follow"
    )
    html = _replace_meta_content(html, r'name="robots"', robots_content)
    html = _replace_meta_content(html, r'property="og:type"', og_type)
    html = _replace_meta_content(html, r'property="og:title"', title)
    html = _replace_meta_content(html, r'property="og:description"', desc)
    html = _replace_meta_content(html, r'property="og:url"', page_url)
    html = _replace_meta_content(html, r'property="og:image"', image_url)
    html = _replace_meta_content(html, r'property="og:image:width"', str(image_w))
    html = _replace_meta_content(html, r'property="og:image:height"', str(image_h))
    html = _replace_meta_content(html, r'property="og:image:alt"', _page_heading(title))
    html = _replace_meta_content(html, r'property="og:locale"', og_locale)
    html = _replace_meta_content(html, r'name="twitter:title"', title)
    html = _replace_meta_content(html, r'name="twitter:description"', desc)
    html = _replace_meta_content(html, r'name="twitter:image"', image_url)
    html = _replace_meta_content(html, r'name="twitter:image:alt"', _page_heading(title))
    html = re.sub(r'(<link rel="canonical" href=")[^"]*(")', rf'\g<1>{page_url}\2', html, count=1)
    html = re.sub(r'(<link rel="alternate" hreflang="zh-CN" href=")[^"]*(")', rf'\g<1>{base_url}/zh{page_path}\2', html, count=1)
    html = re.sub(r'(<link rel="alternate" hreflang="zh-TW" href=")[^"]*(")', rf'\g<1>{base_url}/zh-TW{page_path}\2', html, count=1)
    html = re.sub(r'(<link rel="alternate" hreflang="en" href=")[^"]*(")', rf'\g<1>{base_url}/en{page_path}\2', html, count=1)
    html = re.sub(r'(<link rel="alternate" hreflang="x-default" href=")[^"]*(")', rf'\g<1>{base_url}/zh{page_path}\2', html, count=1)
    html = html.replace("__LANG_PREFIX__", prefix)

    locale_for_ssr = locale if lang != "zh-CN" else None

    if filename == "etf-market.html":
        html = _replace_json_ld(html, _page_json_ld(
            page_path=page_path,
            page_url=page_url,
            title=title,
            description=desc,
            image_url=image_url,
            html_lang=html_lang,
            lang=lang,
            prefix=prefix,
        ))
        ssr_etf_rows = build_etf_market_ssr_rows(lang)
        html = localize_html_document(
            html,
            locale=locale_for_ssr,
            ssr_element_replacements={"etfBody": ssr_etf_rows} if ssr_etf_rows else None,
        )
    else:
        html = _replace_json_ld(html, _page_json_ld(
            page_path=page_path,
            page_url=page_url,
            title=title,
            description=desc,
            image_url=image_url,
            html_lang=html_lang,
            lang=lang,
            prefix=prefix,
        ))
        primary_tab = _page_tab(base_request_path, page_path)
        panel_id, knowledge_subtab = _knowledge_panel(page_path, lang)
        kept_tabs = {primary_tab}
        if page_path == "/knowledge/vix-vxn-investing-signal":
            kept_tabs.add("knowledge")
        allowed_scripts = COMMON_PAGE_SCRIPTS | TAB_PAGE_SCRIPTS.get(primary_tab, set())
        if page_path == "/tools/qqq-return-calculator":
            active_heading = (
                "QQQ Return Calculator"
                if lang == "en"
                else "QQQ 收益計算器"
                if lang == "zh-TW"
                else "QQQ 收益计算器"
            )
            ssr_inputs = {"btSymbolInput": "QQQ"}
            ssr_tab_append = {"tab-backtest": build_qqq_calculator_context_html(lang, prefix)}
        elif page_path in KNOWLEDGE_ARTICLES and page_path != "/knowledge/vix-vxn-investing-signal":
            active_heading = None
            ssr_inputs = None
            ssr_tab_append = None
        else:
            active_heading = _locale_value(
                locale,
                f"tab.{TAB_I18N_KEYS.get(primary_tab, 'heatmap')}",
                _page_heading(title),
            )
            ssr_inputs = None
            ssr_tab_append = None
        ssr_replacements = None
        if page_path == "/qdii-funds":
            qdii_rows = build_qdii_ssr_rows(lang)
            if qdii_rows:
                ssr_replacements = {"qdiiFundsBody": qdii_rows}
        html = prune_route_document(
            html,
            primary_tab=primary_tab,
            kept_tabs=kept_tabs,
            knowledge_panel_id=panel_id,
            knowledge_subtab=knowledge_subtab,
            knowledge_subtab_heading=(
                _locale_value(
                    locale,
                    KNOWLEDGE_SUBTAB_I18N_KEYS[knowledge_subtab],
                    _page_heading(title),
                )
                if knowledge_subtab in KNOWLEDGE_SUBTAB_I18N_KEYS
                else None
            ),
            active_tab_heading=active_heading,
            allowed_local_scripts=allowed_scripts,
            locale=locale_for_ssr,
            ssr_element_replacements=ssr_replacements,
            ssr_input_values=ssr_inputs,
            ssr_tab_append=ssr_tab_append,
        )

    response = Response(html, mimetype="text/html")
    # HTML must revalidate so it can advertise the newest content-versioned
    # asset URLs after a local edit or deployment.
    return _apply_html_cache_headers(response, asset_version)


def serve_frontend_asset(relative_path: str):
    """Serve local frontend assets with cache rules matching their version URL."""
    response = send_from_directory(str(FRONTEND_DIR), relative_path)
    requested_version = request.args.get("v", "")
    if requested_version and requested_version == _frontend_asset_version():
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    else:
        response.headers["Cache-Control"] = "no-cache, max-age=0, must-revalidate"
    return response

# ─── Visit counter ───────────────────────────────────────────────────────────
# Preferred: shared Redis INCR (atomic, cross-instance, survives cold starts).
# Fallback (no Redis configured, e.g. local dev): a local JSON file. Note the
# file fallback is per-instance and reset on serverless cold start — it is only
# reliable on a persistent single-process server.
_VISIT_KEY = "visit_count"
_UNIQUE_VISIT_KEY_PREFIX = "unique_visits:"
_UNIQUE_VISIT_DAILY_COUNTS_KEY = "unique_visit_daily_counts"
_UNIQUE_VISIT_TTL = 31 * 24 * 3600
_TAB_VISITS_KEY = "tab_visits"       # Redis hash: {tab_id: count}
_AD_CLICKS_KEY = "ad_clicks"         # Redis hash: {link_name: count}
_SETTINGS_CLICKS_KEY = "settings_clicks"       # Redis string: settings panel opens
_SETTINGS_ACTIONS_KEY = "settings_actions"     # Redis hash: {action: count}
# Legacy external links in the settings menu. Tracked by /api/link-click as
# separate `link_click:<name>` string keys (NOT in the ad_clicks hash), so the
# stats dashboard must read them explicitly and merge into the ad table.
_TRACKED_LINK_NAMES = ["feishu_us_stock", "github", "xiaohongshu", "tools24"]
# In-menu toggle actions (theme / color scheme / language) tracked via
# settings_action events into the settings_actions hash.
_VALID_SETTINGS_ACTIONS = {"theme", "colorscheme", "language"}
# Tools24 official download site (app.tools24.uk) counters.
_TOOLS24_STATS_KEYS = {
    "page_view": "tools24_page_views",
    "download": "tools24_download_clicks",
    "google_play": "tools24_google_play_clicks",
}
_TOOLS24_STATS_PATH = Path("/tmp/tools24_stats.json") if os.path.exists("/tmp") else \
    Path(__file__).resolve().parent / "config" / "tools24_stats.json"
_tools24_stats_lock = threading.Lock()

_COUNTER_PATH = Path("/tmp/visit_count.json") if os.path.exists("/tmp") else \
    Path(__file__).resolve().parent / "config" / "visit_count.json"
_counter_lock = threading.Lock()
_UNIQUE_VISITS_PATH = Path("/tmp/unique_visits.json") if os.path.exists("/tmp") else \
    Path(__file__).resolve().parent / "config" / "unique_visits.json"
_unique_visits_lock = threading.Lock()
_ANONYMOUS_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{8,128}$")


def _read_counter() -> int:
    try:
        if _COUNTER_PATH.exists():
            return json.loads(_COUNTER_PATH.read_text()).get("count", 0)
    except Exception:
        pass
    return 0


def _write_counter(count: int) -> None:
    _COUNTER_PATH.parent.mkdir(parents=True, exist_ok=True)
    _COUNTER_PATH.write_text(json.dumps({"count": count}))


def _last_days(days: int = 30) -> list[str]:
    today = date.today()
    return [(today - timedelta(days=offset)).isoformat() for offset in range(days - 1, -1, -1)]


def _unique_visit_key(day: str) -> str:
    return _UNIQUE_VISIT_KEY_PREFIX + day


def _hash_anonymous_id(anonymous_id: str) -> str:
    anonymous_id = str(anonymous_id or "").strip()
    if not _ANONYMOUS_ID_RE.match(anonymous_id):
        return ""
    return hashlib.sha256(anonymous_id.encode("utf-8")).hexdigest()


def _read_unique_visits() -> dict:
    try:
        if _UNIQUE_VISITS_PATH.exists():
            data = json.loads(_UNIQUE_VISITS_PATH.read_text())
            if isinstance(data, dict):
                return {str(day): list(values) for day, values in data.items() if isinstance(values, list)}
    except Exception:
        pass
    return {}


def _write_unique_visits(data: dict) -> None:
    _UNIQUE_VISITS_PATH.parent.mkdir(parents=True, exist_ok=True)
    _UNIQUE_VISITS_PATH.write_text(json.dumps(data, ensure_ascii=False, sort_keys=True))


def _cleanup_unique_visits(data: dict) -> dict:
    keep_days = set(_last_days(30))
    return {
        day: sorted({str(value) for value in values if isinstance(value, str)})
        for day, values in data.items()
        if day in keep_days
    }


def _record_unique_visit(anonymous_id: str) -> dict | None:
    digest = _hash_anonymous_id(anonymous_id)
    if not digest:
        return None
    day = date.today().isoformat()
    if cache_store.is_enabled():
        key = _unique_visit_key(day)
        added = cache_store.cache_sadd(key, digest)
        if added == 1:
            cache_store.cache_expire(key, _UNIQUE_VISIT_TTL)
            cache_store.cache_hincrby(_UNIQUE_VISIT_DAILY_COUNTS_KEY, day)
        return {"day": day, "count": None, "new": added == 1}
    with _unique_visits_lock:
        data = _cleanup_unique_visits(_read_unique_visits())
        users = set(data.get(day, []))
        before = len(users)
        users.add(digest)
        data[day] = sorted(users)
        _write_unique_visits(data)
    return {"day": day, "count": len(users), "new": len(users) > before}


def _record_geo_if_new(unique_visit) -> None:
    if unique_visit and unique_visit.get("new"):
        visitor_geo.record(unique_visit["day"], visitor_geo.country_from_headers(request.headers, request.remote_addr))


def _unique_visit_series() -> list[dict]:
    days = _last_days(30)
    if cache_store.is_enabled():
        counts = cache_store.cache_hgetall(_UNIQUE_VISIT_DAILY_COUNTS_KEY)
        return [
            {"date": day, "users": int(counts.get(day, 0) or 0)}
            for day in days
        ]
    with _unique_visits_lock:
        data = _cleanup_unique_visits(_read_unique_visits())
        _write_unique_visits(data)
    return [{"date": day, "users": len(data.get(day, []))} for day in days]


def _check_admin_token() -> bool:
    """Verify admin token from ?token= query param. Uses WISH_ADMIN_TOKEN env var."""
    token = request.args.get("token", "")
    admin = os.getenv("WISH_ADMIN_TOKEN", "")
    if not admin or not token:
        return False
    return hmac.compare_digest(token, admin)


def _should_log_request() -> bool:
    return os.getenv("REQUEST_LOG", "1").lower() not in ("0", "false", "no", "off")


def _request_log_path(path: str) -> str:
    """Return a stable path label without query strings or private wish IDs."""
    return re.sub(r"^/api/wishes/[^/]+", "/api/wishes/:id", path)


@app.before_request
def mark_request_start():
    request.environ["gah_request_id"] = uuid4().hex[:12]
    if _should_log_request():
        request.environ["gah_request_start"] = perf_counter()


@app.after_request
def add_seo_headers(response):
    base_path = _base_request_path()
    request_id = request.environ.get("gah_request_id")
    if request_id:
        response.headers.setdefault("X-Request-ID", request_id)

    lang = request_lang()
    if base_path in {
        "/heatmap",
        "/knowledge",
        *KNOWLEDGE_LEGACY_PATHS.keys(),
        "/etf",
        "/etf/nasdaq100",
        "/etf/sp500",
        "/etf/global_others",
        "/wishes",
    } or base_path.startswith(ROBOT_BLOCKED_PREFIXES):
        response.headers.setdefault("X-Robots-Tag", "noindex,follow")
    elif base_path in INDEXABLE_PATHS and _is_indexable_content_path(base_path, lang):
        response.headers.setdefault("X-Robots-Tag", "index,follow")
    elif base_path in INDEXABLE_PATHS:
        response.headers.setdefault("X-Robots-Tag", "noindex,follow")
    if _should_log_request() and request.path.startswith("/api/"):
        start = request.environ.get("gah_request_start")
        if start is not None:
            duration_ms = (perf_counter() - start) * 1000
            log_fields = [
                "event=http_request",
                f"request_id={request_id}",
                f"operation={request.endpoint or 'unknown'}",
                f"method={request.method}",
                f"path={_request_log_path(request.path)}",
                f"status={response.status_code}",
                f"duration_ms={duration_ms:.1f}",
                f"response_bytes={response.calculate_content_length() or 0}",
            ]
            payload = response.get_json(silent=True) if response.is_json else None
            if isinstance(payload, dict):
                if "cache_status" in payload:
                    log_fields.append(f"cache_status={payload['cache_status']}")
                elif isinstance(payload.get("cached"), bool):
                    log_fields.append(f"cached={str(payload['cached']).lower()}")
            logger.info(" ".join(log_fields))
    return response


@app.route("/robots.txt")
def robots_txt():
    lines = [
        "User-agent: *",
        "Allow: /",
        "Disallow: /api/",
        "Disallow: /settings",
        "",
    ]
    for bot in (
        "OAI-SearchBot",
        "ChatGPT-User",
        "GPTBot",
        "PerplexityBot",
        "Claude-SearchBot",
        "ClaudeBot",
        "Google-Extended",
        "Applebot-Extended",
    ):
        lines.extend([
            f"User-agent: {bot}",
            "Allow: /",
            "Disallow: /api/",
            "Disallow: /settings",
            "",
        ])
    lines.append(f"Sitemap: {site_url()}/sitemap.xml")
    lines.append("")
    return Response("\n".join(lines), mimetype="text/plain")


def _build_llms_txt(base_url: str) -> str:
    lines = [
        "# GlobalAssetHistory",
        "",
        "> Bilingual (Chinese & English) financial market research platform providing historical annual/monthly/daily returns, maximum drawdowns, DCA/VCA backtests, A-share listed US ETF fee & premium tracking, OTC QDII monitoring, VIX/VXN fear index research, and dated public CSV datasets.",
        "",
        "## Core Interactive Tools",
        f"- [Global Market Heatmap (EN)]({base_url}/en/) | [ZH]({base_url}/zh/)",
        f"- [Historical Annual Returns & Max Drawdowns (EN)]({base_url}/en/yearly) | [ZH]({base_url}/zh/yearly)",
        f"- [Single-Asset Return Detail & Fundamentals History (EN)]({base_url}/en/detail) | [ZH]({base_url}/zh/detail)",
        f"- [US Stock Multi-Year Comparison (EN)]({base_url}/en/stock-compare) | [ZH]({base_url}/zh/stock-compare)",
        f"- [Investment & DCA/VCA Backtest Calculator (EN)]({base_url}/en/backtest) | [ZH]({base_url}/zh/backtest)",
        f"- [Multi-Asset Portfolio Historical Return Evaluator (EN)]({base_url}/en/portfolio-eval) | [ZH]({base_url}/zh/portfolio-eval)",
        f"- [QQQ Return & DCA Calculator (EN)]({base_url}/en/tools/qqq-return-calculator) | [ZH]({base_url}/zh/tools/qqq-return-calculator)",
        f"- [China-Listed US Equity ETF Quotes & Fees (EN)]({base_url}/en/etf-market) | [ZH]({base_url}/zh/etf-market)",
        f"- [OTC QDII Funds Tracker (EN)]({base_url}/en/qdii-funds) | [ZH]({base_url}/zh/qdii-funds)",
        f"- [Market Crash & Recovery Stats (EN)]({base_url}/en/crash) | [ZH]({base_url}/zh/crash)",
        f"- [VIX / VXN Fear Index & Threshold Study (EN)]({base_url}/en/vix) | [ZH]({base_url}/zh/vix)",
        f"- [Multi-Currency Exchange Loss & FX Calculator (EN)]({base_url}/en/exchange-loss) | [ZH]({base_url}/zh/exchange-loss)",
        f"- [Historical OHLCV Data Download (EN)]({base_url}/en/download) | [ZH]({base_url}/zh/download)",
        "",
        "## Research Articles & Guides (HTML + Clean Markdown)",
    ]
    for path, meta in KNOWLEDGE_ARTICLES.items():
        en_title = _page_heading(_localized(meta["title"], "en"))
        zh_title = _page_heading(_localized(meta["title"], "zh-CN"))
        desc_en = _localized(meta["description"], "en")
        updated = meta.get("updated", TOOLS_LASTMOD)
        lines.append(
            f"- [{en_title}]({base_url}/en{path}) ([Markdown]({base_url}/en{path}.md), "
            f"[ZH]({base_url}/zh{path}), updated {updated}): {desc_en} / {zh_title}"
        )
    lines.extend([
        "",
        "## Core Asset Data Profiles",
        f"- [All 24 Core Assets Hub (EN)]({base_url}/en/assets) | [ZH]({base_url}/zh/assets)",
        *[
            f"- [{a['slug']} ({a['category']})]({base_url}/en/assets/{a['slug']}) | [ZH]({base_url}/zh/assets/{a['slug']})"
            for a in CORE_SEO_ASSETS[:10]
        ],
        "",
        "## Public Machine-Readable Datasets",
        f"- [Datasets Catalog (JSON)]({base_url}/datasets/index.json)",
        f"- [QQQM Top 10 Holdings CSV]({base_url}/datasets/qqqm-holdings.csv)",
        f"- [TQQQ Adjusted Daily Prices CSV]({base_url}/datasets/tqqq-historical-prices.csv)",
        f"- [SPY Major Drawdowns 1993-2026 CSV]({base_url}/datasets/spy-major-drawdowns.csv)",
        f"- [SPY Extreme Single-Day Moves CSV]({base_url}/datasets/spy-extreme-days.csv)",
        f"- [VIX & VXN Threshold Forward Return Study CSV]({base_url}/datasets/vix-vxn-threshold-stats.csv)",
        f"- [China-Listed US Equity ETF Fee Schedule CSV]({base_url}/datasets/cn-us-etf-fees.csv)",
        f"- [China OTC QDII Funds Snapshot CSV]({base_url}/datasets/qdii-funds.csv)",
        "",
        "## Full Context & Sitemap",
        f"- [Full Markdown Corpus (llms-full.txt)]({base_url}/llms-full.txt)",
        f"- [XML Sitemap]({base_url}/sitemap.xml)",
        "",
        "Content is educational and not individualized investment advice.",
        "",
    ])
    return "\n".join(lines)


@app.route("/llms.txt")
def llms_txt():
    return Response(_build_llms_txt(site_url()), mimetype="text/plain; charset=utf-8")


_LLMS_FULL_CACHE: dict[tuple[str, str], str] = {}


@app.route("/llms-full.txt")
def llms_full_txt():
    base_url = site_url()
    version = _frontend_asset_version()
    cache_key = (version, base_url)
    if cache_key not in _LLMS_FULL_CACHE:
        full_html = (FRONTEND_DIR / "price-change.html").read_text(encoding="utf-8")
        sections = [_build_llms_txt(base_url), ""]
        for path, meta in KNOWLEDGE_ARTICLES.items():
            subtab = meta["subtab"]
            panel_id = "kb-vix-vxn-study-en" if path == "/knowledge/vix-vxn-investing-signal" else f"kb-{subtab}-en"
            md = render_article_markdown(
                full_html,
                panel_id=panel_id,
                title=_page_heading(_localized(meta["title"], "en")),
                description=_localized(meta["description"], "en"),
                canonical_url=f"{base_url}/en{path}",
                published=meta.get("published", TOOLS_LASTMOD),
                updated=meta.get("updated", TOOLS_LASTMOD),
                lang="en",
                base_url=base_url,
            )
            if md:
                sections.append(md)
                sections.append("")
        _LLMS_FULL_CACHE.clear()
        _LLMS_FULL_CACHE[cache_key] = "\n".join(sections)
    return Response(_LLMS_FULL_CACHE[cache_key], mimetype="text/plain; charset=utf-8")


@app.route("/sitemap.xml")
def sitemap_xml():
    # (path, changefreq, priority, lastmod, include_en)
    urls = [
        ("/", "daily", "1.0", INDEX_LASTMOD, True),
        ("/etf-market", "daily", "0.8", ETF_MARKET_LASTMOD, True),
        *[(path, "weekly", "0.8", TOOLS_LASTMOD, True)
          for path in sorted(INDEXABLE_TOOL_PATHS)],
        *[(path, "weekly", "0.7", meta.get("updated", TOOLS_LASTMOD), bool(meta.get("en_indexable")))
          for path, meta in KNOWLEDGE_ARTICLES.items()],
        ("/assets", "weekly", "0.8", ASSETS_LASTMOD, True),
        *[(f"/assets/{item['slug']}", "weekly", "0.7", ASSETS_LASTMOD, True)
          for item in CORE_SEO_ASSETS],
    ]
    items = []
    base_url = site_url()
    for path, changefreq, priority, lastmod, include_en in urls:
        page_langs = [("zh", "zh-CN"), ("zh-TW", "zh-TW")] + ([("en", "en")] if include_en else [])
        # One <url> per language variant. The default (no-lang-prefix) URL is
        # intentionally omitted: its canonical points to /zh, so listing it
        # here would create duplicates that Google flags as redundant.
        alternates = "".join(
            f'<xhtml:link rel="alternate" hreflang="{h}" href="{base_url}/{s}{path}"/>'
            for s, h in page_langs
        ) + f'<xhtml:link rel="alternate" hreflang="x-default" href="{base_url}/zh{path}"/>'
        for short, _ in page_langs:
            items.append(
                "  <url>"
                f"<loc>{base_url}/{short}{path}</loc>"
                f"<lastmod>{lastmod}</lastmod>"
                f"<changefreq>{changefreq}</changefreq>"
                f"<priority>{priority}</priority>"
                f"{alternates}"
                "</url>"
            )
    body = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'
        ' xmlns:xhtml="http://www.w3.org/1999/xhtml">'
        + "".join(items)
        + "</urlset>"
    )
    return Response(body, mimetype="application/xml")


@app.route("/datasets/qqqm-holdings.csv")
@app.route("/api/assets/QQQM/holdings.csv")
def qqqm_holdings_csv():
    """Download the dated top-10 QQQM snapshot displayed on the landing page."""
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["ticker", "company", "weight", "as_of", "source"])
    for ticker, company, weight in QQQM_TOP_HOLDINGS:
        writer.writerow([ticker, company, weight, "2026-07-10", "Invesco"])
    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=qqqm-top-10-holdings-2026-07-10.csv"},
    )


@app.route("/datasets/tqqq-historical-prices.csv")
@app.route("/api/assets/TQQQ/history.csv")
def tqqq_history_csv():
    """Generate a machine-readable TQQQ daily price export."""
    start = request.args.get("start", "").strip()
    end = request.args.get("end", "").strip()
    iso_date = re.compile(r"^\d{4}-\d{2}-\d{2}$")
    if (start and not iso_date.match(start)) or (end and not iso_date.match(end)):
        return jsonify({"error": "start and end must use YYYY-MM-DD"}), 400
    if start and end and start > end:
        return jsonify({"error": "start must be on or before end"}), 400

    series = _fetch_daily_series_cached("TQQQ", "stock")
    if series.error or not series.timestamps:
        return jsonify({"error": series.error or "TQQQ history unavailable"}), 503

    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["date", "open", "high", "low", "adjusted_close", "volume", "source"])
    optional = (series.opens, series.highs, series.lows, series.volumes)
    for index, timestamp in enumerate(series.timestamps):
        day = datetime.fromtimestamp(timestamp, timezone.utc).date().isoformat()
        if (start and day < start) or (end and day > end):
            continue
        values = [items[index] if items and index < len(items) else "" for items in optional]
        writer.writerow([day, values[0], values[1], values[2], series.closes[index], values[3], series.source or ""])
    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=tqqq-historical-prices.csv"},
    )


@app.route("/datasets/index.json")
def datasets_index_json():
    """Machine-readable catalog of public GlobalAssetHistory datasets."""
    base_url = site_url()
    return jsonify({
        "site": "GlobalAssetHistory",
        "base_url": base_url,
        "datasets": [
            {
                "id": "qqqm-holdings",
                "name": "QQQM Top 10 Holdings Snapshot",
                "format": "text/csv",
                "url": f"{base_url}/datasets/qqqm-holdings.csv",
                "updated": "2026-07-10",
                "source": "Invesco",
                "related_page": f"{base_url}/en/us-etf/qqqm",
            },
            {
                "id": "tqqq-historical-prices",
                "name": "TQQQ Adjusted Historical Daily Prices",
                "format": "text/csv",
                "url": f"{base_url}/datasets/tqqq-historical-prices.csv",
                "source": "Yahoo Finance",
                "related_page": f"{base_url}/en/us-etf/tqqq/historical-prices",
            },
            {
                "id": "spy-major-drawdowns",
                "name": "SPY Major Drawdowns >= 10% (1993-2026)",
                "format": "text/csv",
                "url": f"{base_url}/datasets/spy-major-drawdowns.csv",
                "updated": "2026-12-06",
                "source": "GlobalAssetHistory / Yahoo Finance",
                "related_page": f"{base_url}/en/knowledge/spy-volatility-history",
            },
            {
                "id": "spy-extreme-days",
                "name": "SPY Extreme Single-Day Moves",
                "format": "text/csv",
                "url": f"{base_url}/datasets/spy-extreme-days.csv",
                "updated": "2026-12-06",
                "source": "GlobalAssetHistory / Yahoo Finance",
                "related_page": f"{base_url}/en/knowledge/spy-volatility-history",
            },
            {
                "id": "vix-vxn-threshold-stats",
                "name": "VIX & VXN Threshold Forward Return Study (2000-2026)",
                "format": "text/csv",
                "url": f"{base_url}/datasets/vix-vxn-threshold-stats.csv",
                "updated": "2026-12-06",
                "source": "GlobalAssetHistory / CBOE / Yahoo Finance",
                "related_page": f"{base_url}/en/knowledge/vix-vxn-investing-signal",
            },
            {
                "id": "cn-us-etf-fees",
                "name": "China-Listed US Equity ETF Fee Schedule",
                "format": "text/csv",
                "url": f"{base_url}/datasets/cn-us-etf-fees.csv",
                "updated": ETF_MARKET_LASTMOD,
                "source": "East Money Fund F10",
                "related_page": f"{base_url}/en/etf-market",
            },
            {
                "id": "qdii-funds",
                "name": "China OTC QDII Funds Snapshot",
                "format": "text/csv",
                "url": f"{base_url}/datasets/qdii-funds.csv",
                "updated": TOOLS_LASTMOD,
                "source": "East Money",
                "related_page": f"{base_url}/en/qdii-funds",
            },
        ],
    })


@app.route("/datasets/spy-major-drawdowns.csv")
def spy_major_drawdowns_csv():
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["episode", "peak_date", "trough_date", "drawdown", "sessions_to_trough", "recovered_date", "recovery_sessions", "main_cause", "as_of", "source"])
    for row in SPY_MAJOR_DRAWDOWNS:
        writer.writerow([*row, "2026-08-20", "GlobalAssetHistory / SPY Adjusted Daily"])
    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=spy-major-drawdowns.csv"},
    )


@app.route("/datasets/spy-extreme-days.csv")
def spy_extreme_days_csv():
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["date", "direction", "return", "context", "as_of", "source"])
    for row in SPY_EXTREME_DAYS:
        writer.writerow([*row, "2026-08-20", "GlobalAssetHistory / SPY Adjusted Daily"])
    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=spy-extreme-days.csv"},
    )


@app.route("/datasets/vix-vxn-threshold-stats.csv")
def vix_vxn_threshold_stats_csv():
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["entry_condition", "samples", "mean_1y", "median_1y", "positive_rate", "worst_terminal_1y", "worst_path_drawdown", "window", "source"])
    for row in VIX_VXN_THRESHOLD_STATS:
        writer.writerow([*row, "2000-2026", "GlobalAssetHistory / CBOE VIX & VXN"])
    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=vix-vxn-threshold-stats.csv"},
    )


@app.route("/datasets/cn-us-etf-fees.csv")
def cn_us_etf_fees_csv():
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["group", "code", "name", "mgmt_fee", "custody_fee", "total_fee", "annual_fee_per_10k_cny", "verified_date", "source"])
    for row in iter_etf_fee_csv_rows():
        writer.writerow(row)
    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=cn-us-etf-fees.csv"},
    )


@app.route("/datasets/qdii-funds.csv")
def qdii_funds_csv():
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["index", "code", "name", "share_class", "company", "purchase_status", "discounted_rate", "source_rate", "nav", "nav_date", "return_1y_pct", "return_3y_pct", "source_url"])
    for row in iter_qdii_csv_rows():
        writer.writerow(row)
    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=qdii-funds.csv"},
    )


def _serve_markdown_article(article_path: str, lang: str):
    meta = KNOWLEDGE_ARTICLES.get(article_path)
    if not meta:
        return Response(
            "Not found",
            status=404,
            mimetype="text/plain",
            headers={"X-Robots-Tag": "noindex,nofollow"},
        )
    panel_id, _ = _knowledge_panel(article_path, lang)
    if not panel_id:
        return Response(
            "Not found",
            status=404,
            mimetype="text/plain",
            headers={"X-Robots-Tag": "noindex,nofollow"},
        )
    base_url = site_url()
    prefix = _lang_prefix(lang)
    full_html = (FRONTEND_DIR / "price-change.html").read_text(encoding="utf-8")
    md = render_article_markdown(
        full_html,
        panel_id=panel_id,
        title=_page_heading(_localized(meta["title"], lang)),
        description=_localized(meta["description"], lang),
        canonical_url=f"{base_url}{prefix}{article_path}",
        published=meta.get("published", TOOLS_LASTMOD),
        updated=meta.get("updated", TOOLS_LASTMOD),
        lang=lang,
        base_url=base_url,
    )
    if not md:
        return Response(
            "Not found",
            status=404,
            mimetype="text/plain",
            headers={"X-Robots-Tag": "noindex,nofollow"},
        )
    return Response(md, mimetype="text/markdown; charset=utf-8")


@app.route("/knowledge/<slug>.md")
def knowledge_markdown_unprefixed(slug):
    return _serve_markdown_article(f"/knowledge/{slug}", request_lang())


@app.route("/us-etf/<path:subpath>.md")
def us_etf_markdown_unprefixed(subpath):
    return _serve_markdown_article(f"/us-etf/{subpath}", request_lang())


def _serve_assets_hub():
    lang = request_lang()
    base_url = site_url()
    html_lang = {"en": "en", "zh-TW": "zh-TW"}.get(lang, "zh-CN")
    og_locale = {"en": "en_US", "zh-TW": "zh_TW"}.get(lang, "zh_CN")
    prefix = _lang_prefix(lang)
    asset_version = _frontend_asset_version()
    image_url, image_w, image_h = _og_image_for_path(base_url, "/assets")
    html_doc = render_assets_index_html(
        base_url=base_url,
        prefix=prefix,
        lang=lang,
        html_lang=html_lang,
        og_locale=og_locale,
        asset_version=asset_version,
        image_url=image_url,
        image_w=image_w,
        image_h=image_h,
    )
    return _apply_html_cache_headers(Response(html_doc, mimetype="text/html"), asset_version)


def _serve_asset_detail(slug: str):
    asset = get_seo_asset(slug)
    if not asset:
        return Response(
            "Not found",
            status=404,
            mimetype="text/plain",
            headers={"X-Robots-Tag": "noindex,nofollow"},
        )
    lang = request_lang()
    base_url = site_url()
    html_lang = {"en": "en", "zh-TW": "zh-TW"}.get(lang, "zh-CN")
    og_locale = {"en": "en_US", "zh-TW": "zh_TW"}.get(lang, "zh_CN")
    prefix = _lang_prefix(lang)
    asset_version = _frontend_asset_version()
    image_url, image_w, image_h = _og_image_for_path(base_url, f"/assets/{asset['slug']}")
    metrics = load_cached_asset_metrics(asset["symbol"], asset["asset_type"])
    html_doc = render_asset_detail_html(
        asset=asset,
        metrics=metrics,
        base_url=base_url,
        prefix=prefix,
        lang=lang,
        html_lang=html_lang,
        og_locale=og_locale,
        asset_version=asset_version,
        image_url=image_url,
        image_w=image_w,
        image_h=image_h,
        knowledge_articles=KNOWLEDGE_ARTICLES,
    )
    return _apply_html_cache_headers(Response(html_doc, mimetype="text/html"), asset_version)


@app.route("/assets")
@app.route("/assets/")
def assets_hub_unprefixed():
    return _serve_assets_hub()


@app.route("/assets/<slug>")
def asset_detail_unprefixed(slug):
    return _serve_asset_detail(slug)


@app.route("/us-etf/<path:subpath>")
@app.route("/tools/<path:subpath>")
def seo_landing_unprefixed(subpath):
    base_path = _base_request_path()
    if base_path not in KNOWLEDGE_ARTICLES and base_path not in INDEXABLE_TOOL_PATHS:
        return Response("Not found", status=404)
    return serve_frontend_html("price-change.html")


@app.route("/etf-market")
def etf_market():
    return serve_frontend_html("etf-market.html")


@app.route("/platform/tools24/privacy")
@app.route("/platform/tools24/privacy/")
def tools24_privacy():
    """Serve the public privacy policy for the Tools24 mobile application."""
    response = send_from_directory(str(FRONTEND_DIR), "tools24-privacy.html")
    response.headers["Cache-Control"] = "no-cache, max-age=0, must-revalidate"
    return response


def _render_tools24_product():
    """Render the official site with the currently configured APK release."""
    release = get_tools24_release()
    document = (FRONTEND_DIR / "tools24.html").read_text(encoding="utf-8")
    document = document.replace(
        "__TOOLS24_DOWNLOAD_URL_ATTRIBUTE__",
        html.escape(release["download_url"], quote=True),
    )
    document = document.replace(
        '"__TOOLS24_DOWNLOAD_URL_JSON__"',
        json.dumps(release["download_url"], ensure_ascii=False),
    )
    document = document.replace(
        "__TOOLS24_VERSION_TEXT__",
        html.escape(release["version"]),
    )
    response = Response(document, mimetype="text/html")
    response.headers["Cache-Control"] = "no-cache, max-age=0, must-revalidate"
    return response


@app.route("/platform/tools24")
@app.route("/platform/tools24/")
def tools24_product():
    """Serve the official site for the Tools24 Android application."""
    return _render_tools24_product()


def _tools24_admin_authorized() -> bool:
    expected = os.getenv("WISH_ADMIN_TOKEN", "")
    supplied = request.headers.get("X-Admin-Token", "")
    authorization = request.headers.get("Authorization", "")
    if not supplied and authorization.lower().startswith("bearer "):
        supplied = authorization[7:].strip()
    return bool(expected and supplied and hmac.compare_digest(supplied, expected))


@app.route("/api/tools24/release", methods=["GET", "PUT"])
def tools24_release():
    """Read or update the official APK URL without exposing the admin token."""
    if request.method == "GET":
        response = jsonify(get_tools24_release())
        response.headers["Cache-Control"] = "no-cache, max-age=0, must-revalidate"
        return response
    if not _tools24_admin_authorized():
        return jsonify({"error": "管理员凭证无效"}), 403
    body = request.get_json(silent=True) or {}
    try:
        release = set_tools24_release(body.get("download_url"))
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    except RuntimeError as error:
        logger.error("event=tools24_release_update status=storage_error")
        return jsonify({"error": str(error)}), 503
    logger.info("event=tools24_release_update status=success version=%s", release["version"])
    response = jsonify({"ok": True, **release})
    response.headers["Cache-Control"] = "no-store"
    return response


@app.route("/api/tools24/download-qr.svg")
def tools24_download_qr():
    """Generate a QR code from the current official APK URL."""
    release = get_tools24_release()
    image = qrcode.make(
        release["download_url"],
        image_factory=SvgPathImage,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=10,
        border=4,
    )
    response = Response(image.to_string(), mimetype="image/svg+xml")
    response.set_etag(hashlib.sha256(release["download_url"].encode("utf-8")).hexdigest())
    response.headers["Cache-Control"] = "no-cache, max-age=0, must-revalidate"
    response.headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'"
    return response


@app.route("/yearly")
@app.route("/detail")
@app.route("/stock-compare")
@app.route("/download")
@app.route("/backtest")
@app.route("/portfolio-eval")
@app.route("/crash")
@app.route("/etf")
@app.route("/etf/nasdaq100")
@app.route("/etf/sp500")
@app.route("/etf/global_others")
@app.route("/qdii-funds")
@app.route("/vix")
@app.route("/exchange-loss")
@app.route("/knowledge")
@app.route("/knowledge/how-to-buy")
@app.route("/knowledge/how-to-buy-us-stocks")
@app.route("/knowledge/value-investing")
@app.route("/knowledge/what-is-value-investing")
@app.route("/knowledge/etf-intro")
@app.route("/knowledge/core-etf-guide")
@app.route("/knowledge/nasdaq-etf")
@app.route("/knowledge/nasdaq-etf-guide")
@app.route("/knowledge/event-myth")
@app.route("/knowledge/market-data-myths")
@app.route("/knowledge/vix-vxn-investing-signal")
@app.route("/knowledge/terms")
@app.route("/knowledge/financial-terms")
@app.route("/knowledge/svol-volatility-premium-etf")
@app.route("/knowledge/china-sp-500-equivalent")
@app.route("/knowledge/spy-volatility-history")
@app.route("/wishes")
@app.route("/settings")
@app.route("/heatmap")
def serve_tab():
    return serve_frontend_html("price-change.html")


# Language-prefixed routes: /en/yearly, /zh/backtest, etc.
@app.route("/<lang>")
@app.route("/<lang>/")
def index_lang(lang):
    if lang in ("en", "zh", "zh-TW"):
        return serve_frontend_html("price-change.html")
    candidate = FRONTEND_DIR / lang
    if candidate.is_file():
        if lang in {"price-change.html", "etf-market.html"}:
            return serve_frontend_html(lang)
        return serve_frontend_asset(lang)
    return Response(
        "Not found",
        status=404,
        mimetype="text/plain",
        headers={"X-Robots-Tag": "noindex,nofollow"},
    )


@app.route("/<lang>/<path:subpath>")
def lang_frontend(lang, subpath):
    if lang not in ("en", "zh", "zh-TW"):
        # Not a language prefix — serve as a static file from frontend/
        full_path = lang + "/" + subpath
        if full_path in {"price-change.html", "etf-market.html"}:
            return serve_frontend_html(full_path)
        return serve_frontend_asset(full_path)
    clean = "/" + subpath.strip("/")
    if clean.endswith(".md") and (clean.startswith("/knowledge/") or clean.startswith("/us-etf/")):
        return _serve_markdown_article(clean[:-3], lang)
    if clean == "/assets":
        return _serve_assets_hub()
    if clean.startswith("/assets/"):
        slug = clean[len("/assets/"):]
        if "/" in slug:
            return Response(
                "Not found",
                status=404,
                mimetype="text/plain",
                headers={"X-Robots-Tag": "noindex,nofollow"},
            )
        return _serve_asset_detail(slug)
    if clean == "/etf-market":
        return serve_frontend_html("etf-market.html")
    if (
        clean in TOOL_SEO_KEYS
        or clean in KNOWLEDGE_ARTICLES
        or clean in KNOWLEDGE_LEGACY_PATHS
        or clean == "/knowledge"
    ):
        return serve_frontend_html("price-change.html")
    return Response(
        "Not found",
        status=404,
        mimetype="text/plain",
        headers={"X-Robots-Tag": "noindex,nofollow"},
    )


@app.route("/api/health")
def health():
    return jsonify({"status": "ok"})


@app.route("/api/diag")
def diag():
    """Live reachability of upstream data sources + Redis. Read-only; results
    are memoised for ~20s. Pass ?fresh=1 to force a fresh probe."""
    fresh = request.args.get("fresh") in ("1", "true", "yes")
    return jsonify(diagnostics.run_diagnostics(fresh=fresh))


@app.route("/api/visits")
def visits():
    """Read current visit count without incrementing."""
    if request.args.get('diagnostics') == '1':
        return jsonify(visit_token=traffic_diagnostics.issue_token(request)), 200, {'Cache-Control': 'no-store'}
    if cache_store.is_enabled():
        result = cache_store.cache_get(_VISIT_KEY)
        if result is not None:
            try:
                return jsonify({"count": int(result)})
            except (TypeError, ValueError):
                pass
    with _counter_lock:
        count = _read_counter()
    return jsonify({"count": count})


@app.route("/api/visits/increment", methods=["POST"])
def visits_increment():
    """Increment visit count and return new value."""
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    initial_tab = str(body.get("tab", "")).strip()
    if initial_tab not in _VALID_TABS:
        initial_tab = ""
    retry = traffic_diagnostics.record_visit(request, body, initial_tab)
    if retry:
        return jsonify(ok=False, error={'code': 'traffic_banned', 'message': 'Visit counting temporarily suspended'}), 429, {
            'Retry-After': str(retry), 'Cache-Control': 'no-store',
        }
    visitor_stats.record_language_visit(
        _hash_anonymous_id(body.get("anonymous_id")),
        body.get("site_language"),
        body.get("device_language"),
    )
    if cache_store.is_enabled():
        count = cache_store.cache_incr(_VISIT_KEY)
        if count is not None:
            if initial_tab:
                cache_store.cache_hincrby(_TAB_VISITS_KEY, initial_tab)
            payload = {"count": count}
            unique_visit = _record_unique_visit(body.get("anonymous_id"))
            _record_geo_if_new(unique_visit)
            if unique_visit:
                if unique_visit["count"] is not None:
                    payload["unique_users_today"] = unique_visit["count"]
                payload["is_new_daily_user"] = unique_visit["new"]
            return jsonify(payload)
    with _counter_lock:
        count = _read_counter() + 1
        _write_counter(count)
    payload = {"count": count}
    unique_visit = _record_unique_visit(body.get("anonymous_id"))
    _record_geo_if_new(unique_visit)
    if unique_visit:
        if unique_visit["count"] is not None:
            payload["unique_users_today"] = unique_visit["count"]
        payload["is_new_daily_user"] = unique_visit["new"]
    return jsonify(payload)


# ─── Event tracking ─────────────────────────────────────────────────────────
# POST /api/track  body: {"type": "tab_view", "tab": "heatmap"}
#                        {"type": "ad_click", "link": "value-investing"}
#                        {"type": "settings_click"}
_VALID_TABS = {"heatmap", "yearly", "detail", "stock-compare", "download", "backtest", "portfolio-eval", "crash",
               "etf", "qdii-funds", "vix", "exchange-loss", "knowledge", "wishes"}


@app.route("/api/track", methods=["POST"])
def track():
    """Record a tracking event. Fire-and-forget — always returns 200."""
    body = request.get_json(silent=True) or {}
    event_type = str(body.get("type", "")).strip()

    if event_type == "tab_view":
        tab = str(body.get("tab", "")).strip()
        if tab not in _VALID_TABS:
            return jsonify({"ok": False, "error": f"unknown tab: {tab}"}), 400
        if cache_store.is_enabled():
            cache_store.cache_hincrby(_TAB_VISITS_KEY, tab)
        return jsonify({"ok": True})

    if event_type == "ad_click":
        link = str(body.get("link", "")).strip()
        if not link:
            return jsonify({"ok": False, "error": "link is required"}), 400
        if cache_store.is_enabled():
            cache_store.cache_hincrby(_AD_CLICKS_KEY, link)
        return jsonify({"ok": True})

    if event_type == "settings_click":
        if cache_store.is_enabled():
            cache_store.cache_incr(_SETTINGS_CLICKS_KEY)
        return jsonify({"ok": True})

    if event_type == "settings_action":
        action = str(body.get("action", "")).strip()
        if action not in _VALID_SETTINGS_ACTIONS:
            return jsonify({"ok": False, "error": f"unknown action: {action}"}), 400
        if cache_store.is_enabled():
            cache_store.cache_hincrby(_SETTINGS_ACTIONS_KEY, action)
        return jsonify({"ok": True})

    return jsonify({"ok": False, "error": f"unknown event type: {event_type}"}), 400


def _read_tools24_stats() -> dict:
    try:
        if _TOOLS24_STATS_PATH.exists():
            data = json.loads(_TOOLS24_STATS_PATH.read_text())
            if isinstance(data, dict):
                return {k: int(v) for k, v in data.items() if isinstance(v, int)}
    except Exception:
        pass
    return {}


def _write_tools24_stats(data: dict) -> None:
    _TOOLS24_STATS_PATH.parent.mkdir(parents=True, exist_ok=True)
    _TOOLS24_STATS_PATH.write_text(json.dumps(data))


@app.route("/api/tools24/track", methods=["POST"])
def tools24_track():
    """Record a Tools24 download-site event. Fire-and-forget.
    Body: {"event": "page_view" | "download" | "google_play"}.
    """
    body = request.get_json(silent=True) or {}
    event = str(body.get("event", "")).strip()
    if event not in _TOOLS24_STATS_KEYS:
        return jsonify({"ok": False, "error": f"unknown event: {event}"}), 400

    if cache_store.is_enabled():
        cache_store.cache_incr(_TOOLS24_STATS_KEYS[event])
        return jsonify({"ok": True})

    with _tools24_stats_lock:
        data = _read_tools24_stats()
        data[event] = data.get(event, 0) + 1
        _write_tools24_stats(data)
    return jsonify({"ok": True})


# ─── Admin stats dashboard ──────────────────────────────────────────────────
@app.get("/api/admin/stats")
def admin_stats():
    """Read-only aggregate export for HomeTools, authenticated by header only."""
    expected = os.getenv("STATS_READ_TOKEN", "")
    supplied = request.headers.get("Authorization", "")
    if not expected or not hmac.compare_digest(supplied.encode(), f"Bearer {expected}".encode()):
        return jsonify({"ok": False, "error": {"code": "unauthorized", "message": "Unauthorized"}}), 401, {"Cache-Control": "no-store"}
    return stats_dashboard(for_admin_api=True)


@app.post('/api/admin/traffic-ban')
def admin_traffic_ban():
    headers = {'Cache-Control': 'no-store'}
    token = traffic_diagnostics.ban_token()
    if not token or not hmac.compare_digest(request.headers.get('Authorization', '').encode(), f'Bearer {token}'.encode()):
        return jsonify(ok=False, error={'code': 'unauthorized', 'message': 'Unauthorized'}), 401, headers
    request.max_content_length = 4096
    data = request.get_json(silent=True)
    try:
        expires = traffic_diagnostics.manual_ban(data.get('target') if isinstance(data, dict) else None)
    except ValueError:
        return jsonify(ok=False, error={'code': 'invalid_target', 'message': 'Invalid or expired ban target'}), 400, headers
    except RuntimeError:
        return jsonify(ok=False, error={'code': 'storage_unavailable', 'message': 'Ban storage unavailable'}), 503, headers
    return jsonify(ok=True, data={'blockedUntil': expires}), 200, headers


@app.get('/api/stats')
def stats_legacy():
    return redirect('https://www.tools24.uk/admin/sites?source=globalassets', code=302)


def stats_dashboard(for_admin_api=True):
    """Export statistics for the centralized HomeTools dashboard."""
    language_stats = visitor_stats.get_language_stats()

    # Gather all stats from Redis (with file fallback for visit count + links)
    if cache_store.is_enabled():
        visit_count = cache_store.cache_get(_VISIT_KEY) or "0"
        tab_stats = cache_store.cache_hgetall(_TAB_VISITS_KEY)
        ad_stats = cache_store.cache_hgetall(_AD_CLICKS_KEY)
        settings_count = cache_store.cache_get(_SETTINGS_CLICKS_KEY) or "0"
        settings_actions = cache_store.cache_hgetall(_SETTINGS_ACTIONS_KEY)
        # Merge legacy settings-menu external links (separate string keys).
        for name in _TRACKED_LINK_NAMES:
            val = cache_store.cache_get(f"link_click:{name}")
            if val:
                ad_stats[name] = val
    else:
        with _counter_lock:
            visit_count = str(_read_counter())
        tab_stats = {}
        settings_count = "0"
        settings_actions = {}
        # Legacy external links still have a file fallback for local dev.
        with _link_clicks_lock:
            ad_stats = dict(_read_link_clicks())

    if cache_store.is_enabled():
        tools24_stats = {
            event: cache_store.cache_get(key) or "0"
            for event, key in _TOOLS24_STATS_KEYS.items()
        }
    else:
        with _tools24_stats_lock:
            tools24_file = _read_tools24_stats()
        tools24_stats = {
            event: str(tools24_file.get(event, 0)) for event in _TOOLS24_STATS_KEYS
        }

    if for_admin_api:
        user_series = _unique_visit_series()
        labels = {"heatmap": "热力图", "yearly": "历年涨跌幅", "detail": "股票详情", "stock-compare": "美股对比",
                  "download": "数据下载", "backtest": "回测", "portfolio-eval": "收益评估", "crash": "暴跌统计", "etf": "场内 ETF", "qdii-funds": "场外基金",
                  "vix": "美股恐慌指数", "knowledge": "数据科普", "wishes": "心愿墙", "exchange-loss": "汇率损失",
                  "theme": "深浅色模式", "colorscheme": "涨跌配色", "language": "语言切换", "features": "功能菜单",
                  "value-investing": "何为价值投资", "how-to-buy": "如何投资美股", "feishu_us_stock": "美股投资新途径",
                  "github": "GitHub", "xiaohongshu": "小红书", "tools24": "开发者工具"}
        def breakdown(label, values):
            return {"label": label, "rows": [
                {"id": name, "name": labels.get(name, name), "value": int(value),
                 "share": round(int(value) / sum(int(v) for v in values.values()) * 100, 1) if sum(int(v) for v in values.values()) else 0}
                for name, value in sorted(values.items(), key=lambda item: int(item[1]), reverse=True)
            ]}
        traffic = traffic_diagnostics.admin_sections()
        return jsonify({"ok": True, "data": {
            "schemaVersion": 1, "source": "globalassets",
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "timezone": datetime.now().astimezone().tzname(),
            "storage": "redis" if cache_store.is_enabled() else "local-fallback",
            "metrics": [
                {"label": "累计页面访问", "value": int(visit_count)},
                {"label": "今日访客", "value": user_series[-1]["users"] if user_series else 0},
                {"label": "近30日用户天次", "value": sum(row["users"] for row in user_series)},
                {"label": "累计设置面板打开", "value": int(settings_count)},
                {"label": "栏目总访问", "value": sum(int(v) for v in tab_stats.values())},
                {"label": "广告与外链总点击", "value": sum(int(v) for v in ad_stats.values())},
                {"label": "设置操作总数", "value": sum(int(v) for v in settings_actions.values())},
            ] + traffic['metrics'],
            "dailyUsers": user_series,
            "geo": visitor_geo.periods(),
            "breakdowns": [breakdown("栏目访问 · 累计", tab_stats),
                           breakdown("外链与广告点击 · 累计", ad_stats),
                           breakdown("设置操作 · 累计", settings_actions),
                           breakdown("网站使用语言 · 累计唯一访客", language_stats["site_language"]),
                           breakdown("设备语言 · 累计唯一访客", language_stats["device_language"]),
                           breakdown("旧 Tools24 下载站 · 历史累计", tools24_stats)] + traffic['breakdowns'],
            "records": traffic['records'],
            "notes": ["访客按匿名 UUID 每日去重；用户天次为每日访客之和，不是月活。",
                      "地区分布只计入带网络国家码的新日访客。日是今天；周、月是近 7、30 个自然日的用户天次之和，不是周活或月活。上线前的访问没有国家。",
                      "占比为各分组计数之和中的比例；语言分组可重叠，不能相加作为总人数。旧 Tools24 计数不代表新版官网统计。",
                      "本地降级数据不代表跨实例完整统计。"] + traffic['notes'],
        }}), 200, {"Cache-Control": "no-store"}

_LINK_CLICKS_PATH = Path("/tmp/link_clicks.json") if os.path.exists("/tmp") else \
    Path(__file__).resolve().parent / "config" / "link_clicks.json"
_link_clicks_lock = threading.Lock()


def _read_link_clicks() -> dict:
    try:
        if _LINK_CLICKS_PATH.exists():
            return json.loads(_LINK_CLICKS_PATH.read_text())
    except Exception:
        pass
    return {}


def _write_link_clicks(data: dict) -> None:
    _LINK_CLICKS_PATH.parent.mkdir(parents=True, exist_ok=True)
    _LINK_CLICKS_PATH.write_text(json.dumps(data))


@app.route("/api/link-click", methods=["POST"])
def link_click():
    """Record a click on a tracked external link.
    Body: {"name": "feishu_us_stock"}  — the link identifier.
    """
    body = request.get_json(silent=True) or {}
    name = str(body.get("name", "")).strip()
    if not name:
        return jsonify({"error": "name is required"}), 400

    # Shared Redis — atomic increment
    if cache_store.is_enabled():
        key = f"link_click:{name}"
        count = cache_store.cache_incr(key)
        if count is not None:
            return jsonify({"name": name, "count": count})

    # File fallback (local dev / Redis down)
    with _link_clicks_lock:
        data = _read_link_clicks()
        data[name] = data.get(name, 0) + 1
        _write_link_clicks(data)
    return jsonify({"name": name, "count": data[name]})


@app.route("/api/link-clicks", methods=["GET"])
def link_clicks():
    """Return click counts for all tracked links."""
    # Known link names
    names = ["feishu_us_stock", "github", "xiaohongshu"]
    result = {}
    if cache_store.is_enabled():
        for name in names:
            key = f"link_click:{name}"
            val = cache_store.cache_get(key)
            try:
                result[name] = int(val) if val else 0
            except (ValueError, TypeError):
                result[name] = 0
        return jsonify(result)
    return jsonify(_read_link_clicks())


_LANDING_HOSTS = {"tools24.uk", "www.tools24.uk"}
_TOOLS24_APP_HOSTS = {"app.tools24.uk"}


@app.route("/")
def index():
    # Ignore a local development port so every domain-specific homepage can be
    # previewed with a matching Host header.
    request_hostname = request.host.partition(":")[0].lower()
    if request_hostname in _LANDING_HOSTS:
        return (FRONTEND_DIR / "landing.html").read_text(encoding="utf-8")
    if request_hostname in _TOOLS24_APP_HOSTS:
        return _render_tools24_product()
    return serve_frontend_html("price-change.html")


@app.route("/<path:filename>")
def frontend_files(filename):
    if filename in {"price-change.html", "etf-market.html"}:
        return serve_frontend_html(filename)
    return serve_frontend_asset(filename)


logger.info(
    "event=app_start environment=%s host=%s port=%s flask_debug=%s site_url=%s redis=%s",
    os.getenv("VERCEL_ENV", "local"),
    os.getenv("HOST", "0.0.0.0"),
    os.getenv("PORT", "8730"),
    os.getenv("FLASK_DEBUG", "").lower() in ("1", "true", "yes", "on"),
    site_url(),
    cache_store.is_enabled(),
)


if __name__ == "__main__":
    host = os.getenv("HOST", "0.0.0.0")
    port = int(os.getenv("PORT", "8730"))
    debug = os.getenv("FLASK_DEBUG", "").lower() in ("1", "true", "yes", "on")
    app.run(host=host, port=port, debug=debug)
