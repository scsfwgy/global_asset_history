"""Dated reference snapshots, SSR hydration builders, and structured SEO/GEO datasets."""

import json
from html import escape
from pathlib import Path

_BACKEND_DIR = Path(__file__).resolve().parent
_DATA_DIR = _BACKEND_DIR / "data"
_CONFIG_DIR = _BACKEND_DIR / "config"

QQQM_TOP_HOLDINGS = [
    ("NVDA", "NVIDIA Corp", "8.01%"),
    ("AAPL", "Apple Inc", "7.27%"),
    ("MU", "Micron Technology Inc", "4.79%"),
    ("MSFT", "Microsoft Corp", "4.49%"),
    ("AMZN", "Amazon.com Inc", "4.14%"),
    ("AMD", "Advanced Micro Devices Inc", "3.94%"),
    ("GOOGL", "Alphabet Inc Class A", "3.27%"),
    ("TSLA", "Tesla Inc", "3.20%"),
    ("META", "Meta Platforms Inc", "3.11%"),
    ("GOOG", "Alphabet Inc Class C", "3.04%"),
]

QQQM_SECTORS = [
    ("Technology", "68.51%"),
    ("Consumer discretionary", "16.43%"),
    ("Health care", "3.56%"),
    ("Telecommunications", "3.46%"),
    ("Industrials", "3.13%"),
    ("Consumer staples", "2.04%"),
    ("Basic materials", "1.28%"),
    ("Utilities", "1.14%"),
    ("Energy", "0.45%"),
]

# All 15 SPY peak-to-trough drawdowns >= 10% (1993-2026) from /knowledge/spy-volatility-history
SPY_MAJOR_DRAWDOWNS = [
    ("1997 rate reset", "1997-02-18", "1997-04-11", "-10.38%", 37, "1997-05-05", 16, "Fed tightening, rising bond yields, valuation compression."),
    ("Asian financial crisis", "1997-10-07", "1997-10-27", "-11.20%", 14, "1997-12-05", 28, "Currency and banking contagion across Asia."),
    ("Russia / LTCM", "1998-07-20", "1998-08-31", "-19.03%", 30, "1998-11-23", 59, "Russian default, LTCM leverage, global liquidity stress."),
    ("1999 tightening", "1999-07-16", "1999-10-15", "-11.94%", 64, "1999-11-18", 24, "Fed tightening and higher long yields hit rich valuations."),
    ("Dot-com bust", "2000-03-24", "2002-10-09", "-49.14%", 637, "2007-06-01", 1168, "Tech bubble collapse, recession, 9/11, and accounting scandals."),
    ("Global financial crisis", "2007-10-09", "2009-03-09", "-56.47%", 355, "2013-03-14", 1011, "Housing and subprime collapse, bank deleveraging, Lehman, frozen credit."),
    ("Euro debt / flash crash", "2010-04-23", "2010-07-02", "-16.10%", 49, "2010-11-04", 87, "Greek debt contagion, growth fears, and the May 6 flash crash."),
    ("US downgrade / euro debt", "2011-04-29", "2011-10-03", "-19.42%", 108, "2012-02-21", 96, "US debt-ceiling crisis and downgrade; European sovereign and bank stress."),
    ("China / oil shock", "2015-05-21", "2016-02-11", "-14.35%", 183, "2016-07-12", 104, "China growth and currency fears, collapsing oil, manufacturing slowdown."),
    ("Volatility shock", "2018-01-26", "2018-04-02", "-10.16%", 44, "2018-08-24", 102, "Inflation/rate fears and forced unwinds of short-volatility trades."),
    ("2018 Q4 selloff", "2018-09-20", "2018-12-24", "-20.18%", 65, "2019-04-29", 85, "Fed tightening, US-China trade tensions, and slowing global growth."),
    ("COVID crash", "2020-02-19", "2020-03-23", "-34.10%", 23, "2020-08-18", 103, "Global shutdowns and a liquidity rush, followed by rapid policy support."),
    ("Inflation / hikes / war", "2022-01-03", "2022-10-12", "-25.36%", 195, "2024-01-19", 318, "High inflation, aggressive Fed hikes, Ukraine war, valuation reset."),
    ("Long-yield shock", "2023-07-31", "2023-10-27", "-10.29%", 63, "2023-12-01", 24, "A jump in long Treasury yields and higher-for-longer pricing."),
    ("Tariff shock", "2025-02-19", "2025-04-08", "-19.00%", 34, "2025-06-27", 55, "Broad reciprocal-tariff announcement, trade-war and recession fears, then a policy pause."),
]

