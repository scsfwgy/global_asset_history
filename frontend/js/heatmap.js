/**
 * Heatmap (treemap) tab — strip treemap of asset returns.
 *
 * Block size ∝ chosen dimension (turnover / market cap / |return|),
 * color ∝ price change %.  Text is always white; red/green follows the
 * global color-scheme setting.  Hand-crafted SVG, consistent with the
 * project's charting philosophy.
 */

// ─── Independent state ───
var _hmLastData = null;
var _hmInitialFetchDone = false;
var _hmSizeBy = "turnover";
var _hmRequest = null;
var _pulseRequest = null;
var _marketPulseData = null;
const HM_FILTER_STORAGE_KEY = "gah_heatmap_filters";

// Common display names for the built-in US, HK, global, crypto, and A-share pools.
// Unknown symbols fall back to the official English quote name.
var HM_ZH_NAMES = {
  SPY: "标普500ETF", QQQ: "纳指100ETF", IWM: "罗素2000ETF", DIA: "道指ETF",
  TLT: "长期美债ETF", HYG: "高收益债ETF", LQD: "投资级债ETF", EEM: "新兴市场ETF",
  EFA: "发达市场ETF", GLD: "黄金ETF", VOO: "标普500ETF", VTI: "美国全市场ETF",
  VEA: "发达市场ETF", VWO: "新兴市场ETF", BND: "美国债券ETF", ARKK: "方舟创新ETF",
  XLE: "能源ETF", XLF: "金融ETF", XLV: "医疗ETF", SMH: "半导体ETF",
  AAPL: "苹果", MSFT: "微软", NVDA: "英伟达", GOOGL: "谷歌", AMZN: "亚马逊",
  META: "Meta", TSLA: "特斯拉", AVGO: "博通", ADBE: "Adobe", CRM: "赛富时",
  INTC: "英特尔", AMD: "超威半导体", QCOM: "高通", CSCO: "思科", ORCL: "甲骨文",
  IBM: "IBM", NFLX: "奈飞", UBER: "优步", PYPL: "PayPal", NOW: "ServiceNow",
  PANW: "Palo Alto", SNOW: "Snowflake", PLTR: "Palantir", ARM: "Arm",
  JPM: "摩根大通", V: "Visa", MA: "万事达", BAC: "美国银行", WFC: "富国银行",
  GS: "高盛", MS: "摩根士丹利", AXP: "美国运通", C: "花旗", BLK: "贝莱德",
  SCHW: "嘉信理财", LLY: "礼来", UNH: "联合健康", JNJ: "强生", ABBV: "艾伯维",
  MRK: "默沙东", PFE: "辉瑞", TMO: "赛默飞", AMGN: "安进", ISRG: "直觉外科",
  GILD: "吉利德", WMT: "沃尔玛", HD: "家得宝", PG: "宝洁", KO: "可口可乐",
  PEP: "百事", COST: "好市多", NKE: "耐克", MCD: "麦当劳", SBUX: "星巴克",
  LOW: "劳氏", TGT: "塔吉特", XOM: "埃克森美孚", CVX: "雪佛龙", CAT: "卡特彼勒",
  BA: "波音", GE: "通用电气", RTX: "RTX", LMT: "洛克希德马丁", DIS: "迪士尼",
  VZ: "Verizon", T: "AT&T", CMCSA: "康卡斯特", NEE: "新纪元能源", SPGI: "标普全球",
  BTC: "比特币", ETH: "以太坊", BNB: "币安币", SOL: "Solana", XRP: "瑞波币",
  DOGE: "狗狗币", ADA: "艾达币", TRX: "波场", AVAX: "Avalanche", LINK: "Chainlink",
  DOT: "波卡", BCH: "比特币现金", LTC: "莱特币", TON: "Toncoin", NEAR: "NEAR",
  UNI: "Uniswap", AAVE: "Aave", ETC: "以太坊经典", FIL: "Filecoin", ATOM: "Cosmos",
  SUI: "Sui", HBAR: "Hedera", XLM: "恒星币", SHIB: "柴犬币", ICP: "Internet Computer",
  APT: "Aptos", ARB: "Arbitrum", OP: "Optimism",
  "600519": "贵州茅台", "601318": "中国平安", "600036": "招商银行",
  "000858": "五粮液", "000333": "美的集团", "601166": "兴业银行",
  "600030": "中信证券", "601398": "工商银行", "601288": "农业银行",
  "601939": "建设银行", "601988": "中国银行", "601857": "中国石油",
  "600028": "中国石化", "601088": "中国神华", "600900": "长江电力",
  "601899": "紫金矿业", "601012": "隆基绿能", "300750": "宁德时代",
  "002594": "比亚迪", "000651": "格力电器", "002475": "立讯精密",
  "300059": "东方财富", "600276": "恒瑞医药", "603259": "药明康德",
  "600309": "万华化学", "000568": "泸州老窖", "002714": "牧原股份",
  "600887": "伊利股份", "601888": "中国中免", "601668": "中国建筑",
  "601728": "中国电信", "600941": "中国移动", "601138": "工业富联",
  "688981": "中芯国际", "688041": "海光信息", "000725": "京东方A",
  "002415": "海康威视", "000063": "中兴通讯", "600050": "中国联通",
  "601225": "陕西煤业", "600690": "海尔智家", "600438": "通威股份",
  "002352": "顺丰控股", "300760": "迈瑞医疗", "601919": "中远海控",
  "600031": "三一重工", "601600": "中国铝业", "600019": "宝钢股份",
  "601006": "大秦铁路", "600660": "福耀玻璃",
  "0700.HK": "腾讯控股", "9988.HK": "阿里巴巴-W", "3690.HK": "美团-W",
  "1810.HK": "小米集团-W", "9618.HK": "京东集团-SW", "0941.HK": "中国移动",
  "0388.HK": "香港交易所", "2800.HK": "盈富基金", "0005.HK": "汇丰控股",
  "1299.HK": "友邦保险", "0939.HK": "建设银行", "1398.HK": "工商银行",
  "3988.HK": "中国银行", "2318.HK": "中国平安", "0883.HK": "中国海洋石油",
  "0857.HK": "中国石油股份", "1088.HK": "中国神华", "1211.HK": "比亚迪股份",
  "1024.HK": "快手-W", "9999.HK": "网易-S", "9888.HK": "百度集团-SW",
  "9866.HK": "蔚来-SW", "2015.HK": "理想汽车-W", "9868.HK": "小鹏汽车-W",
  "9992.HK": "泡泡玛特", "1876.HK": "百威亚太", "2020.HK": "安踏体育",
  "6690.HK": "海尔智家", "2269.HK": "药明生物", "1177.HK": "中国生物制药",
  "7203.T": "丰田汽车", "6758.T": "索尼集团", "9984.T": "软银集团",
  "8306.T": "三菱日联金融", "005930.KS": "三星电子", "000660.KS": "SK海力士",
  "035420.KS": "NAVER", "2330.TW": "台积电", "2317.TW": "鸿海精密",
  "2454.TW": "联发科", "RELIANCE.NS": "信实工业", "TCS.NS": "塔塔咨询",
  "HDFCBANK.NS": "HDFC银行", "D05.SI": "星展银行", "O39.SI": "华侨银行",
  "CBA.AX": "澳大利亚联邦银行", "BHP.AX": "必和必拓", "CSL.AX": "CSL",
  "SHOP.TO": "Shopify", "RY.TO": "加拿大皇家银行", "HSBA.L": "汇丰控股",
  "AZN.L": "阿斯利康", "SHEL.L": "壳牌", "SAP.DE": "SAP",
  "ASML.AS": "ASML", "MC.PA": "路威酩轩", "NESN.SW": "雀巢",
  "NOVO-B.CO": "诺和诺德", "PETR4.SA": "巴西石油", "2222.SR": "沙特阿美"
};

