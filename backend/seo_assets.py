"""Server-rendered SEO/GEO core asset landing pages (/assets and /assets/<slug>)."""

from datetime import datetime, timezone
from html import escape
import json
from pathlib import Path

from seo_data import iter_etf_fee_csv_rows
from service.price_change.calculations import _compute_yearly_returns
from service.price_change.price_change_service import (
    _compute_yearly_drawdowns,
    _detail_all_time_return,
    _detail_drawdown_summary,
    _detail_period_return,
    _detail_price_points,
    _get_cached_daily_series,
)

CORE_SEO_ASSETS = [
    # US ETFs
    {
        "slug": "SPY",
        "symbol": "SPY",
        "asset_type": "stock",
        "category": "US ETF",
        "exchange": "NYSE Arca",
        "currency": "USD",
        "inception_year": 1993,
        "benchmark": "S&P 500 Index",
        "names": {
            "zh-CN": "SPY 标普500 ETF (SPDR S&P 500 ETF Trust)",
            "zh-TW": "SPY 標普500 ETF (SPDR S&P 500 ETF Trust)",
            "en": "SPY — SPDR S&P 500 ETF Trust",
        },
        "summaries": {
            "zh-CN": "全球历史最悠久、流动性最高的标普500指数 ETF，追踪美国 500 家核心大盘上市公司。",
            "zh-TW": "全球歷史最悠久、流動性最高的標普500指數 ETF，追蹤美國 500 家核心大盤上市公司。",
            "en": "The oldest and most liquid S&P 500 ETF, tracking 500 leading large-cap US companies.",
        },
        "key_facts": {
            "zh-CN": [
                "1993 年 1 月上市，拥有超过 30 年完整日线与周期复权收益历史。",
                "历史上最大峰谷回撤为 2007–2009 年金融危机期间的 -56.47%。",
                "适合作为美股核心大盘基准与跨资产定投回测对照组。",
            ],
            "zh-TW": [
                "1993 年 1 月上市，擁有超過 30 年完整日線與週期復權收益歷史。",
                "歷史上最大峰谷回撤為 2007–2009 年金融危機期間的 -56.47%。",
                "適合作為美股核心大盤基準與跨資產定投回測對照組。",
            ],
            "en": [
                "Launched in January 1993 with over three decades of daily total-return history.",
                "Deepest historical peak-to-trough drawdown was -56.47% during the 2007–2009 financial crisis.",
                "Widely used as the core US large-cap equity benchmark and DCA baseline.",
            ],
        },
        "related_articles": ["/knowledge/spy-volatility-history", "/knowledge/core-etf-guide", "/knowledge/vix-vxn-investing-signal"],
    },
    {
        "slug": "VOO",
        "symbol": "VOO",
        "asset_type": "stock",
        "category": "US ETF",
        "exchange": "NYSE Arca",
        "currency": "USD",
        "inception_year": 2010,
        "benchmark": "S&P 500 Index",
        "names": {
            "zh-CN": "VOO 先锋标普500 ETF (Vanguard S&P 500 ETF)",
            "zh-TW": "VOO 先鋒標普500 ETF (Vanguard S&P 500 ETF)",
            "en": "VOO — Vanguard S&P 500 ETF",
        },
        "summaries": {
            "zh-CN": "先锋领航发行的低费率标普500 ETF，以 0.03% 费率适合长期定投和买入持有。",
            "zh-TW": "先鋒領航發行的低費率標普500 ETF，以 0.03% 費率適合長期定投和買入持有。",
            "en": "Vanguard's ultra-low-cost S&P 500 ETF (0.03% expense ratio) built for long-term indexing.",
        },
        "key_facts": {
            "zh-CN": [
                "与 SPY 追踪相同的标普500指数，但管理费低至 0.03%。",
                "长期定投和分红再投入下的累计收益通常略优于高费率同类产品。",
            ],
            "zh-TW": [
                "與 SPY 追蹤相同的標普500指數，但管理費低至 0.03%。",
                "長期定投和分紅再投入下的累計收益通常略優於高費率同類產品。",
            ],
            "en": [
                "Tracks the same S&P 500 Index as SPY with a 0.03% annual expense ratio.",
                "Preferred by buy-and-hold and recurring DCA investors minimizing fee drag.",
            ],
        },
        "related_articles": ["/knowledge/core-etf-guide", "/knowledge/value-investing"],
    },
    {
        "slug": "QQQ",
        "symbol": "QQQ",
        "asset_type": "stock",
        "category": "US ETF",
        "exchange": "NASDAQ",
        "currency": "USD",
        "inception_year": 1999,
        "benchmark": "Nasdaq-100 Index",
        "names": {
            "zh-CN": "QQQ 纳斯达克100 ETF (Invesco QQQ Trust)",
            "zh-TW": "QQQ 納斯達克100 ETF (Invesco QQQ Trust)",
            "en": "QQQ — Invesco QQQ Trust (Nasdaq-100 ETF)",
        },
        "summaries": {
            "zh-CN": "追踪纳斯达克交易所市值前 100 名非金融科技与成长龙头公司的旗舰 ETF。",
            "zh-TW": "追蹤納斯達克交易所市值前 100 名非金融科技與成長龍頭公司的旗艦 ETF。",
            "en": "Flagship ETF tracking the 100 largest non-financial companies listed on Nasdaq.",
        },
        "key_facts": {
            "zh-CN": [
                "1999 年成立，完整经历科网泡沫、2008 危机、2020 疫情与 2023–2025 AI 周期。",
                "科技与半导体权重高，长期弹性强于标普500，但回撤幅度也更显著。",
            ],
            "zh-TW": [
                "1999 年成立，完整經歷科網泡沫、2008 危機、2020 疫情與 2023–2025 AI 週期。",
                "科技與半導體權重高，長期彈性強於標普500，但回撤幅度也更顯著。",
            ],
            "en": [
                "Launched in 1999 across the dot-com bust, 2008 crisis, 2020 shock, and AI cycle.",
                "Heavy technology exposure drives higher long-term upside alongside deeper drawdowns than SPY.",
            ],
        },
        "related_articles": ["/knowledge/nasdaq-etf-guide", "/us-etf/qqqm", "/knowledge/vix-vxn-investing-signal"],
    },
    {
        "slug": "QQQM",
        "symbol": "QQQM",
        "asset_type": "stock",
        "category": "US ETF",
        "exchange": "NASDAQ",
        "currency": "USD",
        "inception_year": 2020,
        "benchmark": "Nasdaq-100 Index",
        "names": {
            "zh-CN": "QQQM 纳指100低费率 ETF (Invesco NASDAQ 100 ETF)",
            "zh-TW": "QQQM 納指100低費率 ETF (Invesco NASDAQ 100 ETF)",
            "en": "QQQM — Invesco NASDAQ 100 ETF",
        },
        "summaries": {
            "zh-CN": "Invesco 面向长期投资者推出的低费率纳斯达克100 ETF，费率 0.15% 低于 QQQ 的 0.20%。",
            "zh-TW": "Invesco 面向長期投資者推出的低費率納斯達克100 ETF，費率 0.15% 低於 QQQ 的 0.20%。",
            "en": "Invesco's lower-fee (0.15%) Nasdaq-100 ETF designed for buy-and-hold investors.",
        },
        "key_facts": {
            "zh-CN": [
                "成分股与 QQQ 完全一致，管理费更低且单股价格更亲民。",
                "本站提供 QQQM 前十大持仓快照与行业配置数据集下载。",
            ],
            "zh-TW": [
                "成分股與 QQQ 完全一致，管理費更低且單股價格更親民。",
                "本站提供 QQQM 前十大持倉快照與行業配置資料集下載。",
            ],
            "en": [
                "Mirrors QQQ's Nasdaq-100 holdings with a lower 0.15% expense ratio and smaller share price.",
                "Includes a dated top-10 holdings CSV dataset on GlobalAssetHistory.",
            ],
        },
        "related_articles": ["/us-etf/qqqm", "/knowledge/nasdaq-etf-guide"],
    },
    {
        "slug": "TQQQ",
        "symbol": "TQQQ",
        "asset_type": "stock",
        "category": "US ETF",
        "exchange": "NASDAQ",
        "currency": "USD",
        "inception_year": 2010,
        "benchmark": "3x Daily Nasdaq-100 Index",
        "names": {
            "zh-CN": "TQQQ 纳指100三倍做多 ETF (ProShares UltraPro QQQ)",
            "zh-TW": "TQQQ 納指100三倍做多 ETF (ProShares UltraPro QQQ)",
            "en": "TQQQ — ProShares UltraPro QQQ (3x Leveraged)",
        },
        "summaries": {
            "zh-CN": "追求纳斯达克100指数单日 3 倍收益的杠杆 ETF，单边牛市弹性极高但熊市与震荡损耗显著。",
            "zh-TW": "追求納斯達克100指數單日 3 倍收益的槓桿 ETF，單邊牛市彈性極高但熊市與震盪損耗顯著。",
            "en": "Daily 3x leveraged Nasdaq-100 ETF with amplified upside and severe drawdown/volatility decay.",
        },
        "key_facts": {
            "zh-CN": [
                "杠杆按每日再平衡，长期收益率不等于标的指数同期涨幅的 3 倍。",
                "2022 年单年暴跌超过 79%，是研究杠杆回撤与定投风险的经典样本。",
            ],
            "zh-TW": [
                "槓桿按每日再平衡，長期收益率不等於標的指數同期漲幅的 3 倍。",
                "2022 年單年暴跌超過 79%，是研究槓桿回撤與定投風險的經典樣本。",
            ],
            "en": [
                "Resets 3x leverage daily; multi-year returns diverge from 3x Nasdaq-100 due to compounding.",
                "Historical adjusted daily prices CSV is publicly downloadable on this site.",
            ],
        },
        "related_articles": ["/us-etf/tqqq/historical-prices", "/knowledge/nasdaq-etf-guide"],
    },
    {
        "slug": "SSO",
        "symbol": "SSO",
        "asset_type": "stock",
        "category": "US ETF",
        "exchange": "NYSE Arca",
        "currency": "USD",
        "inception_year": 2006,
        "benchmark": "2x Daily S&P 500 Index",
        "names": {
            "zh-CN": "SSO 标普500每日两倍做多 ETF (ProShares Ultra S&P500)",
            "zh-TW": "SSO 標普500每日兩倍做多 ETF (ProShares Ultra S&P500)",
            "en": "SSO — ProShares Ultra S&P500 (2x Leveraged)",
        },
        "summaries": {
            "zh-CN": "追踪标普500指数单日 2 倍表现的杠杆 ETF，常用于对比温和杠杆与无杠杆长期风险收益。",
            "zh-TW": "追蹤標普500指數單日 2 倍表現的槓桿 ETF，常用於對比溫和槓桿與無槓桿長期風險收益。",
            "en": "Daily 2x leveraged S&P 500 ETF often studied in moderate-leverage portfolio research.",
        },
        "key_facts": {
            "zh-CN": [
                "2006 年上市，涵盖 2008 金融危机在内的完整杠杆损耗样本。",
                "适合在回测工具中对比 1x (SPY)、2x (SSO) 与 3x (UPRO) 的回撤差异。",
            ],
            "zh-TW": [
                "2006 年上市，涵蓋 2008 金融危機在內的完整槓桿損耗樣本。",
                "適合在回測工具中對比 1x (SPY)、2x (SSO) 與 3x (UPRO) 的回撤差異。",
            ],
            "en": [
                "Launched in 2006, capturing the full 2008 financial crisis under 2x daily leverage.",
                "Useful benchmark against 1x SPY and 3x UPRO in historical backtests.",
            ],
        },
        "related_articles": ["/knowledge/core-etf-guide", "/knowledge/spy-volatility-history"],
    },
    {
        "slug": "UPRO",
        "symbol": "UPRO",
        "asset_type": "stock",
        "category": "US ETF",
        "exchange": "NYSE Arca",
        "currency": "USD",
        "inception_year": 2009,
        "benchmark": "3x Daily S&P 500 Index",
        "names": {
            "zh-CN": "UPRO 标普500每日三倍做多 ETF (ProShares UltraPro S&P500)",
            "zh-TW": "UPRO 標普500每日三倍做多 ETF (ProShares UltraPro S&P500)",
            "en": "UPRO — ProShares UltraPro S&P500 (3x Leveraged)",
        },
        "summaries": {
            "zh-CN": "追求标普500指数单日 3 倍表现的杠杆 ETF，波动率与最大回撤均远高于 SPY。",
            "zh-TW": "追求標普500指數單日 3 倍表現的槓桿 ETF，波動率與最大回撤均遠高於 SPY。",
            "en": "Daily 3x leveraged S&P 500 ETF amplifying both bull-market compounding and crisis drawdowns.",
        },
        "key_facts": {
            "zh-CN": [
                "2009 年上市，在震荡加息年份回撤远超标普500本身。",
                "适合结合再平衡组合与定投工具做压力测试。",
            ],
            "zh-TW": [
                "2009 年上市，在震盪加息年份回撤遠超標普500本身。",
                "適合結合再平衡組合與定投工具做壓力測試。",
            ],
            "en": [
                "Launched in 2009; subject to sharp drawdowns during tightening and volatile regimes.",
                "Supports historical stress testing with DCA and portfolio rebalancing.",
            ],
        },
        "related_articles": ["/knowledge/core-etf-guide", "/knowledge/spy-volatility-history"],
    },
    {
        "slug": "VGT",
        "symbol": "VGT",
        "asset_type": "stock",
        "category": "US ETF",
        "exchange": "NYSE Arca",
        "currency": "USD",
        "inception_year": 2004,
        "benchmark": "MSCI US Investable Market Information Technology 25/50",
        "names": {
            "zh-CN": "VGT 先锋信息技术 ETF (Vanguard Information Technology ETF)",
            "zh-TW": "VGT 先鋒資訊科技 ETF (Vanguard Information Technology ETF)",
            "en": "VGT — Vanguard Information Technology ETF",
        },
        "summaries": {
            "zh-CN": "聚焦美国信息技术板块的纯科技 ETF，苹果、微软与英伟达等软件与半导体龙头权重突出。",
            "zh-TW": "聚焦美國資訊科技板塊的純科技 ETF，蘋果、微軟與輝達等軟體與半導體龍頭權重突出。",
            "en": "Pure-play US information technology sector ETF weighted heavily toward Apple, Microsoft, and NVIDIA.",
        },
        "key_facts": {
            "zh-CN": [
                "费率仅 0.10%，比 QQQ 更纯粹聚焦 IT 板块。",
                "过去十余年长期年化收益领先宽基，但行业集中度更高。",
            ],
            "zh-TW": [
                "費率僅 0.10%，比 QQQ 更純粹聚焦 IT 板塊。",
                "過去十餘年長期年化收益領先寬基，但行業集中度更高。",
            ],
            "en": [
                "Charges a 0.10% fee with concentrated exposure to software, hardware, and semiconductors.",
                "Outperformed broad indices over the past decade with higher sector concentration risk.",
            ],
        },
        "related_articles": ["/knowledge/core-etf-guide"],
    },
    {
        "slug": "SMH",
        "symbol": "SMH",
        "asset_type": "stock",
        "category": "US ETF",
        "exchange": "NASDAQ",
        "currency": "USD",
        "inception_year": 2011,
        "benchmark": "MVIS US Listed Semiconductor 25 Index",
        "names": {
            "zh-CN": "SMH 半导体 ETF (VanEck Semiconductor ETF)",
            "zh-TW": "SMH 半導體 ETF (VanEck Semiconductor ETF)",
            "en": "SMH — VanEck Semiconductor ETF",
        },
        "summaries": {
            "zh-CN": "追踪全球在美上市半导体龙头（英伟达、台积电、博通、ASML 等）的高弹性行业 ETF。",
            "zh-TW": "追蹤全球在美上市半導體龍頭（輝達、台積電、博通、ASML 等）的高彈性行業 ETF。",
            "en": "Concentrated ETF tracking top US-listed global semiconductor leaders including NVDA, TSM, and ASML.",
        },
        "key_facts": {
            "zh-CN": [
                "包含非美注册但美股上市的台积电（TSM）、ASML 等关键产业链龙头。",
                "景气周期波动大，牛市爆发力与下行回撤均显著高于大盘。",
            ],
            "zh-TW": [
                "包含非美註冊但美股上市的台積電（TSM）、ASML 等關鍵產業鏈龍頭。",
                "景氣週期波動大，牛市爆發力與下行回撤均顯著高於大盤。",
            ],
            "en": [
                "Includes US-listed foundry and lithography leaders such as TSM and ASML.",
                "Highly cyclical with strong AI/capex tailwinds and deep semiconductor down-cycles.",
            ],
        },
        "related_articles": ["/knowledge/core-etf-guide", "/us-etf/dram"],
    },
    # US Mega-Cap Stocks
    {
        "slug": "NVDA",
        "symbol": "NVDA",
        "asset_type": "stock",
        "category": "US Stock",
        "exchange": "NASDAQ",
        "currency": "USD",
        "inception_year": 1999,
        "benchmark": "NASDAQ / S&P 500 Component",
        "names": {
            "zh-CN": "NVDA 英伟达 (NVIDIA Corporation)",
            "zh-TW": "NVDA 輝達 (NVIDIA Corporation)",
            "en": "NVDA — NVIDIA Corporation",
        },
        "summaries": {
            "zh-CN": "全球 AI 计算与 GPU 基础设施核心龙头，也是标普500与纳指100权重最大的科技公司之一。",
            "zh-TW": "全球 AI 計算與 GPU 基礎設施核心龍頭，也是標普500與納指100權重最大的科技公司之一。",
            "en": "Global leader in accelerated computing and AI GPUs, and a top weight in SPY and QQQ.",
        },
        "key_facts": {
            "zh-CN": [
                "历史累计涨幅惊人，但也曾多次经历 50%–80% 的深度周期回撤。",
                "适合结合估值历史（PE/PB/ROE）与定投工具评估波动承受力。",
            ],
            "zh-TW": [
                "歷史累計漲幅驚人，但也曾多次經歷 50%–80% 的深度週期回撤。",
                "適合結合估值歷史（PE/PB/ROE）與定投工具評估波動承受力。",
            ],
            "en": [
                "Delivered extraordinary multi-decade compounding punctuated by 50%–80% cycle drawdowns.",
                "Inspect historical PE/PB/ROE alongside annual returns and crash statistics.",
            ],
        },
        "related_articles": ["/us-etf/qqqm", "/knowledge/core-etf-guide"],
    },
    {
        "slug": "AAPL",
        "symbol": "AAPL",
        "asset_type": "stock",
        "category": "US Stock",
        "exchange": "NASDAQ",
        "currency": "USD",
        "inception_year": 1980,
        "benchmark": "NASDAQ / S&P 500 Component",
        "names": {
            "zh-CN": "AAPL 苹果 (Apple Inc.)",
            "zh-TW": "AAPL 蘋果 (Apple Inc.)",
            "en": "AAPL — Apple Inc.",
        },
        "summaries": {
            "zh-CN": "全球消费电子与服务生态巨头，具备长期稳定现金流、回购与核心指数高权重属性。",
            "zh-TW": "全球消費電子與服務生態巨頭，具備長期穩定現金流、回購與核心指數高權重屬性。",
            "en": "Global consumer hardware and services leader with durable cash flows and capital returns.",
        },
        "key_facts": {
            "zh-CN": [
                "拥有超过 40 年公开交易日线记录，适合观察超级蓝筹的长期复利效应。",
                "可在本站查看历年税后综合收益、股息与基本面估值分位数。",
            ],
            "zh-TW": [
                "擁有超過 40 年公開交易日線記錄，適合觀察超級藍籌的長期複利效應。",
                "可在本站檢視歷年稅後綜合收益、股息與基本面估值分位數。",
            ],
            "en": [
                "Over four decades of public daily history illustrating long-term mega-cap compounding.",
                "Supports after-tax dividend-reinvested return comparisons and historical valuation percentiles.",
            ],
        },
        "related_articles": ["/knowledge/value-investing", "/us-etf/qqqm"],
    },
    {
        "slug": "MSFT",
        "symbol": "MSFT",
        "asset_type": "stock",
        "category": "US Stock",
        "exchange": "NASDAQ",
        "currency": "USD",
        "inception_year": 1986,
        "benchmark": "NASDAQ / S&P 500 Component",
        "names": {
            "zh-CN": "MSFT 微软 (Microsoft Corporation)",
            "zh-TW": "MSFT 微軟 (Microsoft Corporation)",
            "en": "MSFT — Microsoft Corporation",
        },
        "summaries": {
            "zh-CN": "企业级软件、Azure 云计算与 AI 平台龙头，横跨多个科技周期的长期复合增长标的。",
            "zh-TW": "企業級軟體、Azure 雲計算與 AI 平臺龍頭，橫跨多個科技週期的長期複合增長標的。",
            "en": "Enterprise software, Azure cloud, and AI platform leader spanning nearly 40 years of public markets.",
        },
        "key_facts": {
            "zh-CN": [
                "1986 年上市，曾在 2000 年后经历长达十余年的估值消化期，随后云计算重拾高增长。",
                "是研究“好公司+估值消化”的典型价值与成长案例。",
            ],
            "zh-TW": [
                "1986 年上市，曾在 2000 年後經歷長達十餘年的估值消化期，隨後雲計算重拾高增長。",
                "是研究「好公司+估值消化」的典型價值與成長案例。",
            ],
            "en": [
                "Public since 1986; spent a decade digesting 2000 bubble multiples before cloud-led re-rating.",
                "Key case study on quality businesses, valuation compression, and long-term holding.",
            ],
        },
        "related_articles": ["/knowledge/value-investing", "/us-etf/qqqm"],
    },
    {
        "slug": "GOOGL",
        "symbol": "GOOGL",
        "asset_type": "stock",
        "category": "US Stock",
        "exchange": "NASDAQ",
        "currency": "USD",
        "inception_year": 2004,
        "benchmark": "NASDAQ / S&P 500 Component",
        "names": {
            "zh-CN": "GOOGL 谷歌 (Alphabet Inc. Class A)",
            "zh-TW": "GOOGL 谷歌 (Alphabet Inc. Class A)",
            "en": "GOOGL — Alphabet Inc. (Google)",
        },
        "summaries": {
            "zh-CN": "搜索广告、YouTube、Google Cloud 与 AI 研究巨头 Alphabet 的 A 类普通股。",
            "zh-TW": "搜尋廣告、YouTube、Google Cloud 與 AI 研究巨頭 Alphabet 的 A 類普通股。",
            "en": "Parent of Google Search, YouTube, Google Cloud, and DeepMind AI.",
        },
        "key_facts": {
            "zh-CN": [
                "2004 年 IPO 以来长期 ROE 与现金流表现稳健，历史 PE 中位数清晰。",
                "可结合股票详情页查看历史估值分位数与年度回撤表现。",
            ],
            "zh-TW": [
                "2004 年 IPO 以來長期 ROE 與現金流表現穩健，歷史 PE 中位數清晰。",
                "可結合股票詳情頁檢視歷史估值分位數與年度回撤表現。",
            ],
            "en": [
                "Consistent profitability and cash generation since its 2004 IPO.",
                "Review historical PE/PB/ROE bands and annual drawdown recovery on GlobalAssetHistory.",
            ],
        },
        "related_articles": ["/knowledge/value-investing", "/us-etf/qqqm"],
    },
    {
        "slug": "AMZN",
        "symbol": "AMZN",
        "asset_type": "stock",
        "category": "US Stock",
        "exchange": "NASDAQ",
        "currency": "USD",
        "inception_year": 1997,
        "benchmark": "NASDAQ / S&P 500 Component",
        "names": {
            "zh-CN": "AMZN 亚马逊 (Amazon.com, Inc.)",
            "zh-TW": "AMZN 亞馬遜 (Amazon.com, Inc.)",
            "en": "AMZN — Amazon.com, Inc.",
        },
        "summaries": {
            "zh-CN": "全球电商履约网络与 AWS 云计算龙头，历史上曾穿越科网泡沫超 90% 回撤。",
            "zh-TW": "全球電商履約網路與 AWS 雲計算龍頭，歷史上曾穿越科網泡沫超 90% 回撤。",
            "en": "Global e-commerce and AWS cloud leader that survived a >90% dot-com crash to compound massively.",
        },
        "key_facts": {
            "zh-CN": [
                "1997 年上市，科网泡沫期间最大回撤超过 90%，随后凭借零售飞轮与 AWS 实现百倍级回报。",
                "适合用暴跌统计工具观察极端回撤与恢复路径。",
            ],
            "zh-TW": [
                "1997 年上市，科網泡沫期間最大回撤超過 90%，隨後憑藉零售飛輪與 AWS 實現百倍級回報。",
                "適合用暴跌統計工具觀察極端回撤與恢復路徑。",
            ],
            "en": [
                "Listed in 1997; weathered a >90% drawdown in 2000–2001 before compounding via AWS and Prime.",
                "Classic benchmark for crash recovery duration and multi-decade holding.",
            ],
        },
        "related_articles": ["/knowledge/value-investing", "/us-etf/qqqm"],
    },
    {
        "slug": "META",
        "symbol": "META",
        "asset_type": "stock",
        "category": "US Stock",
        "exchange": "NASDAQ",
        "currency": "USD",
        "inception_year": 2012,
        "benchmark": "NASDAQ / S&P 500 Component",
        "names": {
            "zh-CN": "META Meta Platforms (原 Facebook)",
            "zh-TW": "META Meta Platforms (原 Facebook)",
            "en": "META — Meta Platforms, Inc.",
        },
        "summaries": {
            "zh-CN": "全球社交广告与开源 AI 模型核心平台，2022 年深度回撤后实现强力盈利修复。",
            "zh-TW": "全球社交廣告與開源 AI 模型核心平臺，2022 年深度回撤後實現強力盈利修復。",
            "en": "Global social advertising and AI platform known for its dramatic 2022 drawdown and 2023–2024 recovery.",
        },
        "key_facts": {
            "zh-CN": [
                "2022 年最大回撤超过 75%，2023–2024 年凭借效率年与 AI 广告投放迅速收复并创新高。",
                "适合作为左侧加仓与盈利反转研究的经典标的。",
            ],
            "zh-TW": [
                "2022 年最大回撤超過 75%，2023–2024 年憑藉效率年與 AI 廣告投放迅速收復並創新高。",
                "適合作為左側加倉與盈利反轉研究的經典標的。",
            ],
            "en": [
                "Dropped over 75% peak-to-trough in 2022 before surging back to new highs on margin discipline.",
                "Demonstrates both mega-cap single-stock risk and DCA recovery dynamics.",
            ],
        },
        "related_articles": ["/us-etf/qqqm"],
    },
    {
        "slug": "TSLA",
        "symbol": "TSLA",
        "asset_type": "stock",
        "category": "US Stock",
        "exchange": "NASDAQ",
        "currency": "USD",
        "inception_year": 2010,
        "benchmark": "NASDAQ / S&P 500 Component",
        "names": {
            "zh-CN": "TSLA 特斯拉 (Tesla, Inc.)",
            "zh-TW": "TSLA 特斯拉 (Tesla, Inc.)",
            "en": "TSLA — Tesla, Inc.",
        },
        "summaries": {
            "zh-CN": "电动车、储能系统与自动驾驶龙头，以极高年化波动率与大幅年度涨跌分化著称。",
            "zh-TW": "電動車、儲能系統與自動駕駛龍頭，以極高年化波動率與大幅年度漲跌分化著稱。",
            "en": "EV, energy storage, and autonomy leader known for high volatility and sharp cyclical swings.",
        },
        "key_facts": {
            "zh-CN": [
                "2010 年上市以来出现过单年翻数倍与超过 65% 的年度回撤。",
                "定投策略在超高波动资产上的表现可通过回测工具直观对比。",
            ],
            "zh-TW": [
                "2010 年上市以來出現過單年翻數倍與超過 65% 的年度回撤。",
                "定投策略在超高波動資產上的表現可透過回測工具直觀對比。",
            ],
            "en": [
                "Experienced multi-hundred-percent rally years alongside >65% drawdowns since 2010.",
                "Strong test case for comparing lump-sum timing vs. disciplined DCA.",
            ],
        },
        "related_articles": ["/us-etf/qqqm"],
    },
    # Crypto
    {
        "slug": "BTC",
        "symbol": "BTC",
        "asset_type": "crypto",
        "category": "Cryptocurrency",
        "exchange": "Global Spot (USD)",
        "currency": "USD",
        "inception_year": 2010,
        "benchmark": "Bitcoin Spot USD",
        "names": {
            "zh-CN": "BTC 比特币 (Bitcoin)",
            "zh-TW": "BTC 比特幣 (Bitcoin)",
            "en": "BTC — Bitcoin (USD)",
        },
        "summaries": {
            "zh-CN": "市值最大的去中心化数字资产，兼具四年减半周期特征与 70%–80% 级别历史周期回撤。",
            "zh-TW": "市值最大的去中心化數字資產，兼具四年減半週期特徵與 70%–80% 級別歷史週期回撤。",
            "en": "Largest decentralized digital asset, shaped by four-year halving cycles and 70%–80% drawdowns.",
        },
        "key_facts": {
            "zh-CN": [
                "数据按 Binance → OKX → CoinGecko 聚合日线计算，支持 365 天全天候年度/月度统计。",
                "跨资产组合中常与 SPY、QQQ 搭配测试低相关性再平衡效果。",
            ],
            "zh-TW": [
                "資料按 Binance → OKX → CoinGecko 聚合日線計算，支援 365 天全天候年度/月度統計。",
                "跨資產組合中常與 SPY、QQQ 搭配測試低相關性再平衡效果。",
            ],
            "en": [
                "365-day continuous market data aggregated across Binance, OKX, and CoinGecko.",
                "Frequently combined with SPY/QQQ in multi-asset rebalanced backtests.",
            ],
        },
        "related_articles": ["/knowledge/how-to-buy-us-stocks"],
    },
    {
        "slug": "ETH",
        "symbol": "ETH",
        "asset_type": "crypto",
        "category": "Cryptocurrency",
        "exchange": "Global Spot (USD)",
        "currency": "USD",
        "inception_year": 2015,
        "benchmark": "Ethereum Spot USD",
        "names": {
            "zh-CN": "ETH 以太坊 (Ethereum)",
            "zh-TW": "ETH 乙太坊 (Ethereum)",
            "en": "ETH — Ethereum (USD)",
        },
        "summaries": {
            "zh-CN": "全球最大的智能合约公链原生资产，波动率高于比特币，是观察加密周期贝塔的重要标的。",
            "zh-TW": "全球最大的智慧合約公鏈原生資產，波動率高於比特幣，是觀察加密週期貝塔的重要標的。",
            "en": "Leading smart-contract platform asset with higher historical beta and volatility than Bitcoin.",
        },
        "key_facts": {
            "zh-CN": [
                "支持查看历年涨跌幅、月度走势以及与 BTC、QQQ 的多周期回测对比。",
                "在牛熊切换阶段最大回撤常超过 80%，仓位与定投节奏管理至关重要。",
            ],
            "zh-TW": [
                "支援檢視歷年漲跌幅、月度走勢以及與 BTC、QQQ 的多週期回測對比。",
                "在牛熊切換階段最大回撤常超過 80%，倉位與定投節奏管理至關重要。",
            ],
            "en": [
                "Supports year-by-year returns, monthly breakdowns, and multi-asset backtesting vs. BTC and QQQ.",
                "Historical bear-market drawdowns have exceeded 80%, highlighting position sizing.",
            ],
        },
        "related_articles": ["/knowledge/how-to-buy-us-stocks"],
    },
    # HK & China ETFs / Indices
    {
        "slug": "0700.HK",
        "symbol": "0700.HK",
        "asset_type": "hk_stock",
        "category": "HK Stock",
        "exchange": "HKEX",
        "currency": "HKD",
        "inception_year": 2004,
        "benchmark": "Hang Seng Index Component",
        "names": {
            "zh-CN": "0700.HK 腾讯控股 (Tencent Holdings)",
            "zh-TW": "0700.HK 騰訊控股 (Tencent Holdings)",
            "en": "0700.HK — Tencent Holdings Limited",
        },
        "summaries": {
            "zh-CN": "港股核心互联网与游戏生态龙头，2004 年上市以来长期表现代表中国科技巨头周期演变。",
            "zh-TW": "港股核心網際網路與遊戲生態龍頭，2004 年上市以來長期表現代表中國科技巨頭週期演變。",
            "en": "Hong Kong-listed internet, gaming, and WeChat ecosystem leader listed since 2004.",
        },
        "key_facts": {
            "zh-CN": [
                "港股交易币种为港元（HKD），可在交叉汇率工具中结合港币/人民币走势评估实际购买力。",
                "经历了 2021–2022 年监管与宏观双重回撤后逐步修复现金流与回购。",
            ],
            "zh-TW": [
                "港股交易幣種為港元（HKD），可在交叉匯率工具中結合港幣/人民幣走勢評估實際購買力。",
                "經歷了 2021–2022 年監管與宏觀雙重回撤後逐步修復現金流與回購。",
            ],
            "en": [
                "Quoted in HKD on HKEX; evaluate FX impact alongside HKD/CNY or USD exchange rates.",
                "Long-term compounder that navigated a sharp 2021–2022 regulatory drawdown.",
            ],
        },
        "related_articles": ["/knowledge/china-sp-500-equivalent"],
    },
    {
        "slug": "9988.HK",
        "symbol": "9988.HK",
        "asset_type": "hk_stock",
        "category": "HK Stock",
        "exchange": "HKEX",
        "currency": "HKD",
        "inception_year": 2019,
        "benchmark": "Hang Seng Tech Component",
        "names": {
            "zh-CN": "9988.HK 阿里巴巴 (Alibaba Group)",
            "zh-TW": "9988.HK 阿里巴巴 (Alibaba Group)",
            "en": "9988.HK — Alibaba Group Holding Limited",
        },
        "summaries": {
            "zh-CN": "中国电商与阿里云龙头在港二次上市股份，反映恒生科技与估值均值回归特征。",
            "zh-TW": "中國電商與阿里雲龍頭在港二次上市股份，反映恆生科技與估值均值迴歸特徵。",
            "en": "Hong Kong secondary listing of Alibaba Group, tracking China e-commerce and cloud.",
        },
        "key_facts": {
            "zh-CN": [
                "2019 年港股上市，支持查询完整年度收益、最大回撤与估值历史分位。",
                "适合与 BABA 美股或恒生科技 ETF 进行横向对比。",
            ],
            "zh-TW": [
                "2019 年港股上市，支援查詢完整年度收益、最大回撤與估值歷史分位。",
                "適合與 BABA 美股或恆生科技 ETF 進行橫向對比。",
            ],
            "en": [
                "Listed in Hong Kong in 2019 with full yearly drawdown and valuation history.",
                "Comparable against US ADR and Hang Seng Tech exposures.",
            ],
        },
        "related_articles": ["/knowledge/china-sp-500-equivalent"],
    },
    {
        "slug": "513100",
        "symbol": "513100",
        "asset_type": "cn_stock",
        "category": "A-Share ETF",
        "exchange": "SSE",
        "currency": "CNY",
        "inception_year": 2013,
        "benchmark": "Nasdaq-100 Index (CNY)",
        "names": {
            "zh-CN": "513100 纳指ETF（国泰纳斯达克100）",
            "zh-TW": "513100 納指ETF（國泰納斯達克100）",
            "en": "513100 — Guotai Nasdaq-100 ETF (Shanghai)",
        },
        "summaries": {
            "zh-CN": "A 股场内成立最早、规模与成交额领先的纳斯达克100 QDII ETF（人民币计价）。",
            "zh-TW": "A 股場內成立最早、規模與成交額領先的納斯達克100 QDII ETF（人民幣計價）。",
            "en": "One of the oldest and most liquid Nasdaq-100 QDII ETFs traded on the Shanghai Stock Exchange in CNY.",
        },
        "key_facts": {
            "zh-CN": [
                "场内交易以人民币计价，隐含 USD/CNY 汇率波动与场内 QDII 额度折溢价。",
                "可在 A 股 ETF 行情页实时对比其溢价率、管理费/托管费与 30 日真实跟踪误差。",
            ],
            "zh-TW": [
                "場內交易以人民幣計價，隱含 USD/CNY 匯率波動與場內 QDII 額度折溢價。",
                "可在 A 股 ETF 行情頁實時對比其溢價率、管理費/託管費與 30 日真實跟蹤誤差。",
            ],
            "en": [
                "CNY-denominated A-share ETF embedding USD/CNY FX moves and QDII quota premiums/discounts.",
                "Compare live premium, total fees, and 30-day tracking error on the ETF Market page.",
            ],
        },
        "related_articles": ["/knowledge/nasdaq-etf-guide", "/knowledge/financial-terms"],
    },
    {
        "slug": "513300",
        "symbol": "513300",
        "asset_type": "cn_stock",
        "category": "A-Share ETF",
        "exchange": "SSE",
        "currency": "CNY",
        "inception_year": 2020,
        "benchmark": "Nasdaq-100 Index (CNY)",
        "names": {
            "zh-CN": "513300 纳斯达克ETF（华夏）",
            "zh-TW": "513300 納斯達克ETF（華夏）",
            "en": "513300 — ChinaAMC Nasdaq-100 ETF (Shanghai)",
        },
        "summaries": {
            "zh-CN": "华夏基金旗下 A 股场内纳斯达克100 ETF，场内流动性活跃，支持对比净值与溢价率。",
            "zh-TW": "華夏基金旗下 A 股場內納斯達克100 ETF，場內流動性活躍，支援對比淨值與溢價率。",
            "en": "ChinaAMC's A-share listed Nasdaq-100 ETF with active intraday liquidity and NAV tracking.",
        },
        "key_facts": {
            "zh-CN": [
                "与 513100 追踪同一纳指100指数，管理费 0.60% + 托管费 0.20%。",
                "买入前建议在 ETF 行情页核对实时折溢价率，避免高溢价追高。",
            ],
            "zh-TW": [
                "與 513100 追蹤同一納指100指數，管理費 0.60% + 託管費 0.20%。",
                "買入前建議在 ETF 行情頁核對實時折溢價率，避免高溢價追高。",
            ],
            "en": [
                "Tracks the Nasdaq-100 in CNY (0.60% management + 0.20% custody fee).",
                "Check live intraday premium vs. IOPV/NAV before trading during QDII quota crunches.",
            ],
        },
        "related_articles": ["/knowledge/nasdaq-etf-guide", "/knowledge/financial-terms"],
    },
    {
        "slug": "513500",
        "symbol": "513500",
        "asset_type": "cn_stock",
        "category": "A-Share ETF",
        "exchange": "SSE",
        "currency": "CNY",
        "inception_year": 2013,
        "benchmark": "S&P 500 Index (CNY)",
        "names": {
            "zh-CN": "513500 标普500 ETF（博时）",
            "zh-TW": "513500 標普500 ETF（博時）",
            "en": "513500 — Bosera S&P 500 ETF (Shanghai)",
        },
        "summaries": {
            "zh-CN": "A 股场内最具代表性的标普500 QDII ETF 之一，方便人民币资金直接配置美股大盘。",
            "zh-TW": "A 股場內最具代表性的標普500 QDII ETF 之一，方便人民幣資金直接配置美股大盤。",
            "en": "Flagship Shanghai-listed S&P 500 QDII ETF enabling CNY access to US large-cap equities.",
        },
        "key_facts": {
            "zh-CN": [
                "跟踪标普500总回报口径，并叠加美元/人民币汇率与场内溢价因素。",
                "适合与美股 SPY、VOO 放在回测或收益率矩阵中对比误差来源。",
            ],
            "zh-TW": [
                "追蹤標普500總回報口徑，並疊加美元/人民幣匯率與場內溢價因素。",
                "適合與美股 SPY、VOO 放在回測或收益率矩陣中對比誤差來源。",
            ],
            "en": [
                "Tracks S&P 500 in CNY, combining US equity performance with USD/CNY FX moves.",
                "Compare fee drag and tracking gap against US-listed SPY and VOO.",
            ],
        },
        "related_articles": ["/knowledge/core-etf-guide", "/knowledge/china-sp-500-equivalent"],
    },
    {
        "slug": "000300",
        "symbol": "000300",
        "asset_type": "cn_stock",
        "category": "China Index",
        "exchange": "CSI",
        "currency": "CNY",
        "inception_year": 2005,
        "benchmark": "CSI 300 Index",
        "names": {
            "zh-CN": "000300 沪深300指数 (CSI 300)",
            "zh-TW": "000300 滬深300指數 (CSI 300)",
            "en": "000300 — CSI 300 Index (China A-Shares)",
        },
        "summaries": {
            "zh-CN": "由沪深两市规模大、流动性好的 300 只代表性大盘股组成，常被称为机构语境下的“中国版标普500”。",
            "zh-TW": "由滬深兩市規模大、流動性好的 300 隻代表性大盤股組成，常被稱為機構語境下的「中國版標普500」。",
            "en": "Tracks the 300 largest and most liquid A-share stocks across Shanghai and Shenzhen.",
        },
        "key_facts": {
            "zh-CN": [
                "A 股机构基准、公募基金业绩比较和股指期货对冲的核心参考指数。",
                "可与标普500（SPY）和纳指100（QQQ）直接同框对比年度涨跌幅与最大回撤。",
            ],
            "zh-TW": [
                "A 股機構基準、公募基金業績比較和股指期貨對沖的核心參考指數。",
                "可與標普500（SPY）和納指100（QQQ）直接同框對比年度漲跌幅與最大回撤。",
            ],
            "en": [
                "Primary institutional benchmark and futures underlying for China's onshore A-share market.",
                "Read our CSI 300 vs. CSI A500 vs. SSE 50 comparison guide for S&P 500 parallels.",
            ],
        },
        "related_articles": ["/knowledge/china-sp-500-equivalent", "/knowledge/value-investing"],
    },
]

