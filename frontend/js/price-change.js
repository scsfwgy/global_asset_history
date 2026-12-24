/**
 * Yearly price change tracker — heatmap table.
 *
 * Features:
 *   - Add/remove symbols (stock or crypto)
 *   - Preset symbol groups loaded from backend config
 *   - Configurable color range (min/max %)
 *   - Red/green background shading proportional to magnitude
 */

// ─── State ───

let symbols = []; // [{symbol, type}, ...]
let PRESETS = []; // [{key, label, symbols}, ...] loaded from backend
let _currentSymKeys = []; // symbols currently shown in table columns
let _lastYearlyData = null; // {years, data} from last fetch, for line charts
let _lastMonthlyData = null; // {year, data, drawdowns} from last monthly batch
let _mChartHidden = []; // hidden series indices for monthly chart
let _sortBy = null; // symbol key currently sorted (null = default year desc)
let _sortDir = "desc"; // "asc" or "desc"
let _lastFetchTime = null; // Date.now() of last successful data fetch
let _lastFetchFn = null; // retry callback for the most recent fetch
let _yearlyParamsCollapsed = false;
let _btParamsCollapsed = false;
const STORAGE_KEY = "gah_state";

// ─── DOM refs ───

const $ = (id) => document.getElementById(id);
const symInput = $("pcSymbolInput");
const typeSelect = $("pcTypeSelect");
const addBtn = $("pcAddBtn");
const clearBtn = $("pcClearBtn");
const refreshBtn = $("pcRefreshBtn");
const minRange = $("pcMinRange");
const maxRange = $("pcMaxRange");
const tags = $("pcTags");
const table = $("pcTable");
const tableHead = $("pcTableHead");
const tableBody = $("pcTableBody");
const empty = $("pcEmpty");
const error = $("pcError");
const loading = $("pcLoading");
const metaInfo = $("pcMetaInfo");
const statusDot = $("statusDot");
const statusText = $("settingsConnLabel");

const yearSelect = $("pcYearSelect");
const yearList = $("pcYearList");
const metricDisplay = $("pcMetricDisplay");

// ─── Backtest DOM refs ───
const btWrap = $("pcBacktest");
const btAmount = $("pcBtAmount");
const btInitialAmount = $("pcBtInitialAmount");
const btStartDate = $("pcBtStartDate");
const btEndDate = $("pcBtEndDate");
const btFrequency = $("pcBtFrequency");
const btInterval = $("pcBtInterval");
const btDayOfMonth = $("pcBtDayOfMonth");
const btDayOfMonthLabel = $("pcBtDayOfMonthLabel");
const btWeekday = $("pcBtWeekday");
const btWeekdayLabel = $("pcBtWeekdayLabel");
const btSampleSize = $("pcBtSampleSize");
const btAnimSeconds = $("pcBtAnimSeconds");
const btSymbolInput = $("btSymbolInput");
const btTypeSelect = $("btTypeSelect");
const btRun = $("pcBtRun");
const btResult = $("pcBtResult");
const btSummary = $("pcBtSummary");
const btHead = $("pcBtHead");
const btBody = $("pcBtBody");

const BACKTEST_MIN_SAMPLE = 20;
const BACKTEST_DEFAULT_SAMPLE = 120;

// ─── Status ───

function setConnected(ok) {
  statusDot.className = "status-dot" + (ok ? " connected" : "");
  statusText.textContent = __(ok ? "status.connected" : "status.disconnected");
  statusText.style.cursor = ok ? "pointer" : "default";
  statusText.style.color = ok ? "var(--apple-blue)" : "";
  statusText.title = ok ? __("status.checkHealth") : "";
  statusText.onclick = ok ? function () { location.href = "/health.html"; } : null;
}

// ─── Error / Loading ───

function showError(msg, retryFn) {
  error.style.display = msg ? "block" : "none";
  if (!msg) return;
  var html = escapeHtml(msg);
  if (retryFn) {
    html += ' <button class="pc-error-retry" id="pcErrorRetry">' + __("status.retry") + '</button>';
  }
  error.innerHTML = html;
  if (retryFn) {
    var btn = error.querySelector("#pcErrorRetry");
    if (btn) btn.addEventListener("click", retryFn);
  }
}

function setLoading(on) {
  loading.style.display = on ? "flex" : "none";
}

// ─── Year mode helpers ───

function getSelectedYear() {
  const val = yearSelect?.value?.trim();
  if (!val || val === __("yearly.summary")) return null;
  const num = parseInt(val, 10);
  return isNaN(num) ? null : num;
}

function populateYearOptions() {
  if (!yearList) return;
  const currentYear = new Date().getFullYear();
  const years = [];
  for (let y = currentYear; y >= 2015; y--) {
    years.push(`<option value="${y}">`);
  }
  yearList.innerHTML = years.join("");
}