var HM_EN_NAMES = {
  SPY: "S&P 500 ETF", QQQ: "Nasdaq-100 ETF", IWM: "Russell 2000 ETF", DIA: "Dow Jones ETF",
  TLT: "20+ Year Treasury ETF", HYG: "High Yield Bond ETF", LQD: "Investment Grade Bond ETF",
  EEM: "Emerging Markets ETF", EFA: "Developed Markets ETF", GLD: "Gold ETF",
  VOO: "S&P 500 ETF", VTI: "US Total Market ETF", VEA: "Developed Markets ETF",
  VWO: "Emerging Markets ETF", BND: "US Bond ETF", ARKK: "ARK Innovation ETF",
  XLE: "Energy ETF", XLF: "Financial ETF", XLV: "Health Care ETF", SMH: "Semiconductor ETF",
  AAPL: "Apple", MSFT: "Microsoft", NVDA: "NVIDIA", GOOGL: "Alphabet", AMZN: "Amazon",
  META: "Meta", TSLA: "Tesla", AVGO: "Broadcom", ADBE: "Adobe", CRM: "Salesforce",
  INTC: "Intel", AMD: "AMD", QCOM: "Qualcomm", CSCO: "Cisco", ORCL: "Oracle", IBM: "IBM",
  NFLX: "Netflix", UBER: "Uber", PYPL: "PayPal", NOW: "ServiceNow", PANW: "Palo Alto Networks",
  SNOW: "Snowflake", PLTR: "Palantir", ARM: "Arm", JPM: "JPMorgan Chase", V: "Visa",
  MA: "Mastercard", BAC: "Bank of America", WFC: "Wells Fargo", GS: "Goldman Sachs",
  MS: "Morgan Stanley", AXP: "American Express", C: "Citigroup", BLK: "BlackRock",
  SCHW: "Charles Schwab", LLY: "Eli Lilly", UNH: "UnitedHealth", JNJ: "Johnson & Johnson",
  ABBV: "AbbVie", MRK: "Merck", PFE: "Pfizer", TMO: "Thermo Fisher", AMGN: "Amgen",
  ISRG: "Intuitive Surgical", GILD: "Gilead", WMT: "Walmart", HD: "Home Depot",
  PG: "Procter & Gamble", KO: "Coca-Cola", PEP: "PepsiCo", COST: "Costco", NKE: "Nike",
  MCD: "McDonald's", SBUX: "Starbucks", LOW: "Lowe's", TGT: "Target", XOM: "Exxon Mobil",
  CVX: "Chevron", CAT: "Caterpillar", BA: "Boeing", GE: "GE Aerospace", RTX: "RTX",
  LMT: "Lockheed Martin", DIS: "Disney", VZ: "Verizon", T: "AT&T", CMCSA: "Comcast",
  NEE: "NextEra Energy", SPGI: "S&P Global",
  BTC: "Bitcoin", ETH: "Ethereum", BNB: "BNB", SOL: "Solana", XRP: "XRP",
  DOGE: "Dogecoin", ADA: "Cardano", TRX: "TRON", AVAX: "Avalanche", LINK: "Chainlink",
  DOT: "Polkadot", BCH: "Bitcoin Cash", LTC: "Litecoin", TON: "Toncoin", NEAR: "NEAR",
  UNI: "Uniswap", AAVE: "Aave", ETC: "Ethereum Classic", FIL: "Filecoin", ATOM: "Cosmos",
  SUI: "Sui", HBAR: "Hedera", XLM: "Stellar", SHIB: "Shiba Inu", ICP: "Internet Computer",
  APT: "Aptos", ARB: "Arbitrum", OP: "Optimism",
  "600519": "Kweichow Moutai", "601318": "Ping An Insurance", "600036": "China Merchants Bank",
  "000858": "Wuliangye", "000333": "Midea Group", "601166": "Industrial Bank",
  "600030": "CITIC Securities", "601398": "ICBC", "601288": "Agricultural Bank of China",
  "601939": "China Construction Bank", "601988": "Bank of China", "601857": "PetroChina",
  "600028": "Sinopec", "601088": "China Shenhua Energy", "600900": "China Yangtze Power",
  "601899": "Zijin Mining", "601012": "LONGi Green Energy", "300750": "CATL",
  "002594": "BYD", "000651": "Gree Electric", "002475": "Luxshare Precision",
  "300059": "East Money", "600276": "Hengrui Pharmaceuticals", "603259": "WuXi AppTec",
  "600309": "Wanhua Chemical", "000568": "Luzhou Laojiao", "002714": "Muyuan Foods",
  "600887": "Yili", "601888": "China Tourism Group Duty Free", "601668": "China State Construction",
  "601728": "China Telecom", "600941": "China Mobile", "601138": "Foxconn Industrial Internet",
  "688981": "SMIC", "688041": "Hygon Information", "000725": "BOE Technology",
  "002415": "Hikvision", "000063": "ZTE", "600050": "China Unicom",
  "601225": "Shaanxi Coal", "600690": "Haier Smart Home", "600438": "Tongwei",
  "002352": "SF Holding", "300760": "Mindray", "601919": "COSCO Shipping Holdings",
  "600031": "Sany Heavy Industry", "601600": "Aluminum Corp. of China", "600019": "Baoshan Iron & Steel",
  "601006": "Daqin Railway", "600660": "Fuyao Glass",
  "0700.HK": "Tencent", "9988.HK": "Alibaba", "3690.HK": "Meituan",
  "1810.HK": "Xiaomi", "9618.HK": "JD.com", "0941.HK": "China Mobile",
  "0388.HK": "HKEX", "2800.HK": "Tracker Fund of Hong Kong", "0005.HK": "HSBC",
  "1299.HK": "AIA", "0939.HK": "China Construction Bank", "1398.HK": "ICBC",
  "3988.HK": "Bank of China", "2318.HK": "Ping An", "0883.HK": "CNOOC",
  "0857.HK": "PetroChina", "1088.HK": "China Shenhua", "1211.HK": "BYD",
  "1024.HK": "Kuaishou", "9999.HK": "NetEase", "9888.HK": "Baidu",
  "9866.HK": "NIO", "2015.HK": "Li Auto", "9868.HK": "XPeng",
  "9992.HK": "Pop Mart", "1876.HK": "Budweiser APAC", "2020.HK": "ANTA Sports",
  "6690.HK": "Haier Smart Home", "2269.HK": "WuXi Biologics", "1177.HK": "Sino Biopharm",
  "7203.T": "Toyota", "6758.T": "Sony", "9984.T": "SoftBank Group",
  "8306.T": "Mitsubishi UFJ", "005930.KS": "Samsung Electronics", "000660.KS": "SK hynix",
  "035420.KS": "NAVER", "2330.TW": "TSMC", "2317.TW": "Hon Hai Precision",
  "2454.TW": "MediaTek", "RELIANCE.NS": "Reliance Industries", "TCS.NS": "Tata Consultancy",
  "HDFCBANK.NS": "HDFC Bank", "D05.SI": "DBS Group", "O39.SI": "OCBC",
  "CBA.AX": "Commonwealth Bank", "BHP.AX": "BHP", "CSL.AX": "CSL",
  "SHOP.TO": "Shopify", "RY.TO": "Royal Bank of Canada", "HSBA.L": "HSBC",
  "AZN.L": "AstraZeneca", "SHEL.L": "Shell", "SAP.DE": "SAP",
  "ASML.AS": "ASML", "MC.PA": "LVMH", "NESN.SW": "Nestlé",
  "NOVO-B.CO": "Novo Nordisk", "PETR4.SA": "Petrobras", "2222.SR": "Saudi Aramco"
};

// ─── DOM refs ───
const hmText = (key, args) => __("overview." + key, args);
const hmView = document.getElementById("hmView");
const hmLimit = document.getElementById("hmLimit");
const hmMeasure = document.getElementById("hmMeasure");
const hmList = document.getElementById("hmList");
const hmPhone = window.matchMedia("(max-width: 640px)");
const hmMarketType = document.getElementById("hmMarketType");
const hmPeriod = document.getElementById("hmPeriod");
const hmSizeBySel = document.getElementById("hmSizeBy");
const hmForceBtn = document.getElementById("hmForceBtn");
const hmError = document.getElementById("hmError");
const hmLoading = document.getElementById("hmLoading");
const hmTreemapWrap = document.getElementById("hmTreemapWrap");
const hmTreemapSvg = document.getElementById("hmTreemapSvg");
const hmEmpty = document.getElementById("hmEmpty");
const hmLegend = document.getElementById("hmLegend");
const hmFreshness = document.getElementById("hmFreshness");
const hmStats = document.getElementById("hmStats");
const marketPulse = document.getElementById("marketPulse");
const marketPulseGrid = document.getElementById("marketPulseGrid");
const marketPulseToggle = document.getElementById("marketPulseToggle");

// ─── Filter persistence ───

function hmSegment(select, label) {
  const group = document.createElement("div");
  group.className = "hm-segment";
  group.id = select.id + "Tabs";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", label);
  for (const option of select.options) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = hmText(option.value);
    btn.dataset.value = option.value;
    btn.onclick = () => {
      if (select.value === option.value) return;
      select.value = option.value;
      select.dispatchEvent(new Event("change"));
    };
    group.append(btn);
  }
  function sync() {
    for (const btn of group.children) {
      const chosen = btn.dataset.value === select.value;
      btn.setAttribute("aria-pressed", chosen);
      if (chosen && group.scrollWidth > group.clientWidth) {
        const offset = btn.getBoundingClientRect().left - group.getBoundingClientRect().left;
        if (offset < 0 || offset + btn.offsetWidth > group.clientWidth)
          group.scrollLeft += offset - (group.clientWidth - btn.offsetWidth) / 2;
      }
    }
  }
  select.hidden = true;
  select.after(group);
  select.addEventListener("change", sync);
  sync();
}