CORE_SEO_ASSETS_BY_SLUG = {item["slug"].upper(): item for item in CORE_SEO_ASSETS}


def get_seo_asset(slug: str) -> dict | None:
    return CORE_SEO_ASSETS_BY_SLUG.get((slug or "").strip().upper())


def load_cached_asset_metrics(symbol: str, asset_type: str) -> dict | None:
    """Read ONLY from existing L1/L2/L3 cache (never triggers a slow upstream fetch)."""
    series = _get_cached_daily_series(symbol, asset_type)
    if not series or series.error or not series.timestamps:
        return None
    points = _detail_price_points(series)
    if len(points) < 2:
        return None
    yearly_returns = _compute_yearly_returns(series.timestamps, series.closes)
    drawdown_rows = {
        str(row["year"]): row
        for row in _compute_yearly_drawdowns(series.timestamps, series.closes)
    }
    dd_summary = _detail_drawdown_summary(points)
    years_sorted = sorted(set(yearly_returns.keys()) | set(drawdown_rows.keys()), reverse=True)
    annual_rows = [
        {
            "year": y,
            "return_pct": yearly_returns.get(y),
            "max_drawdown_pct": drawdown_rows.get(y, {}).get("max_drawdown"),
            "peak_date": drawdown_rows.get(y, {}).get("peak_date"),
            "trough_date": drawdown_rows.get(y, {}).get("trough_date"),
        }
        for y in years_sorted[:20]
    ]
    latest_date = points[-1][0].isoformat()
    latest_close = round(points[-1][1], 4 if points[-1][1] < 10 else 2)
    return {
        "source": series.source or "cache",
        "points_count": len(points),
        "first_date": points[0][0].isoformat(),
        "latest_date": latest_date,
        "latest_close": latest_close,
        "cagr_5y": _detail_period_return(points, years=5, annualized=True),
        "cagr_10y": _detail_period_return(points, years=10, annualized=True),
        "all_time_return": _detail_all_time_return(points),
        "max_drawdown": dd_summary.get("max_drawdown"),
        "max_drawdown_peak": dd_summary.get("max_drawdown_peak_date"),
        "max_drawdown_trough": dd_summary.get("max_drawdown_trough_date"),
        "annual_rows": annual_rows,
    }