# Top extreme single-day moves (up & down) from /knowledge/spy-volatility-history
SPY_EXTREME_DAYS = [
    ("2008-10-13", "up", "+14.52%", "Global bank guarantees, rescue measures, and short covering."),
    ("2008-10-28", "up", "+11.69%", "Rate cut and policy rescue expectations sparked a crisis rally."),
    ("2025-04-09", "up", "+10.50%", "90-day pause on most reciprocal tariffs."),
    ("2020-03-24", "up", "+9.06%", "Aggressive Fed support and fiscal stimulus agreement expectations."),
    ("2020-03-13", "up", "+8.55%", "Emergency declaration, policy response, and oversold bounce."),
    ("2020-03-16", "down", "-10.94%", "COVID lockdowns and severe liquidity panic."),
    ("2008-10-15", "down", "-9.84%", "Recession data and credit crisis deepened deleveraging."),
    ("2020-03-12", "down", "-9.57%", "Travel restrictions and global pandemic shock priced in."),
    ("2008-12-01", "down", "-8.86%", "Recession confirmation and deteriorating manufacturing data."),
    ("2008-09-29", "down", "-7.84%", "US House rejected the initial financial rescue bill."),
]

# Independent event forward-return outcomes (2000-2026) from /knowledge/vix-vxn-investing-signal
VIX_VXN_THRESHOLD_STATS = [
    ("SPY proxy: all days", 6335, "+10.1%", "+13.3%", "78.7%", "-47.4%", "-51.5%"),
    ("VIX>=30: independent events", 26, "+12.4%", "+17.7%", "76.9%", "-34.3%", "-42.7%"),
    ("VIX>=40: independent events", 11, "+23.6%", "+27.7%", "81.8%", "-14.9%", "-38.8%"),
    ("QQQ: all days", 6154, "+14.8%", "+16.8%", "82.2%", "-48.6%", "-54.2%"),
    ("VXN>=40: independent events", 13, "+20.9%", "+29.2%", "84.6%", "-41.2%", "-54.2%"),
    ("VXN>=50: independent events", 8, "+12.2%", "+15.8%", "62.5%", "-41.2%", "-54.2%"),
]