function hmSyncMarketControls() {
  const watch = hmMarketType.value === "watch";
  const global = hmMarketType.value === "global_stock";
  const caps = ["stock", "hk_stock"].includes(hmMarketType.value);
  hmSizeBySel.querySelector('[value="turnover"]').disabled = watch || global;
  hmSizeBySel.querySelector('[value="market_cap"]').disabled = !caps;
  if (hmSizeBySel.selectedOptions[0].disabled) {
    if (global) hmSizeBySel.value = "return";
    else hmSizeBySel.value = watch ? "equal" : "turnover";
  }
  _hmSizeBy = hmSizeBySel.value;
  document.getElementById("hmMeasureLabel").hidden = !/^\d+y$/.test(hmPeriod.value);
}

function saveHmFilters() {
  try {
    localStorage.setItem(HM_FILTER_STORAGE_KEY, JSON.stringify({
      market_type: hmMarketType.value, period: hmPeriod.value, size_by: hmSizeBySel.value,
      measure: hmMeasure.value, view: hmView.value, limit: hmLimit.dataset.choice
    }));
  } catch (_) { /* localStorage unavailable */ }
}

function restoreHmFilters() {
  hmLimit.value = hmPhone.matches ? "30" : "0";
  try {
    const prefs = JSON.parse(localStorage.getItem(HM_FILTER_STORAGE_KEY) || "{}");
    for (const [select, value] of [[hmMarketType,prefs.market_type], [hmPeriod,prefs.period],
        [hmSizeBySel,prefs.size_by], [hmMeasure,prefs.measure], [hmView,prefs.view], [hmLimit,prefs.limit]]) {
      if ([...select.options].some(option => option.value === value)) {
        select.value = value;
        if (select === hmLimit) select.dataset.choice = value;
      }
    }
  } catch (_) { /* Ignore invalid preferences. */ }
}

function hmClearResults(message) {
  hmHideTooltip();
  hmStats.style.display = hmLegend.style.display = hmTreemapWrap.style.display = "none";
  hmTreemapSvg.replaceChildren();
  hmList.replaceChildren();
  hmList.hidden = true;
  hmEmpty.textContent = message || "";
  hmEmpty.style.display = message ? "block" : "none";
}

let hmShown = [];
let hmMissing = 0;
let hmPreviewTimer, hmLeaveTimer, hmPreviewRequest;
const hmPreview = document.createElement("dialog");
hmPreview.id = "hmPreview";
hmPreview.setAttribute("aria-labelledby", "hmPreviewTitle");
document.body.append(hmPreview);

// ─── Helpers ───

function hmSetLoading(on) {
  hmLoading.style.display = on ? "flex" : "none";
  if (on) {
    hmError.style.display = "none";
    hmClearResults();
  }
}

function hmShowError(msg) {
  hmError.style.display = msg ? "block" : "none";
  hmError.textContent = msg || "";
}

function hmFormatTime(value) {
  var date = new Date(value);
  return value && !isNaN(date.getTime()) ? date.toLocaleString(__lang(), {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }) : "";
}

function hmQuoteLabel(item) {
  var stamp = hmFormatTime(item.quote_at || item.fetched_at);
  var label = item.quote_at ? __("heatmap.quotedAt") : __("heatmap.fetchedAt");
  var ext = "";
  if (item.extended_session && item.extended_change_pct != null) {
    var extVal = Number(item.extended_change_pct);
    var extSign = extVal > 0 ? "+" : "";
    var extKey = item.extended_session === "pre" ? "heatmap.preMarket" : "heatmap.postMarket";
    ext = __(extKey) + " " + extSign + extVal.toFixed(2) + "%";
  }
  if (item.stale || item.market_closed) {
    var status = __(item.stale ? "heatmap.cachedQuote" : "heatmap.lastSession");
    return [status, ext, item.quote_at ? stamp : item.trade_date, item.quote_at ? "" : (stamp && label + " " + stamp)]
      .filter(Boolean).join(" · ");
  }
  return [ext, stamp ? label + " " + stamp : (item.trade_date || "")].filter(Boolean).join(" · ");
}

function hmUpdateFreshness(result, requestFailed) {
  if (!hmFreshness) return;
  var items = result.data || [];
  var stamps = items.map(function (item) { return item.fetched_at; }).filter(Boolean).sort();
  var stamp = hmFormatTime(stamps[0] || result.as_of);
  var stale = requestFailed || items.some(function (item) { return item.stale; });
  var text = [stamp && __(result.period === "today" ? "heatmap.fetchedAt" : "heatmap.resultAsOf") + " " + stamp,
    stale && __("heatmap.cachedQuote")].filter(Boolean).join(" · ");
  hmFreshness.textContent = text;
  hmFreshness.classList.toggle("stale", stale);
  hmFreshness.style.display = text ? "" : "none";
}

function hmLocalizedName(d) {
  var isEnglish = typeof __lang === "function" && __lang() === "en";
  if (isEnglish) return d.name || HM_EN_NAMES[d.symbol] || "";
  return HM_ZH_NAMES[d.symbol] || d.name || HM_EN_NAMES[d.symbol] || "";
}

function hmFitLabel(text, maxWidth, fontSize) {
  if (!text) return "";
  var width = 0;
  var output = "";
  var limit = Math.max(0, maxWidth - fontSize);
  for (var i = 0; i < text.length; i++) {
    var code = text.charCodeAt(i);
    var charWidth = code > 255 ? fontSize : fontSize * 0.58;
    if (width + charWidth > limit) return output ? output + "…" : "";
    output += text[i];
    width += charWidth;
  }
  return output;
}

// ─── Global market pulse ───

function pulseFormatPrice(value) {
  if (value == null || !isFinite(value)) return "—";
  return new Intl.NumberFormat(typeof __lang === "function" && __lang() === "en" ? "en-US" : "zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: value > 0 && value < 0.01 ? 8 : 2,
  }).format(value);
}

function pulseColor(change) {
  var value = Number(change);
  var isRedUp = (typeof window.getColorScheme === "function" && window.getColorScheme() === "red_up");
  if (!isFinite(value) || Math.abs(value) < HM_DEAD_ZONE) {
    return { bg: "rgb(" + HM_NEUTRAL.join(",") + ")", text: "#fff" };
  }

  var isUp = value >= 0;
  var useGreen = isUp ? !isRedUp : isRedUp;
  var rgb = _pulseSemanticColor(
    Math.abs(value),
    useGreen ? PULSE_GREEN_COLORS : PULSE_RED_COLORS
  );
  return {
    bg: "rgb(" + Math.round(rgb[0]) + "," + Math.round(rgb[1]) + "," + Math.round(rgb[2]) + ")",
    text: "#fff",
  };
}

function renderMarketPulse(result) {
  if (!marketPulseGrid) return;
  _marketPulseData = result;
  var markets = result && Array.isArray(result.markets) ? result.markets : [];

  marketPulseGrid.innerHTML = markets.map(function (item, index) {
    var name = typeof __lang === "function" && __lang() === "en" ? item.name_en : item.name;
    if (item.error || item.price == null) {
      return '<div class="market-pulse-card" title="' + escapeHtml(item.error || "") + '">' +
        '<div class="market-pulse-card-top"><span class="market-pulse-name">' + escapeHtml(name || item.symbol) + '</span>' +
        '<span class="market-pulse-market">' + escapeHtml(item.market || "") + '</span></div>' +
        '<div class="market-pulse-error">' + __("heatmap.pulseUnavailable") + '</div></div>';
    }

    var change = Number(item.change_pct || 0);
    var direction = change > 0 ? "pulse-up" : change < 0 ? "pulse-down" : "";
    var color = pulseColor(change);
    var sign = change > 0 ? "+" : "";
    var quoteLabel = hmQuoteLabel(item);
    return '<button type="button" class="market-pulse-card market-pulse-card-colored ' + direction + '" data-pulse-index="' + index + '"' +
      ' style="--pulse-bg:' + color.bg + '"' +
      ' title="' + escapeHtml([item.source, quoteLabel].filter(Boolean).join(" · ")) + '">' +
      '<span class="market-pulse-card-top"><span class="market-pulse-name">' + escapeHtml(name || item.symbol) + '</span>' +
      '<span class="market-pulse-market">' + escapeHtml(item.market || "") + '</span></span>' +
      '<span class="market-pulse-price">' + pulseFormatPrice(item.price) + '</span>' +
      '<span class="market-pulse-foot"><span class="market-pulse-change ' + direction + '">' + (item.change_pct == null ? "—" : sign + change.toFixed(2) + "%") + '</span>' +
      '<span class="market-pulse-date">' + escapeHtml(quoteLabel) + '</span></span></button>';
  }).join("");

  marketPulseGrid.querySelectorAll("[data-pulse-index]").forEach(function (card) {
    card.addEventListener("click", function () {
      var item = markets[parseInt(card.dataset.pulseIndex, 10)];
      if (item) hmJumpToDetail(item);
    });
  });
}