def _shared_header_html(base_url: str, prefix: str, lang: str) -> str:
    tagline = (
        "Value investing, powered by long-term history. Backtest the past to navigate the future."
        if lang == "en"
        else "價值投資，相信長期的力量。回測歷史，知曉未來。"
        if lang == "zh-TW"
        else "价值投资，相信长期的力量。回测历史，知晓未来。"
    )
    quick_learn = "Learn:" if lang == "en" else ("學習入口：" if lang == "zh-TW" else "学习入口：")
    val_label = "Value Investing" if lang == "en" else ("何為價值投資" if lang == "zh-TW" else "何为价值投资")
    buy_label = "How to Buy US Stocks" if lang == "en" else ("如何投資美股" if lang == "zh-TW" else "如何投资美股")
    nav_links = [
        ("/", "Heatmap" if lang == "en" else ("熱力圖" if lang == "zh-TW" else "热力图")),
        ("/yearly", "Yearly Returns" if lang == "en" else ("歷年漲跌幅" if lang == "zh-TW" else "历年涨跌幅")),
        ("/detail", "Stock Detail" if lang == "en" else ("股票詳情" if lang == "zh-TW" else "股票详情")),
        ("/backtest", "Backtest" if lang == "en" else ("回測" if lang == "zh-TW" else "回测")),
        ("/etf-market", "China ETFs" if lang == "en" else ("A股ETF行情" if lang == "zh-TW" else "A股ETF行情")),
        ("/assets", "Core Assets" if lang == "en" else ("核心標的庫" if lang == "zh-TW" else "核心标的库")),
    ]
    nav_html = "".join(
        f'<a class="tab-btn{" active" if path == "/assets" else ""}" href="{escape(prefix)}{path}">{escape(label)}</a>'
        for path, label in nav_links
    )
    return (
        '<header class="header">'
        '<div class="header-left"><div class="logo"><div class="logo-text">'
        '<div class="site-brand-name">GlobalAssetHistory</div>'
        f'<p>{escape(tagline)}</p>'
        '<div class="header-quick-links">'
        f'<span class="header-quick-label">{escape(quick_learn)}</span>'
        f'<a class="header-quick-link" href="{escape(prefix)}/knowledge/value-investing">{escape(val_label)}</a>'
        '<span class="header-quick-sep" aria-hidden="true">·</span>'
        f'<a class="header-quick-link" href="{escape(prefix)}/knowledge/how-to-buy-us-stocks">{escape(buy_label)}</a>'
        '</div></div></div></div>'
        '<div class="status">'
        f'<a class="site-url" href="{escape(base_url)}">{escape(base_url)}</a>'
        '</div></header>'
        f'<nav class="tab-bar" aria-label="Main navigation" style="max-width:1120px;margin:0 auto;padding:0 24px;">{nav_html}</nav>'
    )