# Structured FAQs for FAQPage JSON-LD (keyed by canonical content path, localized)
ARTICLE_FAQS = {
    "/knowledge/china-sp-500-equivalent": {
        "zh-CN": [
            ("中国版标普500是沪深300还是中证A500？", "如果按机构资金基准、衍生品和存量ETF规模看，沪深300最接近标普500；如果看行业均衡度、新兴产业覆盖以及接近500只成分股的编制思路，中证A500更像标普500。"),
            ("上证50和标普500有什么本质差异？", "上证50仅包含沪市50只超大盘股且传统金融、能源权重较高，更接近浓缩版道琼斯或大盘蓝筹指数，而不像标普500覆盖全市场核心行业。"),
        ],
        "zh-TW": [
            ("中國版標普500是滬深300還是中證A500？", "如果按機構資金基準、衍生品和存量ETF規模看，滬深300最接近標普500；如果看行業均衡度、新興產業覆蓋以及接近500隻成分股的編制思路，中證A500更像標普500。"),
            ("上證50和標普500有什麼本質差異？", "上證50僅包含滬市50隻超大盤股且傳統金融、能源權重較高，更接近濃縮版道瓊斯或大盤藍籌指數，而不像標普500覆蓋全市場核心行業。"),
        ],
        "en": [
            ("Is the CSI 300 or CSI A500 closer to China's S&P 500?", "By institutional benchmark adoption, derivatives depth, and ETF assets, the CSI 300 is the primary core proxy; by sector-neutral construction and ~500-stock breadth, the CSI A500 is structurally closer to the S&P 500."),
            ("How does the SSE 50 differ from the S&P 500?", "The SSE 50 holds only 50 Shanghai mega-cap stocks with heavy financial and state-enterprise concentration, making it closer to a narrow blue-chip index than a broad market benchmark."),
        ],
    },
    "/knowledge/vix-vxn-investing-signal": {
        "zh-CN": [
            ("VIX 超过 40 后买入 SPY 一定赚钱吗？", "不一定。2000–2026 年 11 次独立 VIX≥40 事件中，1 年中位收益为 +27.7%、正收益比例 81.8%，但最差途中最大回撤仍达 -38.8%，需要分批配置并预留风控空间。"),
            ("VIX/VXN 水平本身能预测明天美股涨跌吗？", "不能。同期日涨跌幅与 VIX/VXN 变化率呈强负相关（VIX 日点位变化与 SPY 日收益相关系数 -0.80），但指数绝对水平与次日收益相关性仅约 -0.14 / -0.10。"),
        ],
        "zh-TW": [
            ("VIX 超過 40 後買入 SPY 一定賺錢嗎？", "不一定。2000–2026 年 11 次獨立 VIX≥40 事件中，1 年中位收益為 +27.7%、正收益比例 81.8%，但最差途中最大回撤仍達 -38.8%，需要分批配置並預留風控空間。"),
            ("VIX/VXN 水平本身能預測明天美股漲跌嗎？", "不能。同期日漲跌幅與 VIX/VXN 變化率呈強負相關（VIX 日點位變化與 SPY 日收益相關係數 -0.80），但指數絕對水平與次日收益相關性僅約 -0.14 / -0.10。"),
        ],
        "en": [
            ("Does buying SPY when VIX exceeds 40 guarantee positive returns?", "No. Across 11 independent VIX>=40 episodes from 2000 to 2026, median 1-year return was +27.7% with an 81.8% positive rate, yet the worst path drawdown reached -38.8%, underscoring the need for staged entries."),
            ("Does the absolute VIX or VXN level predict next-day stock direction?", "No. Same-day VIX point changes correlate strongly inversely with SPY daily returns (-0.80), whereas the absolute VIX/VXN index level has only weak predictive correlation (-0.14 / -0.10)."),
        ],
    },
    "/knowledge/spy-volatility-history": {
        "zh-CN": [
            ("SPY 自 1993 年以来最大回撤是多少？", "SPY 历史上最大峰谷回撤为 2007–2009 年全球金融危机期间的 -56.47%（355 个交易日跌至谷底，谷底后 1,011 个交易日收复前高）。"),
            ("牛市大涨年份一定伴随着先暴跌再反弹吗？", "不一定。1995 年（+34.95%，最大回撤 -3.19%）、2013 年（+29.69%）和 2017 年（+19.38%）均是在基本面与政策改善驱动下以极低回撤完成年度大涨。"),
        ],
        "zh-TW": [
            ("SPY 自 1993 年以來最大回撤是多少？", "SPY 歷史上最大峰谷回撤為 2007–2009 年全球金融危機期間的 -56.47%（355 個交易日跌至谷底，谷底後 1,011 個交易日收復前高）。"),
            ("牛市大漲年份一定伴隨著先暴跌再反彈嗎？", "不一定。1995 年（+34.95%，最大回撤 -3.19%）、2013 年（+29.69%）和 2017 年（+19.38%）均是在基本面與政策改善驅動下以極低回撤完成年度大漲。"),
        ],
        "en": [
            ("What was SPY's largest drawdown since its 1993 launch?", "SPY's deepest peak-to-trough drawdown was -56.47% during the 2007–2009 Global Financial Crisis, taking 355 sessions to trough and 1,011 sessions after the trough to recover."),
            ("Do big S&P 500 rally years always follow a major crash?", "No. Years such as 1995 (+34.95%, max drawdown -3.19%), 2013 (+29.69%), and 2017 (+19.38%) delivered strong gains with mild pullbacks driven by earnings and macro tailwinds."),
        ],
    },
    "/knowledge/nasdaq-etf-guide": {
        "zh-CN": [
            ("QQQ 和 QQQM 有什么区别，长期定投选哪个？", "两者跟踪相同的纳斯达克 100 指数，但 QQQM 管理费更低（0.15% vs QQQ 的 0.20%）、单股价格更低，更适合长期买入持有与定投；QQQ 期权与盘中流动性更深，更适合高频交易。"),
            ("TQQQ 为什么不适合长期无脑持有？", "TQQQ 是每日 3 倍杠杆 ETF，在震荡市会产生明显的波动率损耗（Volatility Drag），在单边下跌时回撤也会被大幅放大。"),
        ],
        "zh-TW": [
            ("QQQ 和 QQQM 有什麼區別，長期定投選哪個？", "兩者追蹤相同的納斯達克 100 指數，但 QQQM 管理費更低（0.15% vs QQQ 的 0.20%）、單股價格更低，更適合長期買入持有與定投；QQQ 選擇權與盤中流動性更深，更適合高頻交易。"),
            ("TQQQ 為什麼不適合長期無腦持有？", "TQQQ 是每日 3 倍槓桿 ETF，在震盪市會產生明顯的波動率損耗（Volatility Drag），在單邊下跌時回撤也會被大幅放大。"),
        ],
        "en": [
            ("What is the difference between QQQ and QQQM?", "Both track the Nasdaq-100 Index, but QQQM carries a lower expense ratio (0.15% vs. 0.20%) and lower share price suited for long-term investors, while QQQ offers deeper options liquidity for active traders."),
            ("Why can TQQQ diverge from 3x QQQ over long periods?", "TQQQ resets leverage daily, so compounding during choppy markets creates volatility drag and amplifies drawdowns during extended downturns."),
        ],
    },
    "/tools/qqq-return-calculator": {
        "zh-CN": [
            ("QQQ 收益计算器支持哪些回测方式？", "支持一次性买入（Lump Sum）、按日/按周/按月定投（DCA）、价值平均（VCA）以及多标的对比与再平衡组合，全部基于真实日线复权价格计算。"),
            ("计算结果是否包含分红再投入？", "美股单标的回测基于复权收盘价（Adjusted Close），已反映历史拆股与分红再投入后的连续净值曲线。"),
        ],
        "zh-TW": [
            ("QQQ 收益計算器支援哪些回測方式？", "支援一次性買入（Lump Sum）、按日/按週/按月定投（DCA）、價值平均（VCA）以及多標的對比與再平衡組合，全部基於真實日線復權價格計算。"),
            ("計算結果是否包含分紅再投入？", "美股單標的回測基於復權收盤價（Adjusted Close），已反映歷史拆股與分紅再投入後的連續淨值曲線。"),
        ],
        "en": [
            ("Which investment strategies does the QQQ Return Calculator support?", "It supports lump-sum investing, daily/weekly/monthly DCA, Value Cost Averaging (VCA), and multi-asset portfolio rebalancing using historical daily data."),
            ("Are dividends included in the QQQ backtest?", "Yes. US ETF backtests use split- and dividend-adjusted daily closing prices to reflect reinvested total return."),
        ],
    },
}