async function fetchMarketPulse(force, background) {
  if (!marketPulseGrid || typeof MARKET_PULSE_ENDPOINT === "undefined") return;
  if (_pulseRequest) {
    if (background) return;
    _pulseRequest.abort();
  }
  var controller = new AbortController();
  _pulseRequest = controller;
  try {
    var response = await fetch(MARKET_PULSE_ENDPOINT + (force ? "?force=true" : ""), {
      headers: { "Accept": "application/json" }, signal: controller.signal,
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    var result = await response.json();
    if (_pulseRequest === controller) renderMarketPulse(result);
  } catch (error) {
    if (controller.signal.aborted) return;
    if (_marketPulseData) {
      renderMarketPulse(Object.assign({}, _marketPulseData, {
        markets: _marketPulseData.markets.map(function (item) {
          return Object.assign({}, item, { stale: true });
        }),
      }));
    } else {
      marketPulseGrid.innerHTML = '<div class="market-pulse-card"><div class="market-pulse-error">' + __("heatmap.pulseUnavailable") + '</div></div>';
    }
  } finally {
    if (_pulseRequest === controller) _pulseRequest = null;
  }
}

// ─── Responsive dimensions ───

function hmGetDims() {
  var cw = hmTreemapWrap.clientWidth || 1000;
  var isMobile = cw < 640;
  var vbW = isMobile ? Math.max(320,cw) : 1280;
  // Mobile height grows with the number of tiles, keeping text legible.
  var aspect = isMobile ? Math.min(3, Math.max(0.68, Math.ceil(hmShown.length / 5) * 0.24)) : 0.58;
  var vbH = Math.round(vbW * aspect);
  return { w: vbW, h: vbH, isMobile: isMobile };
}

// ─── Size weight ───

function hmWeight(d) {
  if (_hmSizeBy === "equal") return 1;
  if (_hmSizeBy === "market_cap") return (d.market_cap && d.market_cap > 0) ? d.market_cap : 0;
  if (_hmSizeBy === "return") return d.return_pct != null ? Math.abs(d.return_pct) : 0;
  return (d.turnover && d.turnover > 0) ? d.turnover : 0;
}

// ─── Squarified Treemap Layout ───
//
// Bruls/Huizing/van Wijk squarified algorithm: keeps tiles as close to square
// as possible, giving the regular mosaic look of pro market heatmaps instead of
// the top-heavy banner that a row-strip layout produces. Items must be sorted
// by weight descending before calling.

function _hmWorstRatio(row, rowSum, side) {
  // side = the fixed length of the current strip; returns worst aspect ratio.
  var max = -Infinity, min = Infinity;
  for (var i = 0; i < row.length; i++) {
    var w = row[i].weight;
    if (w > max) max = w;
    if (w < min) min = w;
  }
  var s2 = rowSum * rowSum;
  var side2 = side * side;
  return Math.max((side2 * max) / s2, s2 / (side2 * min));
}

function layoutStripTreemap(items, x, y, w, h) {
  if (!items.length || w <= 0 || h <= 0) return [];

  var totalWeight = 0;
  var normalized = items.map(function (it) {
    var wt = it.weight || 0;
    totalWeight += wt;
    return { item: it, weight: wt };
  });
  if (totalWeight === 0) {
    normalized.forEach(function (n) { n.weight = 1; });
    totalWeight = normalized.length;
  }

  // Keep low-weight assets selectable, including zero-change or missing-volume tiles.
  const floor = totalWeight / items.length * (hmPhone.matches ? 0.55 : 0.08);
  for (const entry of normalized) entry.weight = Math.max(entry.weight, floor);
  totalWeight = normalized.reduce((sum, entry) => sum + entry.weight, 0);

  // Scale weights to area (w*h) so geometry math is in pixel² units.
  var area = w * h;
  var scale = area / totalWeight;
  normalized.forEach(function (n) { n.weight = n.weight * scale; });

  var result = [];
  // Free rectangle we keep carving strips off of.
  var rx = x, ry = y, rw = w, rh = h;
  var idx = 0;
  var n = normalized.length;

  while (idx < n) {
    var shortSide = Math.min(rw, rh);
    var row = [normalized[idx]];
    var rowSum = normalized[idx].weight;
    var worst = _hmWorstRatio(row, rowSum, shortSide);
    var next = idx + 1;

    // Grow the strip while it keeps tiles squarer.
    while (next < n) {
      var trySum = rowSum + normalized[next].weight;
      var tryRow = row.concat([normalized[next]]);
      var tryWorst = _hmWorstRatio(tryRow, trySum, shortSide);
      if (tryWorst > worst) break;
      row = tryRow; rowSum = trySum; worst = tryWorst; next++;
    }

    // Lay the strip along the shorter side, stacked on the longer side.
    var stripThick = shortSide > 0 ? (rowSum / shortSide) : 0;
    if (rw <= rh) {
      // strip is a row across the top, height = stripThick
      var cx = rx;
      for (var i = 0; i < row.length; i++) {
        var cw = stripThick > 0 ? (row[i].weight / stripThick) : (rw / row.length);
        result.push({ x: cx, y: ry, w: cw, h: stripThick, item: row[i].item });
        cx += cw;
      }
      ry += stripThick; rh -= stripThick;
    } else {
      // strip is a column down the left, width = stripThick
      var cy = ry;
      for (var j = 0; j < row.length; j++) {
        var ch = stripThick > 0 ? (row[j].weight / stripThick) : (rh / row.length);
        result.push({ x: rx, y: cy, w: stripThick, h: ch, item: row[j].item });
        cy += ch;
      }
      rx += stripThick; rw -= stripThick;
    }
    idx = next;
  }

  return result;
}

// ─── Color Mapping (all-white text; hue follows color scheme) ───
//
// Discrete 5-stop palettes interpolated in RGB — keeps deep cells "vivid red"
// instead of the muddy maroon a raw HSL ramp produces, and pins near-zero to a
// clean neutral slate instead of a washed-out pink. Mirrors the look of
// professional market heatmaps (Finviz / TradingView).

var HM_NEUTRAL = [108, 112, 122];               // near-zero slate (dead zone)
// 0% (light) → 100% (deep) intensity. Greens & reds tuned to stay luminous.
var HM_GREEN_RAMP = [
  [86, 196, 120], [55, 178, 96], [34, 158, 78], [22, 134, 66], [16, 110, 56],
];
var HM_RED_RAMP = [
  [233, 110, 104], [222, 78, 72], [206, 52, 50], [183, 38, 40], [156, 30, 34],
];
var HM_DEAD_ZONE = 0.3;                          // |return%| below this = neutral

// Market-pulse semantic stops: mild, notable, large, severe, extreme. Once a
// move leaves the neutral dead zone it stays on a clean hue; severity is shown
// through lightness/depth, never by blending red/green into muddy slate.
var PULSE_COLOR_STOPS = [0.3, 1, 2, 4, 6, 8];
var PULSE_GREEN_COLORS = [
  [86, 196, 120], [72, 184, 108], [55, 168, 94], [34, 148, 78], [22, 128, 66], [16, 110, 56],
];
var PULSE_RED_COLORS = [
  [233, 110, 104], [224, 91, 86], [210, 69, 67], [190, 49, 50], [173, 38, 41], [156, 30, 34],
];

function _hmLerp(a, b, t) { return a + (b - a) * t; }

function _hmRampColor(ramp, intensity) {
  // intensity 0..1 → blend from neutral through the ramp stops.
  if (intensity <= 0) return HM_NEUTRAL.slice();
  var stops = [HM_NEUTRAL].concat(ramp);          // anchor low end at neutral
  var seg = (stops.length - 1) * Math.min(intensity, 1);
  var lo = Math.floor(seg);
  var hi = Math.min(lo + 1, stops.length - 1);
  var t = seg - lo;
  return [
    _hmLerp(stops[lo][0], stops[hi][0], t),
    _hmLerp(stops[lo][1], stops[hi][1], t),
    _hmLerp(stops[lo][2], stops[hi][2], t),
  ];
}

function _pulseSemanticColor(magnitude, colors) {
  if (magnitude <= PULSE_COLOR_STOPS[0]) return colors[0].slice();
  for (var i = 1; i < PULSE_COLOR_STOPS.length; i++) {
    if (magnitude <= PULSE_COLOR_STOPS[i]) {
      var low = PULSE_COLOR_STOPS[i - 1];
      var high = PULSE_COLOR_STOPS[i];
      var t = (magnitude - low) / (high - low);
      return [
        _hmLerp(colors[i - 1][0], colors[i][0], t),
        _hmLerp(colors[i - 1][1], colors[i][1], t),
        _hmLerp(colors[i - 1][2], colors[i][2], t),
      ];
    }
  }
  return colors[colors.length - 1].slice();
}

function hmColor(returnPct, maxAbs) {
  var isRedUp = (typeof window.getColorScheme === 'function' && window.getColorScheme() === 'red_up');

  if (returnPct == null || isNaN(returnPct) || maxAbs === 0) {
    return { bg: "rgb(" + HM_NEUTRAL.join(",") + ")", text: "#fff" };
  }

  var abs = Math.abs(returnPct);
  if (abs < HM_DEAD_ZONE) {
    return { bg: "rgb(" + HM_NEUTRAL.join(",") + ")", text: "#fff" };
  }

  var raw = Math.min(abs / maxAbs, 1);
  var intensity = Math.pow(raw, 0.55);           // gently amplify small moves
  var isUp = returnPct >= 0;
  var useGreen = isUp ? !isRedUp : isRedUp;
  var rgb = _hmRampColor(useGreen ? HM_GREEN_RAMP : HM_RED_RAMP, intensity);

  return {
    bg: "rgb(" + Math.round(rgb[0]) + "," + Math.round(rgb[1]) + "," + Math.round(rgb[2]) + ")",
    text: "#fff",
  };
}

// ─── Formatting ───

function hmFormatPct(val) {
  if (val == null || isNaN(val)) return "—";
  var sign = val > 0 ? "+" : "";
  return sign + val.toFixed(2) + "%";
}

function hmFormatBig(val) {
  if (val == null || isNaN(val)) return "—";
  if (val >= 1e12) return (val / 1e12).toFixed(2) + "T";
  if (val >= 1e9) return (val / 1e9).toFixed(2) + "B";
  if (val >= 1e6) return (val / 1e6).toFixed(2) + "M";
  if (val >= 1e3) return (val / 1e3).toFixed(2) + "K";
  return val.toFixed(0);
}

// ─── SVG Rendering ───

function renderTreemap(result, animate) {
  const data = result.data || [];
  const annual = !hmMeasure.parentElement.hidden && hmMeasure.value === "annual";
  const prepared = [];
  const favorites = hmMarketType.value === "watch" ? gahResearch.favorites() : [];
  const names = new Map(favorites.map(x => [x.type + ":" + x.symbol,x.name]));
  const isGlobalPreview = result.market_type === "global_stock";
  for (const row of data) {
    const pct = annual ? row.annualized_pct : row.return_pct;
    if (!Number.isFinite(pct)) continue;
    const d = {...row, return_pct:pct, name:row.name || names.get(row.type + ":" + row.symbol)};
    prepared.push({...d, weight:hmWeight(d)});
  }
  hmMissing = Math.max(favorites.length,data.length) - prepared.length;
  if (!prepared.length) {
    hmClearResults(__("heatmap.errorNoData") + (hmMissing ? " · " + hmText("missing",{n:hmMissing}) : ""));
    return;
  }
  prepared.sort((a,b) => b.weight - a.weight);
  if (+hmLimit.value) prepared.splice(+hmLimit.value);
  hmShown = prepared;
  hmEmpty.style.display = "none";
  renderHmStats(prepared, animate);
  hmList.hidden = hmView.value !== "list";
  hmTreemapWrap.style.display = hmList.hidden ? "" : "none";
  if (!hmList.hidden) {
    hmLegend.style.display = "none";
    renderHmList(prepared);
    return;
  }
  hmTreemapWrap.classList.remove("hm-entering");
  if (animate) {
    void hmTreemapWrap.offsetWidth;
    hmTreemapWrap.classList.add("hm-entering");
  }

  var maxAbs = 0;
  prepared.forEach(function (d) { if (d.return_pct != null) maxAbs = Math.max(maxAbs, Math.abs(d.return_pct)); });
  if (maxAbs === 0) maxAbs = 5;

  var dims = hmGetDims();
  var svgW = dims.w, svgH = dims.h, pad = dims.isMobile ? 0 : 5, gap = dims.isMobile ? 2 : 4;
  var rects = layoutStripTreemap(prepared, pad, pad, svgW - pad * 2, svgH - pad * 2);

  hmTreemapSvg.setAttribute("viewBox", "0 0 " + svgW + " " + svgH);

  var svgParts = [];
  svgParts.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + svgW + ' ' + svgH + '" class="hm-treemap-svg-inner">');

  // Defs: top sheen overlay (volume) + drop shadow for label legibility.
  svgParts.push('<defs>');
  svgParts.push('<linearGradient id="hmSheen" x1="0" y1="0" x2="0" y2="1">');
  svgParts.push('<stop offset="0%" stop-color="#fff" stop-opacity="0.14"/>');
  svgParts.push('<stop offset="42%" stop-color="#fff" stop-opacity="0.03"/>');
  svgParts.push('<stop offset="100%" stop-color="#000" stop-opacity="0.12"/>');
  svgParts.push('</linearGradient>');
  svgParts.push('<filter id="hmLabelShadow" x="-20%" y="-20%" width="140%" height="140%">');
  svgParts.push('<feDropShadow dx="0" dy="0.6" stdDeviation="0.7" flood-color="#000" flood-opacity="0.45"/>');
  svgParts.push('</filter>');
  svgParts.push('</defs>');

  var tooltipData = {};

  for (var i = 0; i < rects.length; i++) {
    var r = rects[i];
    var d = r.item;
    var color = hmColor(d.return_pct, maxAbs);
    var rx = r.x + gap / 2;
    var ry = r.y + gap / 2;
    var rw = Math.max(r.w - gap, 2);
    var rh = Math.max(r.h - gap, 2);
    var delay = animate ? Math.min(i * 22, 600) : 0;
    var radius = Math.min(6, rw / 2, rh / 2);

    // Group so fill, sheen and labels pop together as one tile.
    var gStyle = animate ? (' style="animation-delay:' + delay + 'ms"') : '';
    svgParts.push('<g class="hm-cell" id="hm-cell-' + i + '"' + gStyle);
    svgParts.push(' data-symbol="' + escapeHtml(d.symbol) + '" data-type="' + escapeHtml(d.type) + '" data-name="' + escapeHtml(d.name || '') + '" data-market="' + escapeHtml(d.market || '') + '">');

    var rectAttrs = ' x="' + rx.toFixed(1) + '" y="' + ry.toFixed(1) + '"' +
      ' width="' + rw.toFixed(1) + '" height="' + rh.toFixed(1) + '" rx="' + radius.toFixed(1) + '"';
    // Base fill
    svgParts.push('<rect' + rectAttrs + ' fill="' + color.bg + '"/>');
    // Top sheen → volume
    svgParts.push('<rect' + rectAttrs + ' fill="url(#hmSheen)"/>');
    // Inner hairline stroke → crisp edge
    svgParts.push('<rect' + rectAttrs + ' fill="none" stroke="rgba(255,255,255,0.10)" stroke-width="1"/>');

    // Compact market badge makes the cross-region preview understandable at a glance.
    if (isGlobalPreview && d.market && rw >= 96 && rh >= 72) {
      svgParts.push('<text x="' + (rx + rw - 7).toFixed(1) + '" y="' + (ry + 12).toFixed(1) + '" text-anchor="end" font-size="8" font-weight="700" fill="rgba(255,255,255,0.74)" filter="url(#hmLabelShadow)" class="hm-label">' + escapeHtml(d.market) + '</text>');
    }

    // Labels (3 tiers) — always white, shadowed for legibility
    var minW = dims.isMobile ? 30 : d.symbol.length * 7.4 + 16;
    if (rw >= minW && rh >= 22) {
      var isLarge = rw >= 130 && rh >= 52;
      var isMedium = rw >= 72 && rh >= 36;
      var cx = rx + rw / 2;
      var labelDelay = animate ? (delay + 90) : 0;
      var labelStyle = animate ? (' style="animation-delay:' + labelDelay + 'ms"') : '';

      var localizedName = hmLocalizedName(d);
      var hasNameRoom = localizedName && rw >= 96 && rh >= 56;
      if (dims.isMobile && !hasNameRoom) {
        const code = d.symbol.replace(/\.HK$/, "");
        const font = Math.min(13, (rw - 3) / (code.length * 0.68));
        const showPct = rh >= 33 && rw >= 44;
        svgParts.push('<text x="' + cx + '" y="' + (ry + rh * (showPct ? 0.34 : 0.5)) + '" text-anchor="middle" dominant-baseline="central" font-size="' + font + '" font-weight="700" fill="white" class="hm-label">' + escapeHtml(code) + '</text>');
        if (showPct) svgParts.push('<text x="' + cx + '" y="' + (ry + rh * 0.69) + '" text-anchor="middle" dominant-baseline="central" font-size="' + Math.min(11, (rw-3) / (hmFormatPct(d.return_pct).length * 0.61)) + '" fill="white" class="hm-label">' + hmFormatPct(d.return_pct) + '</text>');
      } else if (hasNameRoom) {
        var symbolSize = isLarge ? 14 : 12;
        var nameSize = isLarge ? 10 : 9;
        var returnSize = isLarge ? 16 : 12;
        var fittedName = hmFitLabel(localizedName, rw - 16, nameSize);
        svgParts.push('<text x="' + cx.toFixed(1) + '" y="' + (ry + rh * 0.25).toFixed(1) + '" text-anchor="middle" dominant-baseline="middle" font-size="' + symbolSize + '" font-weight="700" fill="#fff" filter="url(#hmLabelShadow)" class="hm-label"' + labelStyle + '>' + escapeHtml(d.symbol) + '</text>');
        svgParts.push('<text x="' + cx.toFixed(1) + '" y="' + (ry + rh * 0.50).toFixed(1) + '" text-anchor="middle" dominant-baseline="middle" font-size="' + nameSize + '" font-weight="500" fill="rgba(255,255,255,0.92)" filter="url(#hmLabelShadow)" class="hm-label"' + labelStyle + '>' + escapeHtml(fittedName) + '</text>');
        svgParts.push('<text x="' + cx.toFixed(1) + '" y="' + (ry + rh * 0.76).toFixed(1) + '" text-anchor="middle" dominant-baseline="middle" font-size="' + returnSize + '" font-weight="700" fill="#fff" filter="url(#hmLabelShadow)" class="hm-label"' + labelStyle + '>' + escapeHtml(hmFormatPct(d.return_pct)) + '</text>');
      } else if (isLarge) {
        svgParts.push('<text x="' + cx.toFixed(1) + '" y="' + (ry + rh * 0.40).toFixed(1) + '" text-anchor="middle" dominant-baseline="middle" font-size="14" font-weight="600" fill="#fff" filter="url(#hmLabelShadow)" class="hm-label"' + labelStyle + '>' + escapeHtml(d.symbol) + '</text>');
        svgParts.push('<text x="' + cx.toFixed(1) + '" y="' + (ry + rh * 0.66).toFixed(1) + '" text-anchor="middle" dominant-baseline="middle" font-size="17" font-weight="700" fill="#fff" filter="url(#hmLabelShadow)" class="hm-label"' + labelStyle + '>' + escapeHtml(hmFormatPct(d.return_pct)) + '</text>');
      } else if (isMedium) {
        svgParts.push('<text x="' + cx.toFixed(1) + '" y="' + (ry + rh * 0.38).toFixed(1) + '" text-anchor="middle" dominant-baseline="middle" font-size="12" font-weight="600" fill="#fff" filter="url(#hmLabelShadow)" class="hm-label"' + labelStyle + '>' + escapeHtml(d.symbol) + '</text>');
        svgParts.push('<text x="' + cx.toFixed(1) + '" y="' + (ry + rh * 0.68).toFixed(1) + '" text-anchor="middle" dominant-baseline="middle" font-size="13" font-weight="700" fill="#fff" filter="url(#hmLabelShadow)" class="hm-label"' + labelStyle + '>' + escapeHtml(hmFormatPct(d.return_pct)) + '</text>');
      } else {
        svgParts.push('<text x="' + cx.toFixed(1) + '" y="' + (ry + rh / 2).toFixed(1) + '" text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="600" fill="#fff" filter="url(#hmLabelShadow)" class="hm-label"' + labelStyle + '>' + escapeHtml(d.symbol) + '</text>');
      }
    }

    svgParts.push('</g>');
    tooltipData[i] = d;
  }

  svgParts.push('</svg>');
  hmTreemapSvg.innerHTML = svgParts.join("");

  // Hover → HTML tooltip, Click → open details
  for (var i = 0; i < rects.length; i++) {
    (function (idx) {
      var cell = hmTreemapSvg.querySelector("#hm-cell-" + idx);
      if (!cell) return;
      hmBindPreview(cell, tooltipData[idx], () => hmJumpToDetail(tooltipData[idx], result.market_type));
    })(i);
  }

  renderHmLegend(maxAbs, prepared);

  // Trigger return-ranked breathing effect after initial animation completes
  if (animate) {
    setTimeout(function () { hmTriggerBreathing(prepared); }, 800);
  }
}

// ─── Breathing effect: highlight tiles by return% descending ───

function hmTriggerBreathing(prepared) {
  // Sort by return descending (biggest gainers first)
  var sorted = prepared.slice().sort(function (a, b) {
    return (b.return_pct || 0) - (a.return_pct || 0);
  });

  var totalDuration = 5000; // 5s total
  var perItem = totalDuration / sorted.length;

  sorted.forEach(function (item, idx) {
    var cellId = "hm-cell-" + prepared.indexOf(item);
    var cell = document.getElementById(cellId);
    if (!cell) return;

    var delay = idx * perItem;
    setTimeout(function () {
      cell.classList.add("hm-breathing");
      setTimeout(function () { cell.classList.remove("hm-breathing"); }, 800);
    }, delay);
  });
}

// The server only includes the current tab. Navigate to a real detail URL.
function hmJumpToDetail(d, marketType) {
  if (!d || !d.symbol) return;
  var url = new URL(__langPath("/detail", __lang()), location.origin);
  url.searchParams.set("symbol", d.symbol);
  url.searchParams.set("type", marketType || d.type || "stock");
  location.assign(url);
}

function hmTone(value) {
  return value > 0 ? "hm-stat-up" : value < 0 ? "hm-stat-down" : "";
}

function renderHmList(rows) {
  hmList.replaceChildren();
  for (const d of rows) {
    const row = document.createElement("button");
    row.className = "hm-line";
    const price = d.price == null ? "—" : pulseFormatPrice(d.price) + " " + (d.turnover_currency || "");
    row.innerHTML = `<span><b>${escapeHtml(d.symbol)}</b><small>${escapeHtml(hmLocalizedName(d))}</small></span>
      <span>${escapeHtml(price)}<small>${escapeHtml(hmQuoteLabel(d) || "")}</small></span>
      <b class="${hmTone(d.return_pct)}">${hmFormatPct(d.return_pct)}</b>`;
    hmBindPreview(row, d, () => hmJumpToDetail(d, d.type));
    hmList.append(row);
  }
}

function hmHideTooltip() {
  clearTimeout(hmPreviewTimer);
  clearTimeout(hmLeaveTimer);
  hmPreviewRequest?.abort();
  hmPreview.close();
}
function hmLeave() {
  clearTimeout(hmPreviewTimer);
  hmLeaveTimer = setTimeout(hmHideTooltip, 220);
}
hmPreview.onpointerenter = () => { clearTimeout(hmLeaveTimer); clearTimeout(hmPreviewTimer); };
hmPreview.onpointerleave = () => { if (!hmPreview.matches(":modal")) hmLeave(); };
hmPreview.oncancel = hmHideTooltip;
hmPreview.onclick = e => {
  if (e.target === hmPreview && e.clientY < hmPreview.getBoundingClientRect().top) hmHideTooltip();
};
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && hmPreview.open) hmHideTooltip();
});