def _shared_footer_html(prefix: str, lang: str) -> str:
    if lang == "en":
        cols = [
            ("Tools & Trackers", [
                ("/etf-market", "China ETF Market & Fees"),
                ("/tools/qqq-return-calculator", "QQQ Return Calculator"),
                ("/crash", "Crash Stats"),
                ("/vix", "VIX / VXN Fear Index"),
                ("/exchange-loss", "Exchange Rate Loss"),
                ("/qdii-funds", "QDII Funds Tracker"),
                ("/download", "Historical Data Download"),
            ]),
            ("Research & Guides", [
                ("/knowledge/vix-vxn-investing-signal", "VIX & VXN Study"),
                ("/knowledge/spy-volatility-history", "SPY Volatility History"),
                ("/knowledge/china-sp-500-equivalent", "China S&P 500 Guide"),
                ("/knowledge/nasdaq-etf-guide", "Nasdaq ETF Guide"),
                ("/us-etf/qqqm", "QQQM Holdings"),
                ("/us-etf/dram", "DRAM Holdings"),
                ("/us-etf/tqqq/historical-prices", "TQQQ Historical CSV"),
                ("/knowledge/financial-terms", "Financial Glossary"),
            ]),
            ("Core Assets", [
                ("/assets", "All 24 Core Assets"),
                ("/assets/SPY", "SPY"),
                ("/assets/QQQ", "QQQ"),
                ("/assets/VOO", "VOO"),
                ("/assets/NVDA", "NVDA"),
                ("/assets/BTC", "BTC"),
                ("/assets/513100", "513100"),
            ]),
            ("Open Data & AI", [
                ("/datasets/index.json", "Datasets Index (JSON)"),
                ("/llms.txt", "llms.txt"),
                ("/llms-full.txt", "llms-full.txt"),
                ("/sitemap.xml", "Sitemap"),
            ]),
        ]
        note = "Educational market data analysis only; not individualized investment advice."
    elif lang == "zh-TW":
        cols = [
            ("核心工具", [
                ("/etf-market", "A股ETF即時行情與費率"),
                ("/tools/qqq-return-calculator", "QQQ 收益計算器"),
                ("/crash", "暴跌統計"),
                ("/vix", "美股恐慌指數 VIX/VXN"),
                ("/exchange-loss", "匯率損失與換算"),
                ("/qdii-funds", "場外 QDII 基金追蹤"),
                ("/download", "歷史資料下載"),
            ]),
            ("研究與科普", [
                ("/knowledge/vix-vxn-investing-signal", "VIX/VXN 買入訊號研究"),
                ("/knowledge/spy-volatility-history", "SPY 劇烈波動全史"),
                ("/knowledge/china-sp-500-equivalent", "中國版標普500對比"),
                ("/knowledge/nasdaq-etf-guide", "納指 ETF 指南"),
                ("/us-etf/qqqm", "QQQM 持倉與配置"),
                ("/us-etf/dram", "DRAM 持倉與 CSV"),
                ("/us-etf/tqqq/historical-prices", "TQQQ 歷史價格 CSV"),
                ("/knowledge/financial-terms", "金融術語表"),
            ]),
            ("核心標的庫", [
                ("/assets", "全部 24 個核心標的"),
                ("/assets/SPY", "SPY"),
                ("/assets/QQQ", "QQQ"),
                ("/assets/VOO", "VOO"),
                ("/assets/NVDA", "NVDA"),
                ("/assets/BTC", "BTC"),
                ("/assets/513100", "513100"),
            ]),
            ("開放資料與機器發現", [
                ("/datasets/index.json", "資料集目錄 (JSON)"),
                ("/llms.txt", "llms.txt"),
                ("/llms-full.txt", "llms-full.txt"),
                ("/sitemap.xml", "Sitemap"),
            ]),
        ]
        note = "本站內容僅用於資料統計與投資科普參考，不構成任何個人化投資建議。"
    else:
        cols = [
            ("核心工具", [
                ("/etf-market", "A股ETF实时行情与费率"),
                ("/tools/qqq-return-calculator", "QQQ 收益计算器"),
                ("/crash", "暴跌统计"),
                ("/vix", "美股恐慌指数 VIX/VXN"),
                ("/exchange-loss", "汇率损失与换算"),
                ("/qdii-funds", "场外 QDII 基金追踪"),
                ("/download", "历史数据下载"),
            ]),
            ("研究与科普", [
                ("/knowledge/vix-vxn-investing-signal", "VIX/VXN 买入信号研究"),
                ("/knowledge/spy-volatility-history", "SPY 剧烈波动全史"),
                ("/knowledge/china-sp-500-equivalent", "中国版标普500对比"),
                ("/knowledge/nasdaq-etf-guide", "纳指 ETF 指南"),
                ("/us-etf/qqqm", "QQQM 持仓与配置"),
                ("/us-etf/dram", "DRAM 持仓与 CSV"),
                ("/us-etf/tqqq/historical-prices", "TQQQ 历史价格 CSV"),
                ("/knowledge/financial-terms", "金融术语表"),
            ]),
            ("核心标的库", [
                ("/assets", "全部 24 个核心标的"),
                ("/assets/SPY", "SPY"),
                ("/assets/QQQ", "QQQ"),
                ("/assets/VOO", "VOO"),
                ("/assets/NVDA", "NVDA"),
                ("/assets/BTC", "BTC"),
                ("/assets/513100", "513100"),
            ]),
            ("开放数据与机器发现", [
                ("/datasets/index.json", "数据集目录 (JSON)"),
                ("/llms.txt", "llms.txt"),
                ("/llms-full.txt", "llms-full.txt"),
                ("/sitemap.xml", "Sitemap"),
            ]),
        ]
        note = "本站内容仅用于数据统计与投资科普参考，不构成任何个性化投资建议。"

    cols_html = []
    for col_title, links in cols:
        a_tags = []
        for path, label in links:
            href = path if path.startswith(("/datasets/", "/llms", "/sitemap")) else f"{prefix}{path}"
            a_tags.append(f'<a href="{escape(href)}">{escape(label)}</a>')
        cols_html.append(
            f'<div class="site-footer-col"><h2>{escape(col_title)}</h2>'
            f'<div class="site-footer-links">{"".join(a_tags)}</div></div>'
        )
    return (
        '<footer class="site-footer">'
        f'<div class="site-footer-grid">{"".join(cols_html)}</div>'
        f'<p class="site-footer-note">{escape(note)}</p>'
        '</footer>'
    )