FINANCIAL_GLOSSARY_TERMS = [
    ("ETF", "Exchange-Traded Fund", "交易所交易基金，可在证券交易所盘中实时买卖，通常跟踪特定股票、债券或大宗商品指数。"),
    ("LOF", "Listed Open-Ended Fund", "上市型开放式基金，既可在场外按净值申赎，也可在场内按市价交易，可能产生折溢价。"),
    ("Premium / Discount (溢价率)", "ETF Market Price vs IOPV/NAV", "场内交易价格相对基金参考净值或单位净值的偏离百分比，受外汇额度或流动性影响。"),
    ("Tracking Error (跟踪误差)", "Index Tracking Error", "指数基金净值收益率与标的指数收益率之间的偏离程度，受费率、汇率、仓位和分红税影响。"),
    ("Maximum Drawdown (最大回撤)", "Peak-to-Trough Drawdown", "选定周期内资产净值从任一历史高点回落到随后最低点的最大跌幅百分比。"),
    ("CAGR (复合年化增长率)", "Compound Annual Growth Rate", "衡量投资在多年度跨度内假设每年复利增长的平滑年化收益率。"),
    ("VIX / VXN", "CBOE Volatility Index", "芝加哥期权交易所基于标普500（VIX）或纳斯达克100（VXN）期权隐含波动率编制的恐慌指数。"),
    ("QDII", "Qualified Domestic Institutional Investor", "合格境内机构投资者，中国境内投资者通过人民币合法配置境外股市与债市的主要通道。"),
]