function hmBindPreview(cell, d, navigate) {
  cell.setAttribute("role", hmPhone.matches ? "button" : "link");
  cell.setAttribute("tabindex", "0");
  cell.setAttribute("aria-label", d.symbol);
  cell.setAttribute("aria-description", hmFormatPct(d.return_pct));
  cell.onpointerenter = e => {
    if (e.pointerType !== "mouse" || hmPhone.matches || hmPreview.matches(":modal")) return;
    clearTimeout(hmPreviewTimer);
    clearTimeout(hmLeaveTimer);
    const {clientX,clientY} = e;
    hmPreviewTimer = setTimeout(() => showHmPreview(d, clientX, clientY), 260);
  };
  cell.onpointerleave = e => { if (e.pointerType === "mouse" && !hmPreview.matches(":modal")) hmLeave(); };
  cell.onclick = e => {
    if (hmPhone.matches || e.pointerType === "touch" || !matchMedia("(hover: hover)").matches) showHmPreview(d);
    else navigate();
  };
  if (cell.tagName !== "BUTTON") cell.onkeydown = event => {
    if (event.key === "Enter" && !hmPhone.matches) navigate();
    else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      showHmPreview(d);
    }
  };
}

const hmHistoryCache = new Map();
async function loadHmPreview(d, target) {
  const key = d.type + ":" + d.symbol;
  const request = hmPreviewRequest = new AbortController();
  try {
    let stats = hmHistoryCache.get(key);
    if (!stats || stats.expires < Date.now()) {
      const resp = await fetch(HEATMAP_ENDPOINT + "-preview", {
        method:"POST", headers:{"Content-Type":"application/json"}, signal:request.signal,
        body:JSON.stringify({type:d.type,symbol:d.symbol})
      });
      if (!resp.ok) throw Error();
      stats = await resp.json();
      if (request.signal.aborted || !stats.line?.length) throw Error();
      hmHistoryCache.set(key, {...stats, expires:Date.now()+300000});
    }
    const line = stats.line;
    const low = Math.min(...line), high = Math.max(...line);
    const points = line.map((v,i) => [i * 296 / (line.length - 1 || 1), high === low ? 36 : 68 - (v-low)*64/(high-low)].join(",")).join(" ");
    const metrics = ["month","year","1y","peak"].map(k =>
      `<span>${hmText(k)}<b class="${hmTone(stats[k])}">${hmFormatPct(stats[k])}</b></span>`).join("");
    target.innerHTML = `<small>${hmText("trend")}</small>
      <svg viewBox="-2 0 300 72" role="img" aria-label="${hmText("trend")}">
        <polyline class="${hmTone(line.at(-1)-line[0])}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" points="${points}"/>
      </svg><div>${metrics}</div><small>${hmText("history", {date:escapeHtml(stats.as_of)})}</small>`;
  } catch (_) {
    if (!request.signal.aborted) target.textContent = hmText("info");
  }
}