def _head_html(
    *,
    title: str,
    description: str,
    keywords: str,
    page_url: str,
    base_url: str,
    path: str,
    html_lang: str,
    og_locale: str,
    image_url: str,
    image_w: int,
    image_h: int,
    json_ld: dict,
    asset_version: str,
    lang: str,
) -> str:
    return (
        f'<!DOCTYPE html>\n<html lang="{escape(html_lang)}" data-route-focused="true">\n<head>\n'
        '  <meta charset="UTF-8">\n'
        '  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n'
        f'  <title>{escape(title)}</title>\n'
        f'  <meta name="description" content="{escape(description)}">\n'
        f'  <meta name="keywords" content="{escape(keywords)}">\n'
        '  <meta name="author" content="GlobalAssetHistory">\n'
        '  <meta name="robots" content="index,follow">\n'
        f'  <link rel="canonical" href="{escape(page_url)}">\n'
        f'  <link rel="alternate" hreflang="zh-CN" href="{escape(base_url)}/zh{escape(path)}">\n'
        f'  <link rel="alternate" hreflang="zh-TW" href="{escape(base_url)}/zh-TW{escape(path)}">\n'
        f'  <link rel="alternate" hreflang="en" href="{escape(base_url)}/en{escape(path)}">\n'
        f'  <link rel="alternate" hreflang="x-default" href="{escape(base_url)}/zh{escape(path)}">\n'
        '  <meta property="og:type" content="website">\n'
        '  <meta property="og:site_name" content="GlobalAssetHistory">\n'
        f'  <meta property="og:locale" content="{escape(og_locale)}">\n'
        f'  <meta property="og:title" content="{escape(title)}">\n'
        f'  <meta property="og:description" content="{escape(description)}">\n'
        f'  <meta property="og:url" content="{escape(page_url)}">\n'
        f'  <meta property="og:image" content="{escape(image_url)}">\n'
        f'  <meta property="og:image:width" content="{image_w}">\n'
        f'  <meta property="og:image:height" content="{image_h}">\n'
        '  <meta name="twitter:card" content="summary_large_image">\n'
        f'  <meta name="twitter:title" content="{escape(title)}">\n'
        f'  <meta name="twitter:description" content="{escape(description)}">\n'
        f'  <meta name="twitter:image" content="{escape(image_url)}">\n'
        f'  <link rel="stylesheet" href="/css/app.css?v={escape(asset_version)}">\n'
        f'  <link rel="stylesheet" href="/css/price-change.css?v={escape(asset_version)}">\n'
        '  <script>\n'
        f'    window.__GAH_SITE_BASE_URL__ = "{escape(base_url)}";\n'
        f'    window.__GAH_INITIAL_LANG__ = "{escape(lang)}";\n'
        f'    window.__GAH_ASSET_VERSION__ = "{escape(asset_version)}";\n'
        '  </script>\n'
        '  <script type="application/ld+json">\n'
        f'{json.dumps(json_ld, ensure_ascii=False, indent=2)}\n'
        '  </script>\n'
        '</head>\n'
    )


