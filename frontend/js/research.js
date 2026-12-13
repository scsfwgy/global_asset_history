/** Shared asset picker and explicit deep links across route-pruned tool pages. */
(function () {
  "use strict";
  let onPick;
  const key = "gah_favorites_v1";
  const markets = {stock:"Stock", hk_stock:"HkStock", global_stock:"GlobalStock", cn_stock:"CnStock", crypto:"Crypto"};
  const tools = {detail:"returnDetail", yearly:"yearlyReturns", backtest:"backtest", crash:"crashStats", download:"dataDownload", "stock-compare":"stockCompare"};
  const t = k => __("research." + k);
  const market = type => __("yearly.assetType" + markets[type]);
  const toolLabel = tool => tool === "stock-compare" ? __("tab.stockCompare") : __("toolsNav." + tool);
  const active = document.querySelector(".tab-btn.active")?.dataset.tab;
  const id = item => item.type + ":" + item.symbol;
  function normalize(item) {
    if (!item || !Object.hasOwn(markets, item.type)) return null;
    const symbol = normalizeAssetSymbol(item.symbol, item.type);
    if (!/^[A-Z0-9.^=_&-]{1,30}$/.test(symbol)) return null;
    return {symbol, type:item.type, name:String(item.name || "").slice(0,100)};
  }
  function read() {
    try {
      return JSON.parse(localStorage.getItem(key) || "[]").map(normalize).filter(Boolean);
    } catch (_) { return []; }
  }
  let saved = read();
  function updateStars() {
    document.querySelectorAll("[data-watch]").forEach(btn => {
      const added = saved.some(x => id(x) === btn.dataset.watch);
      btn.textContent = (added ? "★ " : "☆ ") + t(added ? "saved" : "save");
      btn.setAttribute("aria-pressed", added);
      btn.setAttribute("aria-label", (added ? t("remove") : t("save")) + " " + btn.dataset.watch.split(":")[1]);
    });
  }
  function star(item) {
    const btn = document.createElement("button");
    btn.className = "research-btn watch-star";
    btn.type = "button";
    btn.dataset.watch = id(item);
    btn.onclick = () => {
      saved = saved.some(x => id(x) === id(item)) ? saved.filter(x => id(x) !== id(item)) : [item, ...saved];
      try { localStorage.setItem(key, JSON.stringify(saved)); } catch (_) { /* Session only. */ }
      changed();
    };
    return btn;
  }
  function changed() {
    if (dialog.open) {
      count.textContent = saved.length;
      if (watching) render();
    }
    updateStars();
    window.dispatchEvent(new Event("gah:favorites"));
  }
  window.addEventListener("storage", e => {
    if (e.key === key || e.key === null) { saved = read(); changed(); }
  });
  function link(tool, item, start, end) {
    const a = document.createElement("a");
    const url = new URL(__langPath("/" + tool, __lang()), location.origin);
    url.searchParams.set("symbol", item.symbol);
    url.searchParams.set("type", item.type);
    if (start && end && ["backtest","crash","download"].includes(tool)) {
      url.searchParams.set("start", start);
      url.searchParams.set("end", end);
    }
    if (tool === "yearly" && start && start.slice(0,4) === end.slice(0,4)) url.searchParams.set("year", start.slice(0,4));
    a.href = url.href;
    a.className = "research-btn";
    a.textContent = toolLabel(tool);
    return a;
  }
  function actions(container, item, year, start, end) {
    const target = normalize(item);
    if (!target) { container.replaceChildren(); return; }
    if (year) {
      start = year + "-01-01";
      end = year + "-12-31";
      const today = new Date().toISOString().slice(0,10);
      if (end > today) end = today;
    }
    const links = Object.keys(tools).filter(tool => tool !== active && (tool !== "stock-compare" || target.type === "stock"));
    container.replaceChildren(star(target), ...links.map(tool => link(tool, target, start, end)));
    updateStars();
  }
  function incoming() {
    const p = new URLSearchParams(location.search);
    const item = normalize({symbol:p.get("symbol"), type:p.get("type") || "stock"});
    if (!item) return null;
    const valid = s => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
    const start = p.get("start"), end = p.get("end");
    if (valid(start) && valid(end) && start <= end) Object.assign(item, {start,end});
    if (/^\d{4}$/.test(p.get("year"))) item.year = p.get("year");
    return item;
  }
  function apply(input, type, start, end) {
    const item = incoming();
    if (!item) return null;
    input.value = item.symbol;
    type.value = item.type;
    if (item.start) { start.value = item.start; end.value = item.end; }
    return item;
  }
  window.gahResearch = {
    favorites: () => saved.slice(), actions, link, incoming, apply,
    bindPicker: callback => { onPick = callback; }
  };

  const opener = document.getElementById("researchOpen");
  if (!opener) return;
  if (!/Mac|iPhone|iPad/.test(navigator.platform)) opener.querySelector("kbd").textContent = "Ctrl K";
  const dialog = document.createElement("dialog");
  dialog.id = "assetPicker";
  dialog.setAttribute("aria-labelledby", "pickerTitle");
  dialog.innerHTML = `
    <div class="research-row"><strong id="pickerTitle">${t("search")}</strong>
      <button type="button" class="research-btn" aria-label="${t("close")}">×</button></div>
    <div class="picker-fields">
      <input type="search" id="pickerQuery" maxlength="80" autocomplete="off" autofocus placeholder="${t("query")}" aria-label="${t("query")}">
      <select aria-label="${t("market")}"></select>
    </div>
    <div class="picker-tabs" role="tablist" aria-label="${t("search")}">
      <button type="button" role="tab" id="pickerPopular" aria-controls="pickerList"></button>
      <button type="button" role="tab" id="pickerWatch" aria-controls="pickerList">${t("watch")} <span></span></button>
    </div>
    <div class="picker-coins"></div>
    <div id="pickerList" role="tabpanel"></div>
    <div class="picker-status" role="status"></div>`;
  document.body.append(dialog);
  const input = dialog.querySelector("input"), list = dialog.querySelector("#pickerList");
  const scope = dialog.querySelector("select"), status = dialog.querySelector(".picker-status");
  const tabs = [...dialog.querySelectorAll('[role="tab"]')];
  const count = tabs[1].querySelector("span");
  scope.add(new Option(t("all"), ""));
  Object.keys(markets).forEach(type => scope.add(new Option(market(type), type)));

  // Search all aliases in every language, even while the remote search is offline.
  const names = {
    GOOGL: ["谷歌", "谷歌", "Google", "Alphabet"],
    GOOG: ["谷歌 C 类", "谷歌 C 類", "Google Class C", "Alphabet"],
    AAPL: ["苹果", "蘋果", "Apple"],
    NVDA: ["英伟达", "輝達", "NVIDIA", "英偉達"],
    MSFT: ["微软", "微軟", "Microsoft"],
    TSLA: ["特斯拉", "特斯拉", "Tesla"],
    AMZN: ["亚马逊", "亞馬遜", "Amazon"],
    META: ["Meta", "Meta", "Meta", "Facebook", "脸书", "臉書"],
    SPY: ["标普500 ETF", "標普500 ETF", "SPDR S&P 500 ETF"],
    QQQ: ["纳斯达克100 ETF", "納斯達克100 ETF", "Invesco Nasdaq-100 ETF", "纳指", "納指"],
    BTC: ["比特币", "比特幣", "Bitcoin"],
    ETH: ["以太坊", "以太幣", "Ethereum", "以太币"],
    SOL: ["索拉纳", "索拉納", "Solana"],
    XRP: ["瑞波币", "瑞波幣", "Ripple"],
    USDT: ["泰达币", "泰達幣", "Tether"],
    BNB: ["币安币", "幣安幣", "BNB"],
    ADA: ["艾达币", "艾達幣", "Cardano"],
    DOGE: ["狗狗币", "狗狗幣", "Dogecoin"]
  };
  const coins = new Set(["BTC","ETH","SOL","XRP","USDT","BNB","ADA","DOGE"]);
  const localeIndex = {"zh-CN":0, "zh-TW":1, en:2}[__lang()];
  const featured = ["GOOGL","AAPL","NVDA","BTC","QQQ","MSFT","TSLA","ETH","SPY","AMZN","META","SOL"];
  const known = Object.keys(names).map(symbol => ({
    symbol, type: coins.has(symbol) ? "crypto" : "stock", name: names[symbol][localeIndex]
  }));
  const catalog = new Map(known.map(item => [id(item),item]));
  const popular = featured.map(symbol => known.find(x => x.symbol === symbol));
  let presets = [], coreEtfs = [], remote = [], timer, controller, searching = false, watching = false;

  const coinBar = dialog.querySelector(".picker-coins");
  const trendUrl = API_BASE + "/api/price-change/crypto-trends";
  const defaults = ["BTC", "ETH", "SOL", "BNB", "XRP"];
  let lastRefresh = 0;
  function showCoins(symbols) {
    const label = document.createElement("span");
    label.textContent = t(symbols.length ? "trendingCoins" : "commonCoins");
    const links = (symbols.length ? symbols : defaults).map(symbol => {
      const a = link("detail", {symbol, type:"crypto"});
      a.textContent = symbol;
      a.title = symbol + " · " + t("quick.detail");
      return a;
    });
    coinBar.replaceChildren(label, ...links);
  }
  async function refreshCoins() {
    if (Date.now() - lastRefresh < 300000) return;
    try {
      const response = await fetch(trendUrl, {credentials:"omit", referrerPolicy:"no-referrer"});
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = await response.json();
      const symbols = Array.isArray(data?.symbols) ? data.symbols : [];
      lastRefresh = Date.now();
      showCoins(symbols.filter(s => /^[A-Z0-9]{1,20}$/.test(s)).slice(0,5));
    } catch (_) { showCoins([]); }
  }
  showCoins([]);

  // Only an explicit search followed by opening a crypto tool counts. Deduplicate
  // by Shanghai calendar day in this browser without sending a visitor identifier.
  function recordCoin(symbol) {
    if (!input.value.trim() || !coins.has(symbol)) return;
    const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0,10);
    const storageKey = "gah_coin_day";
    try {
      const prior = JSON.parse(localStorage.getItem(storageKey) || "{}");
      const symbols = prior && prior.day === day && Array.isArray(prior.symbols) ? prior.symbols : [];
      if (symbols.includes(symbol)) return;
      localStorage.setItem(storageKey, JSON.stringify({day, symbols:[...symbols, symbol]}));
    } catch (_) { return; }
    fetch(trendUrl, {
      method:"POST", keepalive:true, credentials:"omit", referrerPolicy:"no-referrer",
      headers:{"Content-Type":"application/json"}, body:JSON.stringify({symbol})
    }).catch(() => {});
  }

  function results(q) {
    const matchesMarket = x => !scope.value || x.type === scope.value;
    if (!q) {
      if (watching) return saved.filter(matchesMarket).map(x => catalog.get(id(x)) || x);
      const curated = popular.concat(coreEtfs);
      return (scope.value ? [...known, ...presets] : curated).filter(matchesMarket);
    }
    const match = x => x.symbol.includes(q) || x.name.toUpperCase().includes(q) ||
      (catalog.has(id(x)) && names[x.symbol].some(alias => alias.toUpperCase().includes(q)));
    return [...known, ...saved, ...presets].filter(x => matchesMarket(x) && match(x)).concat(remote.filter(matchesMarket));
  }

  function render() {
    const raw = input.value.trim().toUpperCase();
    const pair = (!scope.value || scope.value === "crypto") && raw.match(/^([A-Z0-9]+)[/-]?USDT?$/);
    const q = pair ? pair[1] : raw;
    let rows = results(q);
    const exact = rows.find(x => x.symbol === q && x.type === "crypto") || rows.find(x => x.symbol === q);
    const type = scope.value || (pair ? "crypto" : exact?.type) ||
      (/^\d{6}$/.test(q) ? "cn_stock" : /^(?:\d{1,5}|.+\.HK)$/.test(q) ? "hk_stock" :
        /\.[A-Z]{1,3}$/.test(q) ? "global_stock" : rows[0]?.type || "stock");
    if (pair) rows = rows.filter(x => x.type === "crypto");
    const direct = normalize({symbol:q,type});
    if (direct && (!rows.length || /^\d+$/.test(q))) rows.push(direct);
    const seen = new Set();
    rows = rows.filter(x => !seen.has(id(x)) && seen.add(id(x)));
    // Preserve explicit ticker hits, including codes shared by stocks and crypto.
    const score = x => x.symbol === q ? (x.type === type ? 2 : 1) : 0;
    if (q) rows.sort((a,b) => score(b) - score(a));
    coinBar.hidden = !!q || watching || (!!scope.value && scope.value !== "crypto");
    tabs[0].textContent = q ? t("matches") : t("popular");
    count.textContent = saved.length;
    for (const tab of tabs) {
      const selected = tab === tabs[Number(watching)];
      tab.setAttribute("aria-selected", selected);
      tab.tabIndex = selected ? 0 : -1;
    }
    list.setAttribute("aria-labelledby", tabs[Number(watching)].id);
    status.textContent = searching ? t("loading") : !rows.length ?
      (watching && !saved.length ? t("emptyWatch") : t("noMatches")) : "";
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const position = focused && [...list.children].indexOf(focused.closest(".picker-result"));
    list.replaceChildren(...rows.map(resultRow));
    updateStars();
    if (focused) {
      const replacement = [...list.querySelectorAll("a, button")].find(el =>
        focused.href ? el.href === focused.href : el.dataset.watch === focused.dataset.watch);
      (replacement || list.children[Math.min(position, rows.length - 1)]?.querySelector("button") || tabs[1]).focus({preventScroll:true});
    }
    return {q,type};
  }

  function resultRow(item) {
    const row = document.createElement("div");
    row.className = "picker-result";
    const a = link("detail", item);
    a.className = "picker-asset";
    const code = document.createElement("strong"), name = document.createElement("span");
    code.textContent = item.symbol;
    name.textContent = [market(item.type),item.name].filter(Boolean).join(" · ");
    a.replaceChildren(code,name);
    const shortcuts = document.createElement("div");
    shortcuts.className = "picker-shortcuts";
    for (const tool of Object.keys(tools)) {
      if (tool === "stock-compare" && item.type !== "stock") continue;
      const shortcut = link(tool, item);
      shortcut.textContent = t("quick." + tool);
      shortcut.title = toolLabel(tool);
      shortcut.setAttribute("aria-label", item.symbol + " · " + shortcut.title);
      if (tool === active && onPick) shortcut.onclick = event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        dialog.close();
        onPick(item);
      };
      shortcuts.append(shortcut);
    }
    if (item.type === "crypto") {
      row.addEventListener("click", event => {
        if (event.target.closest("a")) recordCoin(item.symbol);
      });
    }
    row.append(a,shortcuts,star(item));
    return row;
  }

  function cancelSearch() {
    clearTimeout(timer);
    controller?.abort();
  }
  function search() {
    cancelSearch();
    remote = [];
    searching = !!input.value.trim();
    if (searching) watching = false;
    list.scrollTop = 0;
    const {q,type} = render();
    if (!q) return;
    const request = controller = new AbortController();
    timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({q,type});
        const response = await fetch(SYMBOL_SEARCH_ENDPOINT + "?" + params, {signal:request.signal});
        const result = await response.json();
        if (!request.signal.aborted) remote = (result.results || []).map(normalize).filter(Boolean);
      } catch (_) { /* Local presets and exact codes stay usable offline. */ }
      if (!request.signal.aborted) { searching = false; render(); }
    }, 320);
  }
  function changeTab(tab) {
    watching = tab === tabs[1];
    input.value = scope.value = "";
    search();
  }
  function open() {
    if (dialog.open) return;
    input.placeholder = t(window.innerWidth <= 500 ? "shortQuery" : "query");
    dialog.showModal();
    refreshCoins();
    changeTab(tabs[0]);
    input.focus();
    if (!presets.length) gahLoadConfig().then(c => {
      presets = c.presets.flatMap(p => p.symbols).map(normalize).filter(Boolean);
      for (const symbol of c.crypto_symbols || []) {
        if (coins.has(symbol)) continue;
        coins.add(symbol);
        presets.push({symbol, type:"crypto", name:""});
      }
      coreEtfs = (c.presets.find(p => p.key === "core_us_etf")?.symbols || []).map(normalize).filter(Boolean);
      if (dialog.open) search();
    }).catch(() => {});
  }
  tabs.forEach(tab => {
    tab.onclick = () => changeTab(tab);
    tab.onkeydown = e => {
      if (!["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) return;
      e.preventDefault();
      const next = e.key === "Home" ? tabs[0] : e.key === "End" ? tabs[1] : tabs[Number(!watching)];
      changeTab(next);
      next.focus();
    };
  });
  dialog.querySelector("button").onclick = () => dialog.close();
  dialog.onclose = cancelSearch;
  opener.onclick = open;
  scope.onchange = search;
  input.oninput = search;
  input.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); dialog.close(); return; }
    if (e.key === "Enter") list.querySelector("a")?.click();
    if (e.key === "ArrowDown") { e.preventDefault(); list.querySelector("a")?.focus(); }
  };
  document.addEventListener("keydown", e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !e.isComposing) {
      e.preventDefault();
      open();
    }
  });
})();