function showHmPreview(d, x, y) {
  hmHideTooltip();
  const modal = x === undefined;
  const price = d.price == null ? "" : pulseFormatPrice(d.price) + " " + (d.turnover_currency || "");
  const measureLabel = hmMeasure.parentElement.hidden ? "" : " " + hmText(hmMeasure.value);
  const meta = [hmQuoteLabel(d),d.turnover != null && __("heatmap.tooltipTurnover") + " " + hmFormatBig(d.turnover) + " " + d.turnover_currency,
    d.market_cap && __("heatmap.tooltipMarketCap") + " " + hmFormatBig(d.market_cap) + " " + (d.market_cap_currency || d.turnover_currency)].filter(Boolean);
  hmPreview.innerHTML = `<header><strong id="hmPreviewTitle">${escapeHtml(d.symbol)}</strong><span>${escapeHtml(hmLocalizedName(d))}</span>
    <button aria-label="${__("research.close")}">×</button></header>
    <div class="hm-price">${escapeHtml(price)} <b class="${hmTone(d.return_pct)}">${hmText(hmPeriod.value)}${measureLabel} ${hmFormatPct(d.return_pct)}</b></div>
    <small>${escapeHtml(meta.join(" · "))}</small>
    <div class="hm-mini">${__("heatmap.fetching")}</div>
    <div class="hm-actions"></div>`;
  hmPreview.querySelector("button").onclick = hmHideTooltip;
  const actions = hmPreview.querySelector(".hm-actions");
  gahResearch.actions(actions, d);
  for (const a of actions.querySelectorAll("a")) a.textContent = __("research.quick." + new URL(a.href).pathname.split("/").pop());
  hmPreview.querySelector("header button").before(actions.querySelector("button"));
  hmPreview.style.left = hmPreview.style.top = "";
  if (modal) hmPreview.showModal();
  else {
    // A hover preview must not take keyboard focus from the page.
    hmPreview.setAttribute("open", "");
    const w = hmPreview.offsetWidth;
    hmPreview.style.left = Math.max(6, x + w + 16 > innerWidth ? x - w - 8 : x + 8) + "px";
    hmPreview.style.top = Math.max(6, Math.min(y-45, innerHeight - hmPreview.offsetHeight - 18)) + "px";
  }
  loadHmPreview(d, hmPreview.querySelector(".hm-mini"));
}