function hideYearlySections() {
  $("pcChartWrap").style.display = "none";
  if (btWrap) btWrap.style.display = "none";
  if (btResult) btResult.style.display = "none";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function renderMetaInfo(meta) {
  if (!metaInfo) return;
  if (!meta || Object.keys(meta).length === 0) {
    metaInfo.style.display = "none";
    metaInfo.innerHTML = "";
    return;
  }

  const items = symbols
    .map((s) => meta[s.symbol])
    .filter(Boolean)
    .map((m) => {
      const source = m.source ? escapeHtml(m.source) : __("yearly.metaUnknownSource");
      const points = Number.isFinite(m.points) ? __("yearly.metaDailyPoints", {n: m.points}) : "";
      const suffix = m.error
        ? ` <span class="pc-meta-error">${__("yearly.metaFailed")} ${escapeHtml(m.error)}</span>`
        : ` ${points}`;
      return `<span><strong>${escapeHtml(m.symbol)}</strong>: ${source}${suffix}</span>`;
    });

  metaInfo.innerHTML = items.join(" · ");
  metaInfo.style.display = items.length ? "block" : "none";
}

// ─── Display name helper ───

function displayName(s) {
  return s.name ? `${s.symbol}(${s.name})` : s.symbol;
}

function normalizeAssetSymbol(symbol, type) {
  const clean = String(symbol || "").trim().toUpperCase();
  if (type !== "hk_stock" || !clean || clean.startsWith("^")) return clean;
  const code = clean.endsWith(".HK") ? clean.slice(0, -3) : clean;
  if (!/^\d{1,5}$/.test(code)) return clean;
  const numeric = parseInt(code, 10);
  const yahooCode = numeric < 10000 ? String(numeric).padStart(4, "0") : String(numeric);
  return `${yahooCode}.HK`;
}

// ─── Symbol tags ───

function renderTags() {
  if (symbols.length === 0) {
    tags.innerHTML = '<span style="color:var(--apple-text-tertiary);font-size:12px;">' + __("yearly.noSymbols") + '</span>';
    return;
  }
  tags.innerHTML = symbols
    .map(
      (s, i) =>
        `<span class="pc-tag">
          ${displayName(s)}
          <span class="pc-tag-type">${s.type === "crypto" ? __("yearly.labelCrypto") : s.type === "cn_stock" ? __("yearly.labelA") : s.type === "hk_stock" ? __("yearly.labelHK") : s.type === "global_stock" ? __("yearly.labelGlobal") : __("yearly.labelStock")}</span>
          <span class="pc-tag-remove" data-index="${i}">✕</span>
        </span>`
    )
    .join("");

  tags.querySelectorAll(".pc-tag-remove").forEach((el) => {
    el.addEventListener("click", () => {
      const idx = parseInt(el.dataset.index, 10);
      symbols.splice(idx, 1);
      renderTags();
      saveState();
    });
  });
}

// ─── Add symbol ───

function addSymbol(symbol, type) {
  const sym = normalizeAssetSymbol(symbol, type);
  if (!sym) return false;
  if (symbols.some((s) => s.symbol === sym && s.type === type)) return false;
  symbols.unshift({ symbol: sym, type }); // insert at first position
  renderTags();
  symInput.value = "";
  symInput.focus();
  return true;
}

// ─── Color helpers ───

function cellColor(val, min, max) {
  // Multi-stop HSL gradient for richer color depth.
  // Hues swap based on color scheme: green_up → positive=green(142°) negative=red(4°)
  //                                red_up  → positive=red(4°)   negative=green(142°)
  const isRedUp = (typeof window.getColorScheme === 'function' && window.getColorScheme() === 'red_up');
  const posHue = isRedUp ? 4 : 142;   // positive hue
  const negHue = isRedUp ? 142 : 4;    // negative hue

  if (val > 0) {
    const intensity = Math.min(val / max, 1);
    const lightness = 88 - intensity * 53;
    const saturation = 55 + intensity * 30;
    const alpha = Math.min(0.18 + intensity * 0.72, 0.95);
    return {
      bg: `hsla(${posHue}, ${Math.round(saturation)}%, ${Math.round(lightness)}%, ${alpha.toFixed(3)})`,
      text: lightness < 50 ? "#fff" : "var(--data-positive)",
    };
  }
  if (val < 0) {
    const intensity = Math.min(Math.abs(val) / Math.abs(min), 1);
    const lightness = 88 - intensity * 53;
    const saturation = 55 + intensity * 30;
    const alpha = Math.min(0.18 + intensity * 0.72, 0.95);
    return {
      bg: `hsla(${negHue}, ${Math.round(saturation)}%, ${Math.round(lightness)}%, ${alpha.toFixed(3)})`,
      text: lightness < 50 ? "#fff" : "var(--data-negative)",
    };
  }
  // Zero or NaN: neutral
  return { bg: "transparent", text: "var(--apple-text-secondary)" };
}

function formatPct(val) {
  if (val == null || isNaN(val)) return "—";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(2)}%`;
}

function drawdownValue(entry) {
  if (Number.isFinite(entry)) return Number(entry);
  const value = entry && entry.max_drawdown;
  return Number.isFinite(value) ? Number(value) : null;
}

function drawdownRiskClass(value) {
  if (!Number.isFinite(value) || value >= -5) return "pc-drawdown-neutral";
  if (value >= -10) return "pc-drawdown-mild";
  if (value >= -20) return "pc-drawdown-moderate";
  if (value >= -35) return "pc-drawdown-severe";
  return "pc-drawdown-extreme";
}

function showDrawdownInCells() {
  return !metricDisplay || metricDisplay.value !== "return";
}

function metricCellMarkup(returnValue, drawdownEntry) {
  const returnText = formatPct(returnValue);
  if (!showDrawdownInCells() || returnValue == null) {
    return `<span class="pc-cell-return">${escapeHtml(returnText)}</span>`;
  }
  const drawdown = drawdownValue(drawdownEntry);
  const drawdownClass = drawdownRiskClass(drawdown);
  return `<span class="pc-return-stack">
    <span class="pc-cell-return">${escapeHtml(returnText)}</span>
    <span class="pc-cell-drawdown ${drawdownClass}">${escapeHtml(__("yearly.drawdownShort"))} ${escapeHtml(formatPct(drawdown))}</span>
  </span>`;
}

function metricCellTitle(returnValue, drawdownEntry) {
  const parts = [__("yearly.returnLabel") + ": " + formatPct(returnValue)];
  if (!showDrawdownInCells()) return parts[0];
  const drawdown = drawdownValue(drawdownEntry);
  let drawdownText = __("yearly.maxDrawdown") + ": " + formatPct(drawdown);
  if (drawdownEntry && drawdownEntry.peak_date && drawdownEntry.trough_date) {
    drawdownText += " (" + __("yearly.drawdownRange", {
      peak: drawdownEntry.peak_date,
      trough: drawdownEntry.trough_date,
    }) + ")";
  }
  parts.push(drawdownText);
  return parts.join(" · ");
}

function compoundedAnnualReturn(months) {
  let product = 1;
  let hasData = false;
  for (const month of months || []) {
    if (month.return !== null && month.return !== undefined) {
      product *= 1 + month.return / 100;
      hasData = true;
    }
  }
  return hasData ? roundTo((product - 1) * 100, 2) : null;
}

// ─── API call ───

async function fetchData() {
  if (symbols.length === 0) {
    showError(__("yearly.errorNoSymbols"));
    return;
  }

  // Check if monthly mode (specific year selected)
  const year = getSelectedYear();
  if (year !== null) {
    await fetchMonthlyBatch(year);
    return;
  }

  // Clear previous drilldown cards and chart on new query
  const mc = $("pcMonthlyContainer");
  if (mc) mc.innerHTML = "";
  renderMetaInfo(null);
  $("pcChartWrap").style.display = "none";
  if (btWrap) btWrap.style.display = "none";
  if (btResult) btResult.style.display = "none";
  _chartData = null;
  _chartDrawdowns = null;
  _chartSymbols = null;
  _chartHidden = [];
  _lastYearlyData = null;
  _lastMonthlyData = null;

  showError(null);
  setLoading(true);
  table.style.display = "none";
  empty.style.display = "none";
  _lastFetchFn = fetchData; // store for retry

  try {
    const resp = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbols }),
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.error || `HTTP ${resp.status}`);
    }

    const result = await resp.json();
    setConnected(true);
    _lastYearlyData = result;
    _lastFetchTime = Date.now();
    saveState();
    updateFreshness();
    renderMetaInfo(result.meta);
    try {
      renderTable(result);
    } catch (renderErr) {
      console.error("renderTable error:", renderErr);
      showError(__("yearly.errorRender") + " " + renderErr.message, fetchData);
    }
  } catch (e) {
    setConnected(false);
    showError(__("yearly.errorRequest") + " " + e.message, fetchData);
    renderMetaInfo(null);
    empty.style.display = "block";
    table.style.display = "none";
  } finally {
    setLoading(false);
  }
}

// ─── Table render ───

function renderTable(result) {
  const { years, data } = result;
  const drawdowns = result.drawdowns || {};

  if (!years || years.length === 0 || Object.keys(data).length === 0) {
    empty.innerHTML =
      "<div>" + __("yearly.errorNoData") + "</div>" +
      "<div class='pc-empty-hint'>" + __("yearly.errorCheckSymbol") + "</div>";
    empty.style.display = "block";
    table.style.display = "none";
    return;
  }

  empty.style.display = "none";
  table.style.display = "";

  // Determine which symbols actually have data
  const activeSymbols = symbols.filter((s) => {
    const d = data[s.symbol];
    return d && Object.keys(d).length > 0;
  });
  const symKeys = activeSymbols.map((s) => s.symbol);

  if (symKeys.length === 0) {
    empty.innerHTML = "<div>" + __("yearly.errorAllInvalid") + "</div>";
    empty.style.display = "block";
    table.style.display = "none";
    return;
  }

  // Read current range
  const minVal = parseFloat(minRange.value) || -50;
  const maxVal = parseFloat(maxRange.value) || 50;

  // Build a lookup for display names
  const nameLookup = {};
  const typeLookup = {};
  for (const s of symbols) {
    nameLookup[s.symbol] = s.name || null;
    typeLookup[s.symbol] = s.type || "stock";
  }
  _currentSymKeys = symKeys;

  // Sort indicator arrow
  function sortArrow(sym) {
    if (_sortBy !== sym) return '<span class="pc-sort-arrow" style="color:var(--apple-text-tertiary);">▼</span>';
    return _sortDir === "desc"
      ? '<span class="pc-sort-arrow active">▼</span>'
      : '<span class="pc-sort-arrow active">▲</span>';
  }

  // Render header — clickable symbol columns for sorting
  tableHead.innerHTML =
    `<th>${__("yearly.colYear")}</th>` +
    symKeys.map((s) => {
      const name = nameLookup[s];
      const arrow = sortArrow(s);
      return name
        ? `<th class="pc-sortable-th" data-sort-sym="${s}" style="cursor:pointer;">${s}${arrow}<span class="pc-th-name">${name}</span></th>`
        : `<th class="pc-sortable-th" data-sort-sym="${s}" style="cursor:pointer;">${s}${arrow}</th>`;
    }).join("");

  // Sort years if a column is selected, otherwise keep API order (descending)
  let sortedYears = [...years];
  if (_sortBy && symKeys.includes(_sortBy)) {
    sortedYears.sort((a, b) => {
      const va = data[_sortBy]?.[a];
      const vb = data[_sortBy]?.[b];
      // nulls always sort to the end regardless of direction
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return _sortDir === "desc" ? vb - va : va - vb;
    });
  }

  // Render body
  tableBody.innerHTML = sortedYears
    .map((year) => {
      let cells = `<td>${year}</td>`;
      for (const sym of symKeys) {
        const val = data[sym] && data[sym][year];
        const pct = val != null ? val : null;
        const colors = pct !== null ? cellColor(pct, minVal, maxVal) : { bg: "transparent", text: "var(--apple-text-tertiary)" };
        const drawdown = drawdowns[sym] && drawdowns[sym][year];
        const title = metricCellTitle(pct, drawdown);
        cells += `<td class="pc-cell" data-symbol="${sym}" data-year="${year}" data-type="${typeLookup[sym]}" title="${escapeHtml(title)}" style="background:${colors.bg};color:${colors.text};cursor:pointer;">${metricCellMarkup(pct, drawdown)}</td>`;
      }
      return `<tr>${cells}</tr>`;
    })
    .join("");

  // Bind sort click handlers
  tableHead.querySelectorAll(".pc-sortable-th").forEach((th) => {
    th.addEventListener("click", () => {
      const sym = th.dataset.sortSym;
      if (_sortBy === sym) {
        _sortDir = _sortDir === "desc" ? "asc" : "desc";
      } else {
        _sortBy = sym;
        _sortDir = "desc";
      }
      renderTable(result); // re-render with sort
    });
  });

  // Multi-line chart
  _chartData = data;
  _chartDrawdowns = drawdowns;
  _chartSymbols = activeSymbols;
  _chartHidden = [];
  renderMultiLineChart(data, activeSymbols, [], drawdowns);

  // Populate backtest options only when backtest.js is present on the route
  if (typeof populateBacktestOptions === "function") {
    try { populateBacktestOptions(); } catch (btErr) { console.error("bt opt fail:", btErr); }
  }
  if (btWrap) btWrap.style.display = "";
}

// ─── Presets ───

async function loadConfigFromServer() {
  try {
    const cfg = typeof window.gahLoadConfig === "function"
      ? await window.gahLoadConfig()
      : await fetch(CONFIG_ENDPOINT).then((resp) => {
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          return resp.json();
        });
    return {
      presets: cfg.presets || [],
      colorRange: cfg.color_range || { min: -100, max: 100 },
      colorScheme: cfg.color_scheme || "green_up",
      site: cfg.site || {},
      connected: true,
    };
  } catch {
    return { presets: [], colorRange: { min: -100, max: 100 }, colorScheme: "green_up", site: {}, connected: false };
  }
}

function applySiteConfig(site) {
  const baseUrl = site && site.base_url ? String(site.base_url).replace(/\/$/, "") : "";
  if (!baseUrl) return;
  window.__GAH_SITE_BASE_URL__ = baseUrl;
  const siteLink = document.getElementById("siteUrlLink");
  if (siteLink) {
    siteLink.href = baseUrl;
    siteLink.textContent = baseUrl;
  }
  const activeBtn = document.querySelector(".tab-btn.active");
  if (typeof window.__GAH_UPDATE_SEO__ === "function" && activeBtn) {
    window.__GAH_UPDATE_SEO__(activeBtn.dataset.tab || "yearly");
  }
}

function loadPreset(key) {
  const entry = PRESETS.find((p) => p.key === key);
  if (!entry || !entry.symbols) return;
  symbols = entry.symbols.map((s) => ({ ...s }));
  _sortBy = null; _sortDir = "desc";
  renderTags();
  saveState();
}

function renderPresetChips() {
  const container = document.getElementById("pcPresets");
  if (!container) return;
  container.querySelectorAll(".pc-preset-chip").forEach((el) => el.remove());
  for (const p of PRESETS) {
    const chip = document.createElement("span");
    chip.className = "pc-preset-chip";
    chip.textContent = p.label || p.key;
    chip.dataset.preset = p.key;
    chip.addEventListener("click", () => loadPreset(p.key));
    container.appendChild(chip);
  }
}

// ─── Multi-line chart (all symbols overlaid) ───

async function fetchMonthlyBatch(year) {
  showError(null);
  setLoading(true);
  table.style.display = "none";
  empty.style.display = "none";
  hideYearlySections();
  const mc = $("pcMonthlyContainer");
  if (mc) mc.innerHTML = "";
  renderMetaInfo(null);
  _lastYearlyData = null;
  _lastMonthlyData = null;
  _lastFetchFn = function () { fetchMonthlyBatch(year); };

  try {
    const resp = await fetch(BATCH_MONTHLY_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbols, year }),
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.error || `HTTP ${resp.status}`);
    }

    const result = await resp.json();
    setConnected(true);
    _lastMonthlyData = result;
    _lastFetchTime = Date.now();
    saveState();
    updateFreshness();
    renderMonthlyTable(result);
  } catch (e) {
    setConnected(false);
    showError(__("yearly.errorRequest") + " " + e.message, function () { fetchMonthlyBatch(year); });
    empty.style.display = "block";
    table.style.display = "none";
  } finally {
    setLoading(false);
  }
}

function renderMonthlyTable(result) {
  const { year, data } = result;
  const drawdowns = result.drawdowns || {};

  const symKeys = Object.keys(data).filter(k => data[k] && data[k].some(m => m.return !== null));
  if (symKeys.length === 0) {
    empty.innerHTML = "<div>" + __("yearly.errorNoData") + "</div>";
    empty.style.display = "block";
    table.style.display = "none";
    $("pcChartWrap").style.display = "none";
    return;
  }

  empty.style.display = "none";
  table.style.display = "";

  const minVal = parseFloat(minRange.value) || -50;
  const maxVal = parseFloat(maxRange.value) || 50;

  const nameLookup = {};
  for (const s of symbols) nameLookup[s.symbol] = s.name || null;

  // Transposed table: rows = months, columns = symbols
  // Header: 月份 | SYM1 | SYM2 | ...
  tableHead.innerHTML = `<th>${year}</th>` +
    symKeys.map(sym => {
      const name = nameLookup[sym];
      return name ? `<th>${sym}<span class="pc-th-name">${name}</span></th>` : `<th>${sym}</th>`;
    }).join("");

  // Build monthMap[sym][month] = return
  const monthMap = {};
  const monthDrawdownMap = {};
  for (const sym of symKeys) {
    monthMap[sym] = {};
    monthDrawdownMap[sym] = {};
    for (const m of data[sym]) {
      monthMap[sym][m.month] = m.return;
      monthDrawdownMap[sym][m.month] = m;
    }
  }

  const annualReturns = {};
  for (const sym of symKeys) {
    annualReturns[sym] = compoundedAnnualReturn(data[sym]);
  }

  // Body rows: 12 months then annual total
  const rows = [];
  for (let m = 1; m <= 12; m++) {
    let cells = `<td>${__("yearly.monthLabel", {m: m})}</td>`;
    for (const sym of symKeys) {
      const val = monthMap[sym][m];
      const clr = val !== null ? cellColor(val, minVal, maxVal) : { bg: "transparent", text: "var(--apple-text-tertiary)" };
      const drawdown = monthDrawdownMap[sym][m];
      cells += `<td title="${escapeHtml(metricCellTitle(val, drawdown))}" style="background:${clr.bg};color:${clr.text};">${metricCellMarkup(val, drawdown)}</td>`;
    }
    rows.push(`<tr>${cells}</tr>`);
  }

  // Annual total row (with top border to distinguish)
  let annualCells = `<td style="font-weight:600;">${__("yearly.annualTotal")}</td>`;
  for (const sym of symKeys) {
    const val = annualReturns[sym];
    const clr = val !== null ? cellColor(val, minVal, maxVal) : { bg: "transparent", text: "var(--apple-text-tertiary)" };
    const drawdown = drawdowns[sym] && drawdowns[sym][String(year)];
    annualCells += `<td title="${escapeHtml(metricCellTitle(val, drawdown))}" style="background:${clr.bg};color:${clr.text};font-weight:600;">${metricCellMarkup(val, drawdown)}</td>`;
  }
  rows.push(`<tr style="border-top:2px solid var(--apple-divider);">${annualCells}</tr>`);

  tableBody.innerHTML = rows.join("");

  // Annual note
  let note = $("pcMonthlyBatchNote");
  if (!note) {
    note = document.createElement("div");
    note.id = "pcMonthlyBatchNote";
    table.parentElement.appendChild(note);
  }
  note.style.cssText = "margin-top:8px;font-size:12px;color:var(--apple-text-tertiary);";
  note.textContent = __("yearly.annualNote");

  // Render monthly trend chart (reset hidden state)
  _mChartHidden = [];
  renderMonthlyChart(year, symKeys, monthMap, monthDrawdownMap);
}

function roundTo(val, decimals) {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

// ─── State persistence (localStorage) ───

function saveState() {
  try {
    var state = {
      symbols: symbols.map(function (s) { return { symbol: s.symbol, type: s.type, name: s.name || null }; }),
      minRange: minRange.value,
      maxRange: maxRange.value,
      selectedYear: yearSelect ? yearSelect.value : "",
      metricDisplay: metricDisplay ? metricDisplay.value : "combined",
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (_) { /* quota exceeded or private browsing — silently ignore */ }
}

function restoreState() {
  try {
    var raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    var state = JSON.parse(raw);
    if (state.symbols && Array.isArray(state.symbols)) {
      symbols = state.symbols.map(function (item) {
        return Object.assign({}, item, {
          symbol: normalizeAssetSymbol(item.symbol, item.type),
        });
      });
    }
    if (state.minRange != null) minRange.value = state.minRange;
    if (state.maxRange != null) maxRange.value = state.maxRange;
    if (state.selectedYear && yearSelect) yearSelect.value = state.selectedYear;
    if (metricDisplay && ["combined", "return"].includes(state.metricDisplay)) {
      metricDisplay.value = state.metricDisplay;
    }
    return symbols.length > 0;
  } catch (_) {
    return false;
  }
}

// ─── Data freshness indicator ───

function updateFreshness() {
  var el = document.getElementById("pcFreshness");
  if (!el) return;
  if (!_lastFetchTime) { el.style.display = "none"; return; }
  var diffMs = Date.now() - _lastFetchTime;
  var diffMin = Math.floor(diffMs / 60000);
  var text;
  if (diffMin < 1) text = __("status.justNow");
  else if (diffMin < 60) text = __("status.minutesAgo", {n: diffMin});
  else { var hrs = Math.floor(diffMin / 60); text = __("status.hoursAgo", {n: hrs}); }
  el.textContent = "· " + text;
  el.className = "pc-freshness" + (diffMin > 30 ? " stale" : "");
  el.style.display = "";
}

// ─── CSV export ───

function exportCSV() {
  var result = _lastMonthlyData || _lastYearlyData;
  if (!result || !result.data) return;
  var data = result.data;
  var combined = showDrawdownInCells();

  // Determine active symbols
  var activeSymbols = symbols.filter(function (s) {
    var d = data[s.symbol];
    return d && (Array.isArray(d) ? d.some(function (m) { return m.return != null; }) : Object.keys(d).length > 0);
  });
  if (activeSymbols.length === 0) return;

  var symKeys = activeSymbols.map(function (s) { return s.symbol; });
  var rows = [];
  var headers = [
    _lastMonthlyData ? String(_lastMonthlyData.year) : __("yearly.colYear"),
  ];
  symKeys.forEach(function (sym) {
    headers.push(combined ? sym + " " + __("yearly.returnShort") : sym);
    if (combined) headers.push(sym + " " + __("yearly.maxDrawdown"));
  });
  rows.push(headers);

  if (_lastMonthlyData) {
    for (var month = 1; month <= 12; month++) {
      var monthCells = [__("yearly.monthLabel", {m: month})];
      symKeys.forEach(function (sym) {
        var entry = (data[sym] || []).find(function (item) { return item.month === month; });
        monthCells.push(entry && entry.return != null ? entry.return.toFixed(2) : "");
        if (combined) {
          var monthlyDrawdown = drawdownValue(entry);
          monthCells.push(monthlyDrawdown != null ? monthlyDrawdown.toFixed(2) : "");
        }
      });
      rows.push(monthCells);
    }
    var annualCells = [__("yearly.annualTotal")];
    symKeys.forEach(function (sym) {
      var annualReturn = compoundedAnnualReturn(data[sym]);
      annualCells.push(annualReturn != null ? annualReturn.toFixed(2) : "");
      if (combined) {
        var annualEntry = _lastMonthlyData.drawdowns
          && _lastMonthlyData.drawdowns[sym]
          && _lastMonthlyData.drawdowns[sym][String(_lastMonthlyData.year)];
        var annualDrawdown = drawdownValue(annualEntry);
        annualCells.push(annualDrawdown != null ? annualDrawdown.toFixed(2) : "");
      }
    });
    rows.push(annualCells);
  } else {
    (_lastYearlyData.years || []).forEach(function (year) {
      var cells = [String(year)];
      symKeys.forEach(function (sym) {
        var val = data[sym] && data[sym][year];
        cells.push(val != null ? val.toFixed(2) : "");
        if (combined) {
          var entry = _lastYearlyData.drawdowns
            && _lastYearlyData.drawdowns[sym]
            && _lastYearlyData.drawdowns[sym][year];
          var drawdown = drawdownValue(entry);
          cells.push(drawdown != null ? drawdown.toFixed(2) : "");
        }
      });
      rows.push(cells);
    });
  }

  function csvCell(value) {
    var text = String(value == null ? "" : value);
    return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }
  var csv = "﻿" + rows.map(function (row) {
    return row.map(csvCell).join(",");
  }).join("\n");
  var blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url;
  a.download = __("yearly.csvFilename");
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ─── Init ───

function setYearlyParamsCollapsed(collapsed) {
  var panel = $("pcYearlyParamsPanel");
  var toggle = $("pcYearlyParamsToggle");
  _yearlyParamsCollapsed = Boolean(collapsed);
  if (panel) panel.style.display = _yearlyParamsCollapsed ? "none" : "block";
  if (toggle) {
    toggle.textContent = __(_yearlyParamsCollapsed ? "detail.expandParams" : "detail.collapseParams");
    toggle.setAttribute("aria-expanded", String(!_yearlyParamsCollapsed));
  }
}

function setBacktestParamsCollapsed(collapsed) {
  var panel = $("btParamsPanel");
  var toggle = $("btParamsToggle");
  _btParamsCollapsed = Boolean(collapsed);
  if (panel) panel.style.display = _btParamsCollapsed ? "none" : "block";
  var history = $("btHistory");
  if (history) history.style.display = _btParamsCollapsed ? "none" : "block";
  if (toggle) {
    toggle.textContent = __(_btParamsCollapsed ? "detail.expandParams" : "detail.collapseParams");
    toggle.setAttribute("aria-expanded", String(!_btParamsCollapsed));
  }
}

async function init() {
  // Load config (presets + color range + color scheme)
  const cfg = await loadConfigFromServer();
  PRESETS = cfg.presets;
  applySiteConfig(cfg.site);
  setConnected(cfg.connected);

  // Apply color scheme from backend if no localStorage override
  if (typeof window.applyColorScheme === 'function') {
    const COLOR_SCHEME_KEY = 'global-asset-history-color-scheme';
    if (!localStorage.getItem(COLOR_SCHEME_KEY)) {
      window.applyColorScheme(cfg.colorScheme || 'green_up');
    }
  }

  // Restore previous state from localStorage (before applying config defaults)
  var hasYearlyPanel = Boolean(
    symInput && typeSelect && addBtn && clearBtn && refreshBtn
    && minRange && maxRange && tags && table && empty
  );
  var hadState = hasYearlyPanel ? restoreState() : false;
  // Only apply config defaults for fields NOT restored
  if (hasYearlyPanel && !hadState) {
    minRange.value = cfg.colorRange.min;
    maxRange.value = cfg.colorRange.max;
  }

  // CSV export button
  var csvBtn = $("pcExportCsv");
  if (csvBtn) csvBtn.addEventListener("click", exportCSV);

  if (metricDisplay) {
    metricDisplay.addEventListener("change", function () {
      saveState();
      var monthlyContainer = $("pcMonthlyContainer");
      if (monthlyContainer) monthlyContainer.innerHTML = "";
      if (_lastYearlyData) renderTable(_lastYearlyData);
      else if (_lastMonthlyData) renderMonthlyTable(_lastMonthlyData);
    });
  }

  var paramsToggle = $("pcYearlyParamsToggle");
  if (paramsToggle) {
    paramsToggle.addEventListener("click", function () {
      setYearlyParamsCollapsed(!_yearlyParamsCollapsed);
    });
  }

  var btParamsToggle = $("btParamsToggle");
  if (btParamsToggle) {
    btParamsToggle.addEventListener("click", function () {
      setBacktestParamsCollapsed(!_btParamsCollapsed);
    });
  }

  // Restore controls only. Yearly data is fetched exclusively after the user
  // explicitly queries or opens a shared parameter link.
  const linked = hasYearlyPanel && gahResearch.incoming();
  const shareYearlyParams = (hasYearlyPanel && typeof gahShare !== "undefined") ? gahShare.params() : null;
  const sharedYearlySymbols = shareYearlyParams && shareYearlyParams.get("symbols")
    ? gahShare.parseTypedSymbols(shareYearlyParams.get("symbols"), "stock", 20)
    : [];
  const hasSharedYearly = sharedYearlySymbols.length > 0;
  if (hasSharedYearly) {
    symbols = sharedYearlySymbols;
    const sharedYear = shareYearlyParams.get("year") || "";
    if (yearSelect) yearSelect.value = /^\d{4}$/.test(sharedYear) ? sharedYear : "";
    if (typeSelect && symbols[0]) typeSelect.value = symbols[0].type;
  } else if (linked) {
    symbols = [linked, ...symbols.filter(s => s.symbol !== linked.symbol || s.type !== linked.type)];
    yearSelect.value = linked.year || "";
    typeSelect.value = linked.type;
  }
  if (hadState || linked || hasSharedYearly) {
    renderTags();
  }
  if (hasYearlyPanel && typeof gahShare !== "undefined") {
    gahShare.register("yearly", function () {
      return {
        symbols: gahShare.formatTypedSymbols(symbols),
        year: yearSelect && yearSelect.value ? yearSelect.value : "",
      };
    });
  }
  if (hasSharedYearly) {
    setTimeout(fetchData, 0);
  }

  if (hasYearlyPanel) gahResearch.bindPicker(item => {
    addSymbol(item.symbol, item.type);
    saveState();
  });

  // Add button
  if (addBtn && symInput && typeSelect) {
    addBtn.addEventListener("click", () => {
      addSymbol(symInput.value, typeSelect.value);
      saveState();
    });
  }

  if (symInput && typeSelect) {
    symInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { addSymbol(symInput.value, typeSelect.value); saveState(); }
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      symbols = [];
      renderTags();
      _sortBy = null; _sortDir = "desc";
      _lastFetchTime = null;
      saveState();
      updateFreshness();
      const mc = $("pcMonthlyContainer");
      if (mc) mc.innerHTML = "";
      const chartWrap = $("pcChartWrap");
      if (chartWrap) chartWrap.style.display = "none";
      _chartData = null;
      _chartDrawdowns = null;
      _chartSymbols = null;
      _chartHidden = [];
      _lastYearlyData = null;
      if (yearSelect) yearSelect.value = "";
      renderMetaInfo(null);
      if (table) table.style.display = "none";
      if (empty) empty.style.display = "block";
    });
  }

  if (refreshBtn) refreshBtn.addEventListener("click", fetchData);

  // Export share card button
  var pcExportBtn = $("pcExportCardBtn");
  if (pcExportBtn && typeof gahShare !== "undefined" && typeof gahShare.exportCard === "function") {
    pcExportBtn.addEventListener("click", function () {
      if (!_chartData || !_chartSymbols || !_chartSymbols.length) return;
      var symNames = _chartSymbols.map(function (entry) {
        return typeof entry === "string" ? entry : (entry && entry.symbol) || "";
      }).filter(Boolean);
      if (!symNames.length) return;
      var metrics = symNames.slice(0, 4).map(function (sym) {
        var yearlyMap = _chartData[sym] || {};
        var years = Object.keys(yearlyMap).sort();
        var latestYear = years[years.length - 1];
        var val = latestYear != null ? Number(yearlyMap[latestYear]) : null;
        return {
          label: sym + (latestYear ? " (" + latestYear + ")" : ""),
          value: val != null && Number.isFinite(val) ? ((val >= 0 ? "+" : "") + val.toFixed(2) + "%") : "—",
          tone: val != null && Number.isFinite(val) ? (val >= 0 ? "positive" : "negative") : "neutral",
        };
      });
      gahShare.exportCard({
        filename: symNames.slice(0, 3).join("-") + "-yearly.png",
        badge: __("toolsNav.yearly"),
        title: symNames.join(" / "),
        subtitle: __("yearly.chartTitle"),
        metrics: metrics,
        chartSvg: $("pcChartSvg") ? $("pcChartSvg").querySelector("svg") : null,
      });
    });
  }

  // Chart close button
  var chartClose = $("pcChartClose");
  if (chartClose) chartClose.addEventListener("click", () => {
    var chartWrap = $("pcChartWrap");
    if (chartWrap) chartWrap.style.display = "none";
  });

  // Backtest buttons
  if (btRun) btRun.addEventListener("click", runBacktest);
  if (btFrequency) btFrequency.addEventListener("change", updateBacktestFrequencyUI);

  // Repopulate the backtest symbol dropdown each time the 回测 tab opens, since
  // symbols may have been added/removed in the 历年涨跌幅 tab and the backtest
  // no longer depends on a prior yearly query.
  document.querySelectorAll('.tab-btn[data-tab="backtest"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      // Ensure backtest container is visible (yearly fetchData may have hidden it)
      if (btWrap) btWrap.style.display = "";
      if (btResult) btResult.style.display = "";
      try { populateBacktestOptions(); } catch (e) { console.error("bt opt fail:", e); }
    });
  });

  // Populate year options and set default
  if (hasYearlyPanel) populateYearOptions();

  // Year select: Enter triggers query, Escape reverts to "历年汇总"
  if (yearSelect) {
    yearSelect.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { saveState(); fetchData(); }
      if (e.key === "Escape") { yearSelect.value = ""; saveState(); fetchData(); }
    });
    yearSelect.addEventListener("change", () => { saveState(); });
  }

  // Render preset chips after loading presets
  if (hasYearlyPanel) renderPresetChips();
  if (typeof updateBacktestFrequencyUI === "function") updateBacktestFrequencyUI();

  const today = new Date().toISOString().slice(0, 10);
  if (btEndDate && !btEndDate.value) btEndDate.value = today;

  // Enter key also triggers search in min/max fields; save on blur
  if (minRange && maxRange) {
    minRange.addEventListener("keydown", (e) => { if (e.key === "Enter") fetchData(); });
    maxRange.addEventListener("keydown", (e) => { if (e.key === "Enter") fetchData(); });
    minRange.addEventListener("change", saveState);
    maxRange.addEventListener("change", saveState);
  }

  // ── Autocomplete: build search index from all presets ──
  var _acIndex = [];
  var _acSeen = {};
  (PRESETS || []).forEach(function (p) {
    (p.symbols || []).forEach(function (s) {
      var key = s.symbol + '|' + s.type;
      if (_acSeen[key]) return;
      _acSeen[key] = true;
      _acIndex.push({ code: s.symbol, name: s.name || '', type: s.type });
    });
  });
  document.querySelectorAll('#downloadGlobalSymbolSelect option[value]').forEach(function (option) {
    var code = String(option.value || '').trim().toUpperCase();
    var key = code + '|global_stock';
    if (!code || _acSeen[key]) return;
    _acSeen[key] = true;
    var labelParts = String(option.textContent || '').split('·');
    _acIndex.push({
      code: code,
      name: labelParts.slice(1).join('·').trim(),
      type: 'global_stock',
    });
  });

  function _acFilter(query) {
    var q = query.trim().toLowerCase();
    if (!q) return [];
    return _acIndex.filter(function (s) {
      return s.code.toLowerCase().indexOf(q) !== -1 ||
             (s.name && s.name.toLowerCase().indexOf(q) !== -1);
    }).slice(0, 10);
  }

  function _acEscape(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function _acMerge(primary, fallback) {
    var seen = {};
    return (primary || []).concat(fallback || []).filter(function (item) {
      var key = (item.code || '').toUpperCase() + '|' + (item.type || 'stock');
      if (!item.code || seen[key]) return false;
      seen[key] = true;
      return true;
    }).slice(0, 10);
  }

  function _acRenderDrop(items) {
    if (!items.length) return '';
    return items.map(function (it, i) {
      var details = [it.name || '', it.exchange || ''].filter(Boolean).join(' · ');
      var label = details ? '<span class="ac-name">' + _acEscape(details) + '</span>' : '';
      return '<button type="button" class="pc-ac-item" data-idx="' + i + '">' +
             '<span class="ac-code">' + _acEscape(it.code) + '</span>' + label +
             '</button>';
    }).join('');
  }

  function attachAutocomplete(inputEl, typeEl) {
    if (!inputEl) return;
    var wrap = document.createElement('span');
    wrap.style.position = 'relative';
    inputEl.parentNode.insertBefore(wrap, inputEl);
    wrap.appendChild(inputEl);

    var drop = document.createElement('div');
    drop.className = 'pc-ac-dropdown';
    wrap.appendChild(drop);

    var items = [], activeIdx = -1;
    var searchTimer = null, searchSequence = 0, selecting = false;

    function renderItems(nextItems) {
      items = nextItems;
      drop.innerHTML = _acRenderDrop(items);
      activeIdx = -1;
      drop.style.display = items.length ? 'block' : 'none';
    }

    async function loadRemoteSuggestions(query, type, sequence, localItems) {
      try {
        var url = SYMBOL_SEARCH_ENDPOINT + '?q=' + encodeURIComponent(query)
          + '&type=' + encodeURIComponent(type || 'stock');
        var response = await fetch(url);
        if (!response.ok) return;
        var payload = await response.json();
        if (sequence !== searchSequence || inputEl.value.trim() !== query) return;
        var remoteItems = (payload.results || []).map(function (item) {
          return {
            code: String(item.symbol || '').toUpperCase(),
            name: item.name || '',
            type: item.type || type || 'stock',
            exchange: item.exchange || '',
          };
        });
        renderItems(_acMerge(remoteItems, localItems));
      } catch (_) { /* Keep the local preset suggestions when search is unavailable. */ }
    }

    function showDropdown() {
      if (selecting) return;
      var q = inputEl.value || '';
      var localItems = _acFilter(q);
      renderItems(localItems);
      window.clearTimeout(searchTimer);
      searchSequence += 1;
      var sequence = searchSequence;
      if (!q.trim()) return;
      searchTimer = window.setTimeout(function () {
        loadRemoteSuggestions(q.trim(), typeEl ? typeEl.value : 'stock', sequence, localItems);
      }, 250);
    }

    function selectItem(it) {
      window.clearTimeout(searchTimer);
      searchSequence += 1;
      inputEl.value = it.code;
      selecting = true;
      if (typeEl && it.type) {
        typeEl.value = it.type;
        typeEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      selecting = false;
      drop.style.display = 'none';
      if (inputEl.id === 'pcSymbolInput' && typeof addSymbol === 'function') {
        addSymbol(it.code, it.type);
      }
    }

    inputEl.addEventListener('input', showDropdown);
    inputEl.addEventListener('focus', showDropdown);
    if (typeEl) {
      typeEl.addEventListener('change', function () {
        if (!selecting && document.activeElement === inputEl) showDropdown();
      });
    }

    inputEl.addEventListener('keydown', function (e) {
      if (!items.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx = Math.min(activeIdx + 1, items.length - 1); _acHighlight(drop, activeIdx); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx = Math.max(activeIdx - 1, 0); _acHighlight(drop, activeIdx); }
      else if (e.key === 'Enter' && activeIdx >= 0) { e.preventDefault(); selectItem(items[activeIdx]); }
      else if (e.key === 'Escape') { drop.style.display = 'none'; }
    });

    document.addEventListener('click', function (e) {
      if (!wrap.contains(e.target)) drop.style.display = 'none';
    });

    drop.addEventListener('click', function (e) {
      var el = e.target.closest('.pc-ac-item');
      if (el) { selectItem(items[parseInt(el.dataset.idx, 10)]); }
    });
  }

  function _acHighlight(drop, idx) {
    drop.querySelectorAll('.pc-ac-item').forEach(function (el, i) {
      el.classList.toggle('active', i === idx);
    });
  }

  // Bind autocomplete
  attachAutocomplete(document.getElementById('pcSymbolInput'), document.getElementById('pcTypeSelect'));
  attachAutocomplete(document.getElementById('pdSymbolInput'), document.getElementById('pdTypeSelect'));
  attachAutocomplete(document.getElementById('downloadSymbolInput'), document.getElementById('downloadTypeSelect'));
  attachAutocomplete(document.getElementById('btSymbolInput'), document.getElementById('btTypeSelect'));
  attachAutocomplete(document.getElementById('crashSymbol'), document.getElementById('crashType'));

  // Expose for dynamically-created inputs (e.g. backtest compare rows).
  window.attachAutocomplete = attachAutocomplete;
  window.dispatchEvent(new Event('gah-autocomplete-ready'));
}

document.addEventListener("DOMContentLoaded", init);