def render_assets_index_html(
    *,
    base_url: str,
    prefix: str,
    lang: str,
    html_lang: str,
    og_locale: str,
    asset_version: str,
    image_url: str,
    image_w: int,
    image_h: int,
) -> str:
    """Render the /assets hub page listing all 24 core assets by category."""
    page_path = "/assets"
    page_url = f"{base_url}{prefix}{page_path}"
    if lang == "en":
        title = "Core Assets Historical Returns & Drawdowns — GlobalAssetHistory"
        heading = "Core Assets Historical Returns & Drawdown Profiles"
        desc = "Browse curated historical performance, drawdowns, and backtest entry pages for 24 major US ETFs, mega-cap stocks, cryptocurrencies, Hong Kong leaders, and China ETFs."
        keywords = "SPY historical returns,QQQ historical returns,VOO returns,NVDA drawdown,BTC annual returns,513100 ETF"
    elif lang == "zh-TW":
        title = "核心資產歷年收益與回撤資料庫 - GlobalAssetHistory"
        heading = "核心資產歷年收益與回撤資料庫"
        desc = "匯總 24 個核心美股 ETF、美股龍頭、加密貨幣、港股與 A 股代表標的的歷年漲跌幅、最大回撤、定投回測與研究資料入口。"
        keywords = "SPY歷年收益,QQQ歷年收益,VOO回報,NVDA最大回撤,BTC歷年漲跌幅,513100納指ETF"
    else:
        title = "核心资产历年收益与回撤数据库 - GlobalAssetHistory"
        heading = "核心资产历年收益与回撤数据库"
        desc = "汇总 24 个核心美股 ETF、美股龙头、加密货币、港股与 A 股代表标的的历年涨跌幅、最大回撤、定投回测与研究数据入口。"
        keywords = "SPY历年收益,QQQ历年收益,VOO回报,NVDA最大回撤,BTC历年涨跌幅,513100纳指ETF"

    organization_id = f"{base_url}/#organization"
    website_id = f"{base_url}/#website"
    json_ld = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "Organization",
                "@id": organization_id,
                "name": "GlobalAssetHistory",
                "url": base_url,
                "logo": {"@type": "ImageObject", "url": f"{base_url}/doc/screenshot/yearly-chart.png"},
                "sameAs": ["https://github.com/scsfwgy/global_asset_history"],
            },
            {
                "@type": "WebSite",
                "@id": website_id,
                "name": "GlobalAssetHistory",
                "url": base_url,
                "publisher": {"@id": organization_id},
            },
            {
                "@type": "CollectionPage",
                "@id": f"{page_url}#collection",
                "name": heading,
                "description": desc,
                "url": page_url,
                "inLanguage": html_lang,
                "isPartOf": {"@id": website_id},
            },
            {
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "GlobalAssetHistory", "item": f"{base_url}{prefix}/"},
                    {"@type": "ListItem", "position": 2, "name": heading, "item": page_url},
                ],
            },
        ],
    }

    cards = []
    for asset in CORE_SEO_ASSETS:
        cards.append(
            f'<a class="asset-hub-card" href="{escape(prefix)}/assets/{escape(asset["slug"])}">'
            f'<div class="asset-hub-symbol">{escape(asset["symbol"])}</div>'
            f'<div class="asset-hub-name">{escape(asset["names"].get(lang, asset["names"]["en"]))}</div>'
            f'<div class="asset-hub-meta">{escape(asset["category"])} · {escape(asset["exchange"])} · {escape(asset["currency"])}</div>'
            "</a>"
        )

    body = (
        f'{_head_html(title=title, description=desc, keywords=keywords, page_url=page_url, base_url=base_url, path=page_path, html_lang=html_lang, og_locale=og_locale, image_url=image_url, image_w=image_w, image_h=image_h, json_ld=json_ld, asset_version=asset_version, lang=lang)}'
        "<body>\n"
        f"{_shared_header_html(base_url, prefix, lang)}\n"
        '<main class="asset-page-main">\n'
        '<section class="seo-page-intro" aria-labelledby="seo-page-title">\n'
        f'<h1 id="seo-page-title">{escape(heading)}</h1>\n'
        f'<p class="seo-page-summary">{escape(desc)}</p>\n'
        "</section>\n"
        f'<div class="asset-hub-grid">{"".join(cards)}</div>\n'
        "</main>\n"
        f"{_shared_footer_html(prefix, lang)}\n"
        f'<script src="/js/i18n.js?v={escape(asset_version)}"></script>\n'
        f'<script src="/js/site-settings.js?v={escape(asset_version)}"></script>\n'
        "</body>\n</html>\n"
    )
    return body