// ─── Legend ───

function renderHmLegend(maxAbs, prepared) {
  if (!hmLegend) return;
  hmLegend.style.display = "flex";

  // Discrete 5-stop legend matching the ramp palette.
  var stops = [
    { label: '< -' + (maxAbs * 0.7).toFixed(1) + '%', pct: -maxAbs },
    { label: '-' + (maxAbs * 0.4).toFixed(1) + '%', pct: -maxAbs * 0.5 },
    { label: '±' + HM_DEAD_ZONE.toFixed(1) + '%', pct: 0 },
    { label: '+' + (maxAbs * 0.4).toFixed(1) + '%', pct: maxAbs * 0.5 },
    { label: '> +' + (maxAbs * 0.7).toFixed(1) + '%', pct: maxAbs },
  ];

  var sizeLabel = _hmSizeBy === "equal" ? hmText("equal") : _hmSizeBy === "market_cap" ? __("heatmap.sizeByMarketCap")
    : _hmSizeBy === "return" ? __("heatmap.sizeByReturn") : __("heatmap.sizeByTurnover");

  var noData = prepared.every(function (d) { return !d.weight; });

  var html = '';
  for (var i = 0; i < stops.length; i++) {
    var color = hmColor(stops[i].pct, maxAbs).bg;
    html += '<div class="hm-legend-cell" style="background:' + color + ';"></div>';
    html += '<span class="hm-legend-label">' + stops[i].label + '</span>';
    if (i < stops.length - 1) html += '<span class="hm-legend-sep">·</span>';
  }
  html += '<span class="hm-legend-sep">·</span>';
  html += '<span class="hm-legend-seg">' + __("heatmap.legendSizeHint") + ' ' + sizeLabel + '</span>';
  if (noData) {
    html += '<span class="hm-legend-sep">·</span>';
    html += '<span class="hm-legend-seg">' + __("heatmap.legendNoData") + '</span>';
  }
  hmLegend.innerHTML = html;
}

// ─── Overview Stats ───

function renderHmStats(prepared, animate) {
  if (!hmStats || !prepared || !prepared.length) {
    if (hmStats) hmStats.style.display = "none";
    return;
  }

  const sorted = [...prepared].sort((a,b) => a.return_pct - b.return_pct);
  const n = sorted.length;
  const count = test => sorted.filter(x => test(x.return_pct)).length;
  const up = count(v => v > 0), down = count(v => v < 0), flat = n-up-down;
  const median = (sorted[Math.floor((n-1)/2)].return_pct + sorted[Math.floor(n/2)].return_pct) / 2;
  const best = sorted[n-1], worst = sorted[0];
  const leader = (label, d) => `<button class="hm-leader" data-rank="${label}">${hmText(label)}
      <b class="${hmTone(d.return_pct)}">${escapeHtml(d.symbol)} ${hmFormatPct(d.return_pct)}</b></button>`;
  const html = `<div class="hm-breadth">
    <div><span>${hmText("shown",{n})}</span> <b class="hm-stat-up">${hmText("rise")} ${up}</b>
      <span>${hmText("flat")} ${flat}</span> <b class="hm-stat-down">${hmText("fall")} ${down}</b>
      <span>${hmText("median")} <b class="${hmTone(median)}">${hmFormatPct(median)}</b></span></div>
    <div class="hm-ratio"><i style="width:${up/n*100}%"></i><i style="width:${down/n*100}%"></i></div></div>
    <div class="hm-leaders">${up ? leader("best",best) : ""}${down ? leader("worst",worst) : ""}</div>
    <details class="hm-extra"><summary>${hmText("spread")}${hmMissing ? " · " + hmText("missing",{n:hmMissing}) : ""}</summary>
      <div>${hmText("largeUp")} ${count(v => v>3)} · ${hmText("largeDown")} ${count(v => v< -3)} · ${__("heatmap.statsAvg")} ${hmFormatPct(sorted.reduce((a,x)=>a+x.return_pct,0)/n)}</div>
      <div>${hmText("limits")}</div><div class="hm-extremes"></div></details>`;
  hmStats.classList.remove("hm-stats-entering");
  if (animate) {
    void hmStats.offsetWidth;
    hmStats.classList.add("hm-stats-entering");
  }
  const expanded = hmStats.querySelector("details")?.open;
  hmStats.innerHTML = html;
  hmStats.querySelector("details").open = !!expanded;
  hmStats.querySelectorAll(".hm-leader").forEach(btn => btn.onclick = () =>
    showHmPreview(btn.dataset.rank === "best" ? best : worst));
  renderHmExtremes(hmStats.querySelector(".hm-extremes"), prepared);
  hmStats.style.display = "flex";
}

// Today's tiles use live quotes. Fetch daily histories only on explicit demand.
function renderHmExtremes(container, rows) {
  function display(items) {
    const counts = (key) => {
      const eligible = items.filter(x => typeof x[key] === "boolean");
      return eligible.length ? eligible.filter(x => x[key]).length + "/" + eligible.length : "—";
    };
    container.textContent = hmText("yearHigh") + " " + counts("year_high") + " · " + hmText("deepLoss") + " " + counts("deep_loss");
  }
  if (rows.some(x => x.deep_loss != null)) return display(rows);
  const button = document.createElement("button");
  button.textContent = hmText("moreStats");
  button.onclick = async () => {
    button.disabled = true;
    button.textContent = __("heatmap.fetching");
    try {
      const response = await fetch(HEATMAP_ENDPOINT, {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({period:"1y",symbols:rows.map(({symbol,type}) => ({symbol,type}))})
      });
      if (!response.ok) throw Error();
      display((await response.json()).data);
    } catch (_) {
      button.disabled = false;
      button.textContent = hmText("moreStats") + " · " + hmText("info");
    }
  };
  container.append(button);
}

// ─── Data Fetching ───

function hasMarketCapData() {
  return _hmLastData && _hmLastData.data && _hmLastData.data.some(function (d) { return d.market_cap != null; });
}