def _load_json_safe(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _parse_pct(val: str | float | int | None) -> float | None:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    text = str(val).strip().rstrip("%")
    try:
        return float(text)
    except ValueError:
        return None


def iter_etf_fee_csv_rows() -> list[list[str]]:
    """Build normalized rows for A-share listed US ETF fee dataset."""
    cfg = _load_json_safe(_CONFIG_DIR / "price_change_config.json")
    fees_doc = _load_json_safe(_DATA_DIR / "etf_fees.json")
    updated = str(fees_doc.get("_updated", "")).split("T", 1)[0] or "2026-09-08"
    default_source = str(fees_doc.get("_source", "fundf10.eastmoney.com"))
    funds_fees = fees_doc.get("funds", {})
    presets = cfg.get("presets", {})
    group_map = [
        ("nasdaq100", presets.get("cn_etf_nasdaq100", {}).get("symbols", [])),
        ("sp500", presets.get("cn_etf_sp500", {}).get("symbols", [])),
        ("global_others", presets.get("cn_etf_others", {}).get("symbols", [])),
    ]
    rows: list[list[str]] = []
    for group_name, symbols in group_map:
        for item in symbols:
            code = str(item.get("symbol", "")).strip()
            name = str(item.get("name", "")).strip()
            fee_info = funds_fees.get(code, {})
            mgmt = str(fee_info.get("mgmt_fee", ""))
            custody = str(fee_info.get("custody_fee", ""))
            m_num = _parse_pct(mgmt)
            c_num = _parse_pct(custody)
            total = f"{m_num + c_num:.2f}%" if m_num is not None and c_num is not None else ""
            annual_10k = f"{(m_num + c_num) * 100:.0f}" if m_num is not None and c_num is not None else ""
            rows.append([
                group_name,
                code,
                name,
                mgmt,
                custody,
                total,
                annual_10k,
                str(fee_info.get("verified_date") or updated),
                str(fee_info.get("source") or default_source),
            ])
    return rows


def iter_qdii_csv_rows() -> list[list[str]]:
    """Build normalized rows from the cached QDII fund snapshot."""
    doc = _load_json_safe(_DATA_DIR / "qdii_funds.json")
    groups = doc.get("groups", {})
    updated = str(doc.get("updated_at", ""))[:10]
    rows: list[list[str]] = []
    for group_key in ("nasdaq100", "sp500", "active_qdii"):
        for item in groups.get(group_key, []):
            rows.append([
                str(item.get("index") or group_key),
                str(item.get("code", "")),
                str(item.get("name", "")),
                str(item.get("share_class", "")),
                str(item.get("company", "")),
                str(item.get("purchase_status", "")),
                str(item.get("discounted_rate", "")),
                str(item.get("source_rate", "")),
                str(item.get("nav", "")),
                str(item.get("nav_date") or updated),
                "" if item.get("return_1y_pct") is None else str(item.get("return_1y_pct")),
                "" if item.get("return_3y_pct") is None else str(item.get("return_3y_pct")),
                str(item.get("source_url", "")),
            ])
    return rows


def build_etf_market_ssr_rows(lang: str) -> str:
    """Render initial SSR <tr> rows for /etf-market so crawlers see real ETF fees."""
    rows = [r for r in iter_etf_fee_csv_rows() if r[0] == "nasdaq100"]
    if not rows:
        return ""
    html_rows: list[str] = []
    for _, code, name, mgmt, custody, total, annual_10k, _, _ in rows:
        badge_cls = "etf-badge-sh" if code.startswith("5") else "etf-badge-sz"
        fee_cny = f"¥{annual_10k}" if annual_10k else "—"
        html_rows.append(
            "<tr>"
            f'<td><span class="{badge_cls}">{escape(code)}</span></td>'
            f"<td>{escape(name)}</td>"
            '<td class="etf-num">--</td>'
            '<td class="etf-num">--</td>'
            '<td class="etf-num">--</td>'
            f'<td class="etf-num">{escape(mgmt or "—")}</td>'
            f'<td class="etf-num">{escape(custody or "—")}</td>'
            f'<td class="etf-num">{escape(total or "—")}</td>'
            f'<td class="etf-num">{escape(fee_cny)}</td>'
            '<td class="etf-num">--</td>'
            '<td class="etf-num">--</td>'
            '<td class="etf-num">--</td>'
            '<td class="etf-num">--</td>'
            '<td class="etf-num">--</td>'
            "</tr>"
        )
    return "".join(html_rows)


def build_qdii_ssr_rows(lang: str) -> str:
    """Render initial SSR <tr> rows for /qdii-funds from cached snapshot."""
    doc = _load_json_safe(_DATA_DIR / "qdii_funds.json")
    funds = doc.get("groups", {}).get("nasdaq100", [])[:15]
    if not funds:
        return ""
    idx_label = "Nasdaq-100" if lang == "en" else ("納指100" if lang == "zh-TW" else "纳指100")

    def fmt_pct(val: float | int | None) -> str:
        if val is None:
            return "—"
        num = float(val)
        return f"{'+' if num > 0 else ''}{num:.2f}%"

    def fmt_scale(val: float | int | None) -> str:
        if val is None:
            return "—"
        return f"{float(val) / 1e8:.2f}亿" if lang != "en" else f"¥{float(val) / 1e8:.2f}B"

    html_rows: list[str] = []
    for item in funds:
        code = str(item.get("code", ""))
        name = str(item.get("name", ""))
        share_class = str(item.get("share_class", "—"))
        fund_type = str(item.get("fund_type", "—"))
        company = str(item.get("company", "—"))
        scale = fmt_scale(item.get("fund_scale"))
        manager = str(item.get("fund_manager", "—"))
        status = str(item.get("purchase_status", "—"))
        daily_limit = "—" if item.get("daily_limit") is None else f"{float(item['daily_limit']):.0f}"
        min_purchase = "—" if item.get("min_purchase") is None else f"{float(item['min_purchase']):.0f}"
        sub_fee = str(item.get("discounted_rate") or "—")
        orig_fee = str(item.get("source_rate") or "—")
        nav_date = str(item.get("nav_date") or "—")
        redeem = str(item.get("redeem_status") or "—")
        html_rows.append(
            "<tr>"
            f"<td>{escape(idx_label)}</td>"
            f"<td>{escape(code)}</td>"
            f"<td>{escape(name)}</td>"
            f"<td>{escape(share_class)}</td>"
            f"<td>{escape(fund_type)}</td>"
            f"<td>{escape(company)}</td>"
            f'<td class="qdii-num">{escape(scale)}</td>'
            f"<td>{escape(manager)}</td>"
            "<td>—</td>"
            f"<td>{escape(status)}</td>"
            f'<td class="qdii-num">{escape(daily_limit)}</td>'
            f'<td class="qdii-num">{escape(min_purchase)}</td>'
            f'<td class="qdii-num">{escape(sub_fee)}</td>'
            f'<td class="qdii-num">{escape(orig_fee)}</td>'
            f'<td class="qdii-num">{escape(fmt_pct(item.get("daily_return_pct")))}</td>'
            f'<td class="qdii-num">{escape(fmt_pct(item.get("return_1m_pct")))}</td>'
            f'<td class="qdii-num">{escape(fmt_pct(item.get("return_3m_pct")))}</td>'
            f'<td class="qdii-num">{escape(fmt_pct(item.get("return_6m_pct")))}</td>'
            f'<td class="qdii-num">{escape(fmt_pct(item.get("return_1y_pct")))}</td>'
            f'<td class="qdii-num">{escape(fmt_pct(item.get("return_3y_pct")))}</td>'
            f'<td class="qdii-num">{escape(fmt_pct(item.get("return_since_inception_pct")))}</td>'
            f"<td>{escape(nav_date)}</td>"
            f"<td>{escape(redeem)}</td>"
            "</tr>"
        )
    return "".join(html_rows)


def build_qqq_calculator_context_html(lang: str, prefix: str) -> str:
    """Render a differentiated SSR context block for /tools/qqq-return-calculator."""
    if lang == "en":
        return (
            '<section class="qqq-calc-context" aria-label="QQQ Return Calculator Overview">'
            '<p class="qqq-calc-context-title">QQQ Historical Return &amp; DCA Methodology</p>'
            "<ul>"
            "<li>Tracks Invesco QQQ Trust (Nasdaq-100 ETF) using split- and dividend-adjusted daily closes back to 1999.</li>"
            "<li>Supports Lump Sum, Daily/Weekly/Monthly DCA, and Value Cost Averaging (VCA) with money-weighted annualized return (XIRR).</li>"
            "<li>Compare QQQ against QQQM (lower 0.15% fee), SPY, VOO, or TQQQ (3x daily leveraged) directly in the comparison tab.</li>"
            "</ul>"
            '<div class="qqq-calc-context-links">'
            f'<a href="{escape(prefix)}/assets/QQQ">QQQ Historical Returns &amp; Drawdowns</a>'
            f'<a href="{escape(prefix)}/knowledge/nasdaq-etf-guide">QQQ vs QQQM Guide</a>'
            f'<a href="{escape(prefix)}/us-etf/qqqm">QQQM Top Holdings</a>'
            "</div>"
            "</section>"
        )
    if lang == "zh-TW":
        return (
            '<section class="qqq-calc-context" aria-label="QQQ 收益計算器說明">'
            '<p class="qqq-calc-context-title">QQQ 歷史收益與定投回測口徑說明</p>'
            "<ul>"
            "<li>基於 Invesco QQQ Trust（納斯達克 100 ETF）自 1999 年以來的日線復權收盤價計算，已反映拆股與分紅再投入。</li>"
            "<li>支援一次性買入、按日/按週/按月定投（DCA）、價值平均策略（VCA）及資金加權年化收益率測算。</li>"
            "<li>可在回測對比中將 QQQ 與 QQQM（0.15% 更低費率）、SPY、VOO 或 3 倍槓桿 TQQQ 同圖對比。</li>"
            "</ul>"
            '<div class="qqq-calc-context-links">'
            f'<a href="{escape(prefix)}/assets/QQQ">QQQ 歷年收益與回撤資料</a>'
            f'<a href="{escape(prefix)}/knowledge/nasdaq-etf-guide">QQQ 與 QQQM 對比指南</a>'
            f'<a href="{escape(prefix)}/us-etf/qqqm">QQQM 前十大持倉</a>'
            "</div>"
            "</section>"
        )
    return (
        '<section class="qqq-calc-context" aria-label="QQQ 收益计算器说明">'
        '<p class="qqq-calc-context-title">QQQ 历史收益与定投回测口径说明</p>'
        "<ul>"
        "<li>基于 Invesco QQQ Trust（纳斯达克 100 ETF）自 1999 年以来的日线复权收盘价计算，已反映拆股与分红再投入。</li>"
        "<li>支持一次性买入、按日/按周/按月定投（DCA）、价值平均策略（VCA）及资金加权年化收益率测算。</li>"
        "<li>可在回测对比中将 QQQ 与 QQQM（0.15% 更低费率）、SPY、VOO 或 3 倍杠杆 TQQQ 同图对比。</li>"
        "</ul>"
        '<div class="qqq-calc-context-links">'
        f'<a href="{escape(prefix)}/assets/QQQ">QQQ 历年收益与回撤数据</a>'
        f'<a href="{escape(prefix)}/knowledge/nasdaq-etf-guide">QQQ 与 QQQM 对比指南</a>'
        f'<a href="{escape(prefix)}/us-etf/qqqm">QQQM 前十大持仓</a>'
        "</div>"
        "</section>"
    )