def render_asset_detail_html(
    *,
    asset: dict,
    metrics: dict | None,
    base_url: str,
    prefix: str,
    lang: str,
    html_lang: str,
    og_locale: str,
    asset_version: str,
    image_url: str,
    image_w: int,
    image_h: int,
    knowledge_articles: dict,
) -> str:
    """Render an individual /assets/<slug> landing page."""
    slug = asset["slug"]
    page_path = f"/assets/{slug}"
    page_url = f"{base_url}{prefix}{page_path}"
    asset_name = asset["names"].get(lang, asset["names"]["en"])
    summary = asset["summaries"].get(lang, asset["summaries"]["en"])
    facts = asset["key_facts"].get(lang, asset["key_facts"]["en"])

    if lang == "en":
        title = f"{slug} Historical Returns, Max Drawdown & Backtest — GlobalAssetHistory"
        desc = f"{summary} Inspect {slug} year-by-year returns, 5Y/10Y CAGR, maximum drawdown, and run interactive DCA backtests."
        keywords = f"{slug} historical returns,{slug} max drawdown,{slug} CAGR,{slug} DCA backtest,{asset['benchmark']}"
    elif lang == "zh-TW":
        title = f"{slug} 歷年漲跌幅、最大回撤與定投回測 - GlobalAssetHistory"
        desc = f"{summary} 檢視 {slug} 年度漲跌幅、近5年/10年年化收益、歷史最大回撤並執行互動式定投回測。"
        keywords = f"{slug}歷年漲跌幅,{slug}最大回撤,{slug}年化收益,{slug}定投回測,{asset['benchmark']}"
    else:
        title = f"{slug} 历年涨跌幅、最大回撤与定投回测 - GlobalAssetHistory"
        desc = f"{summary} 查看 {slug} 年度涨跌幅、近5年/10年年化收益、历史最大回撤并运行交互式定投回测。"
        keywords = f"{slug}历年涨跌幅,{slug}最大回撤,{slug}年化收益,{slug}定投回测,{asset['benchmark']}"

    # Fee snapshot if A-share ETF
    fee_row = next((r for r in iter_etf_fee_csv_rows() if r[1] == asset["symbol"]), None)

    def fmt_pct(val: float | None) -> str:
        if val is None:
            return "—"
        return f"{'+' if val > 0 else ''}{val:.2f}%"

    # KPI cards
    if metrics:
        kpis = [
            ("Latest Close" if lang == "en" else ("最新收盤價" if lang == "zh-TW" else "最新收盘价"), f"{metrics['latest_close']} ({metrics['latest_date']})"),
            ("5Y CAGR" if lang == "en" else "近 5 年 CAGR", fmt_pct(metrics.get("cagr_5y"))),
            ("10Y CAGR" if lang == "en" else "近 10 年 CAGR", fmt_pct(metrics.get("cagr_10y"))),
            ("Max Drawdown" if lang == "en" else "历史最大回撤" if lang == "zh-CN" else "歷史最大回撤", fmt_pct(metrics.get("max_drawdown"))),
        ]
    else:
        kpis = [
            ("Symbol" if lang == "en" else ("程式碼" if lang == "zh-TW" else "代码"), asset["symbol"]),
            ("Category" if lang == "en" else ("類別" if lang == "zh-TW" else "类别"), asset["category"]),
            ("Exchange" if lang == "en" else "交易所", asset["exchange"]),
            ("Since" if lang == "en" else ("上市年份" if lang == "zh-TW" else "上市年份"), str(asset["inception_year"])),
        ]
    if fee_row and fee_row[5]:
        kpis.append(("Total Fee" if lang == "en" else ("費率合計" if lang == "zh-TW" else "费率合计"), fee_row[5]))

    kpi_html = "".join(
        f'<div class="asset-kpi-card"><div class="asset-kpi-label">{escape(label)}</div>'
        f'<div class="asset-kpi-value">{escape(val)}</div></div>'
        for label, val in kpis
    )

    facts_html = "".join(f"<li>{escape(item)}</li>" for item in facts)

    # Annual returns & drawdown table (if cached series available)
    table_html = ""
    if metrics and metrics.get("annual_rows"):
        if lang == "en":
            th_y, th_r, th_d, th_w = "Year", "Annual Return", "Max Drawdown", "Peak → Trough"
            tbl_heading = f"{slug} Annual Returns & Maximum Drawdowns (Recent Years)"
        elif lang == "zh-TW":
            th_y, th_r, th_d, th_w = "年份", "年度漲跌幅", "年內最大回撤", "峰谷區間"
            tbl_heading = f"{slug} 歷年漲跌幅與最大回撤一覽"
        else:
            th_y, th_r, th_d, th_w = "年份", "年度涨跌幅", "年内最大回撤", "峰谷区间"
            tbl_heading = f"{slug} 历年涨跌幅与最大回撤一览"
        tr_list = []
        for row in metrics["annual_rows"]:
            ret_val = row.get("return_pct")
            dd_val = row.get("max_drawdown_pct")
            ret_cls = "etf-positive" if (ret_val is not None and ret_val >= 0) else "etf-negative"
            span = f"{row.get('peak_date') or '—'} → {row.get('trough_date') or '—'}"
            tr_list.append(
                "<tr>"
                f"<td>{escape(row['year'])}</td>"
                f'<td class="etf-num {ret_cls}">{escape(fmt_pct(ret_val))}</td>'
                f'<td class="etf-num etf-negative">{escape(fmt_pct(dd_val))}</td>'
                f"<td>{escape(span)}</td>"
                "</tr>"
            )
        table_html = (
            f'<section style="margin:20px 0;"><h2>{escape(tbl_heading)}</h2>'
            '<div class="transfer-table-wrap" style="margin-top:10px;">'
            '<table class="transfer-table"><thead><tr>'
            f"<th>{escape(th_y)}</th><th class=\"etf-num\">{escape(th_r)}</th>"
            f"<th class=\"etf-num\">{escape(th_d)}</th><th>{escape(th_w)}</th>"
            f'</tr></thead><tbody>{"".join(tr_list)}</tbody></table></div></section>'
        )

    # Interactive tool deep-links
    if lang == "en":
        cta_items = [
            (f"{prefix}/detail", f"Open {slug} Live Detail & Fundamentals", True),
            (f"{prefix}/backtest", f"Run {slug} DCA Backtest", False),
            (f"{prefix}/yearly", f"Compare {slug} Yearly Returns", False),
            (f"{prefix}/crash", f"Analyze {slug} Crash History", False),
        ]
        related_title = "Related Research & Guides"
        hub_label = "← All Core Assets"
    elif lang == "zh-TW":
        cta_items = [
            (f"{prefix}/detail", f"開啟 {slug} 即時詳情與估值歷史", True),
            (f"{prefix}/backtest", f"執行 {slug} 定投回測", False),
            (f"{prefix}/yearly", f"對比 {slug} 歷年漲跌幅", False),
            (f"{prefix}/crash", f"分析 {slug} 暴跌與修復歷史", False),
        ]
        related_title = "相關研究與科普"
        hub_label = "← 返回全部核心標的"
    else:
        cta_items = [
            (f"{prefix}/detail", f"打开 {slug} 实时详情与估值历史", True),
            (f"{prefix}/backtest", f"运行 {slug} 定投回测", False),
            (f"{prefix}/yearly", f"对比 {slug} 历年涨跌幅", False),
            (f"{prefix}/crash", f"分析 {slug} 暴跌与修复历史", False),
        ]
        related_title = "相关研究与科普"
        hub_label = "← 返回全部核心标的"

    cta_html = "".join(
        f'<a class="asset-cta-link{" primary" if primary else ""}" href="{escape(href)}">{escape(label)}</a>'
        for href, label, primary in cta_items
    )

    related_links = []
    for art_path in asset.get("related_articles", []):
        art_meta = knowledge_articles.get(art_path)
        if not art_meta:
            continue
        art_title = art_meta["title"].get(lang) or art_meta["title"].get("zh-CN") or art_path
        related_links.append(f'<li><a href="{escape(prefix)}{escape(art_path)}">{escape(art_title)}</a></li>')

    # JSON-LD
    organization_id = f"{base_url}/#organization"
    website_id = f"{base_url}/#website"
    faq_q = (
        f"How do I view {slug} annual returns and maximum drawdown?"
        if lang == "en"
        else f"如何查詢 {slug} 的歷年漲跌幅與最大回撤？"
        if lang == "zh-TW"
        else f"如何查询 {slug} 的历年涨跌幅与最大回撤？"
    )
    faq_a = (
        f"GlobalAssetHistory tracks {slug} ({asset['benchmark']}) using daily adjusted prices, computing calendar-year returns, intra-year max drawdowns, 5Y/10Y CAGR, and interactive DCA simulations."
        if lang == "en"
        else f"GlobalAssetHistory 基於復權日線資料追蹤 {slug}（{asset['benchmark']}），展示自然年漲跌幅、年內最大回撤、5年/10年 CAGR 與互動式定投回測。"
        if lang == "zh-TW"
        else f"GlobalAssetHistory 基于复权日线数据追踪 {slug}（{asset['benchmark']}），展示自然年涨跌幅、年内最大回撤、5年/10年 CAGR 与交互式定投回测。"
    )
    graph_nodes = [
        {
            "@type": "Organization",
            "@id": organization_id,
            "name": "GlobalAssetHistory",
            "url": base_url,
            "logo": {"@type": "ImageObject", "url": f"{base_url}/doc/screenshot/yearly-chart.png"},
            "sameAs": ["https://github.com/scsfwgy/global_asset_history"],
        },
        {
            "@type": "WebSite",
            "@id": website_id,
            "name": "GlobalAssetHistory",
            "url": base_url,
            "publisher": {"@id": organization_id},
        },
        {
            "@type": "FinancialProduct",
            "@id": f"{page_url}#product",
            "name": asset_name,
            "description": summary,
            "url": page_url,
            "category": asset["category"],
            "inLanguage": html_lang,
        },
        {
            "@type": "FAQPage",
            "mainEntity": [
                {
                    "@type": "Question",
                    "name": faq_q,
                    "acceptedAnswer": {"@type": "Answer", "text": faq_a},
                }
            ],
        },
        {
            "@type": "BreadcrumbList",
            "itemListElement": [
                {"@type": "ListItem", "position": 1, "name": "GlobalAssetHistory", "item": f"{base_url}{prefix}/"},
                {"@type": "ListItem", "position": 2, "name": "Assets", "item": f"{base_url}{prefix}/assets"},
                {"@type": "ListItem", "position": 3, "name": slug, "item": page_url},
            ],
        },
    ]
    if metrics and metrics.get("annual_rows"):
        graph_nodes.append({
            "@type": "Dataset",
            "name": f"{slug} Annual Returns & Maximum Drawdowns",
            "description": desc,
            "dateModified": metrics["latest_date"],
            "creator": {"@id": organization_id},
            "url": page_url,
        })
    json_ld = {"@context": "https://schema.org", "@graph": graph_nodes}

    return (
        f'{_head_html(title=title, description=desc, keywords=keywords, page_url=page_url, base_url=base_url, path=page_path, html_lang=html_lang, og_locale=og_locale, image_url=image_url, image_w=image_w, image_h=image_h, json_ld=json_ld, asset_version=asset_version, lang=lang)}'
        "<body>\n"
        f"{_shared_header_html(base_url, prefix, lang)}\n"
        '<main class="asset-page-main">\n'
        f'<p style="margin-bottom:10px;"><a href="{escape(prefix)}/assets">{escape(hub_label)}</a></p>\n'
        '<section class="seo-page-intro" aria-labelledby="seo-page-title">\n'
        f'<h1 id="seo-page-title">{escape(asset_name)}</h1>\n'
        f'<p class="seo-page-summary">{escape(summary)}</p>\n'
        "</section>\n"
        f'<div class="asset-kpi-grid">{kpi_html}</div>\n'
        f'<div class="asset-cta-row">{cta_html}</div>\n'
        '<section style="margin:18px 0;">'
        f'<h2>{escape("Key Characteristics & Data Methodology" if lang == "en" else ("核心特徵與資料口徑" if lang == "zh-TW" else "核心特征与数据口径"))}</h2>'
        f'<ul class="asset-facts-list">{facts_html}</ul>'
        "</section>\n"
        f"{table_html}\n"
        + (
            f'<section style="margin:20px 0;"><h2>{escape(related_title)}</h2>'
            f'<ul class="asset-facts-list">{"".join(related_links)}</ul></section>\n'
            if related_links
            else ""
        )
        + "</main>\n"
        f"{_shared_footer_html(prefix, lang)}\n"
        f'<script src="/js/i18n.js?v={escape(asset_version)}"></script>\n'
        f'<script src="/js/site-settings.js?v={escape(asset_version)}"></script>\n'
        "</body>\n</html>\n"
    )