async function fetchHeatmap(force, background) {
  if (_hmRequest) {
    if (background) return;
    _hmRequest.abort();
  }
  var controller = new AbortController();
  _hmRequest = controller;
  hmShowError(null);
  if (!background) {
    hmSetLoading(true);
    if (hmFreshness) hmFreshness.style.display = "none";
  }

  var body = {
    symbols: [],
    market_type: hmMarketType.value,
    period: hmPeriod.value,
    include_market_cap: _hmSizeBy === "market_cap",
  };
  if (hmMarketType.value === "watch") {
    delete body.market_type;
    body.symbols = gahResearch.favorites().map(({symbol,type}) => ({symbol,type}));
    if (!body.symbols.length) {
      _hmRequest = _hmLastData = null;
      hmSetLoading(false);
      hmClearResults(hmText("empty"));
      const add = document.createElement("button");
      add.className = "research-btn";
      add.textContent = hmText("add");
      add.onclick = () => document.getElementById("researchOpen").click();
      hmEmpty.append(" ", add);
      return;
    }
  }
  const signature = JSON.stringify(body);
  if (force) body.force = true;

  try {
    var resp = await fetch(HEATMAP_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!resp.ok) {
      var err = await resp.json().catch(function () { return {}; });
      throw new Error(err.error || "HTTP " + resp.status);
    }

    var result = await resp.json();
    if (_hmRequest !== controller) return;
    result.signature = signature;
    _hmLastData = result;
    hmUpdateFreshness(result);
    renderTreemap(result, !background);
  } catch (e) {
    if (controller.signal.aborted) return;
    hmShowError(__("heatmap.errorRequest") + " " + e.message);
    if (_hmLastData && _hmLastData.signature === signature) {
      hmUpdateFreshness(_hmLastData, true);
      renderTreemap(_hmLastData, false);
    } else {
      _hmLastData = null;
      hmClearResults();
    }
  } finally {
    if (_hmRequest === controller) {
      _hmRequest = null;
      hmSetLoading(false);
    }
  }
}

async function refreshHomepage(force, background) {
  if (background && (_hmRequest || _pulseRequest)) return;
  var fetchTiles = !background || hmPeriod.value === "today";
  var sharesBenchmark = hmPeriod.value === "today" && ["crypto", "cn_stock"].includes(hmMarketType.value);
  if (sharesBenchmark && fetchTiles) {
    // The pulse reads the same snapshot after the tiles have refreshed it.
    await fetchHeatmap(force, background);
    await fetchMarketPulse(force, background);
    return;
  }
  await Promise.all([fetchTiles && fetchHeatmap(force, background), fetchMarketPulse(force, background)]);
}

// Re-render from cached data without refetching (used on size-by / resize).
function rerender() {
  if (_hmLastData && !_hmRequest) renderTreemap(_hmLastData, false);
}

// ─── Init ───

var _hmResizeTimer;
function startHeatmapData() {
  if (_hmInitialFetchDone) return;
  _hmInitialFetchDone = true;
  refreshHomepage(false, false);
  function refreshVisible() {
    var panel = document.getElementById("tab-heatmap");
    if (!document.hidden && !hmPreview.open && panel && panel.classList.contains("active")) refreshHomepage(false, true);
  }
  setInterval(refreshVisible, 60000);
  document.addEventListener("visibilitychange", refreshVisible);
}

function isHeatmapRoute() {
  var path = window.location.pathname.replace(/^\/(?:en|zh-TW|zh)(?=\/|$)/, "") || "/";
  return path === "/" || path === "/heatmap";
}

async function initHeatmap() {
  if (!hmMarketType || !hmPeriod || hmMarketType.hidden) return;

  if (marketPulseToggle && marketPulseGrid) {
    marketPulseToggle.addEventListener("click", function () {
      var expanded = marketPulseToggle.getAttribute("aria-expanded") !== "false";
      marketPulseToggle.setAttribute("aria-expanded", expanded ? "false" : "true");
      marketPulseGrid.hidden = expanded;
      if (marketPulse) marketPulse.classList.toggle("market-pulse-collapsed", expanded);
    });
  }

  restoreHmFilters();
  if (typeof gahShare !== "undefined" && isHeatmapRoute()) {
    var shareParams = gahShare.params();
    var setIfValid = function (select, val) {
      if (!select || !val) return;
      if (Array.from(select.options).some(function (opt) { return opt.value === val && !opt.disabled; })) {
        select.value = val;
      }
    };
    setIfValid(hmMarketType, shareParams.get("market"));
    setIfValid(hmPeriod, shareParams.get("period"));
    setIfValid(hmView, shareParams.get("view"));
    setIfValid(hmMeasure, shareParams.get("measure"));
    if (shareParams.get("limit")) {
      setIfValid(hmLimit, shareParams.get("limit"));
      hmLimit.dataset.choice = hmLimit.value;
    }
    setIfValid(hmSizeBySel, shareParams.get("size"));
  }
  hmSyncMarketControls();
  if (typeof gahShare !== "undefined") {
    gahShare.register("heatmap", function () {
      return {
        market: hmMarketType ? hmMarketType.value : "",
        period: hmPeriod ? hmPeriod.value : "",
        view: hmView ? hmView.value : "",
        size: hmSizeBySel ? hmSizeBySel.value : "",
        measure: hmMeasure ? hmMeasure.value : "",
        limit: hmLimit ? hmLimit.value : "",
      };
    });
  }
  hmSegment(hmMarketType, __("heatmap.marketType"));
  hmSegment(hmPeriod, __("heatmap.period"));
  hmSegment(hmView, hmText("view"));
  hmMeasure.setAttribute("aria-label", hmText("measure"));
  hmLimit.setAttribute("aria-label", hmText("count"));
  hmLimit.title = hmText("sizeHint");
  hmSizeBySel.setAttribute("aria-label", __("heatmap.sizeBy"));
  hmForceBtn.setAttribute("aria-label", hmText("refresh"));
  hmForceBtn.onclick = () => refreshHomepage(true, false);
  hmMarketType.addEventListener("change", () => {
    hmSizeBySel.value = hmMarketType.value === "watch" ? "equal" : "turnover";
    hmSyncMarketControls();
    saveHmFilters();
    fetchHeatmap();
  });
  hmPeriod.addEventListener("change", () => {
    hmSyncMarketControls();
    saveHmFilters();
    fetchHeatmap();
  });
  for (const select of [hmMeasure,hmLimit,hmView]) select.addEventListener("change", () => {
    if (select === hmLimit) hmLimit.dataset.choice = select.value;
    saveHmFilters();
    rerender();
  });
  hmPhone.addEventListener("change", () => {
    if (!hmLimit.dataset.choice) hmLimit.value = hmPhone.matches ? "30" : "0";
  });
  window.addEventListener("gah:favorites", () => {
    if (hmMarketType.value === "watch") fetchHeatmap();
  });

  // Size-by: re-render locally when possible, fetch only for market_cap w/o data
  hmSizeBySel.addEventListener("change", function () {
    _hmSizeBy = hmSizeBySel.value;
    saveHmFilters();
    if (_hmSizeBy === "market_cap" && (_hmRequest || !hasMarketCapData())) {
      fetchHeatmap();
    } else {
      rerender();
    }
  });

  // Re-render when switching to heatmap tab (dimensions may have changed)
  document.querySelectorAll('.tab-btn[data-tab="heatmap"]').forEach(function (btn) {
    btn.addEventListener("click", function () {
      if (!_hmInitialFetchDone) {
        startHeatmapData();
      } else {
        // Just re-layout at current dimensions
        setTimeout(rerender, 0);
      }
    });
  });

  // Responsive: re-layout on resize
  window.addEventListener("resize", function () {
    clearTimeout(_hmResizeTimer);
    _hmResizeTimer = setTimeout(rerender, 180);
  });
  window.addEventListener("scroll", () => { if (hmPreview.open && !hmPreview.matches(":modal")) hmPreview.close(); }, { passive:true });

  // Register refresh hook for color scheme changes
  var _origHmRefresh = window._refreshCharts;
  window._refreshCharts = function () {
    if (_origHmRefresh) _origHmRefresh();
    if (_marketPulseData) renderMarketPulse(_marketPulseData);
    // Re-render heatmap if data exists (color mapping depends on scheme)
    if (_hmLastData && _hmLastData.data && _hmLastData.data.length) {
      rerender();
    }
  };

  if (isHeatmapRoute()) startHeatmapData();
}

// Wait for DOM and i18n
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initHeatmap);
} else {
  var _hmPoll = setInterval(function () {
    if (typeof __ === "function" && __("heatmap.query") !== "[heatmap.query]") {
      clearInterval(_hmPoll);
      initHeatmap();
    }
  }, 50);
  setTimeout(function () { clearInterval(_hmPoll); initHeatmap(); }, 2000);
}
