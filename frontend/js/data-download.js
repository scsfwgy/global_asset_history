(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var DOWNLOAD_STATE_STORAGE_KEY = "gah_download_state";
  var DOWNLOAD_ASSET_TYPES = ["stock", "hk_stock", "global_stock", "crypto", "cn_stock"];
  var DOWNLOAD_PERIODS = ["1m", "5m", "1h", "4h", "daily", "weekly", "monthly", "yearly"];

  function localIsoDate(value) {
    var year = value.getFullYear();
    var month = String(value.getMonth() + 1).padStart(2, "0");
    var day = String(value.getDate()).padStart(2, "0");
    return year + "-" + month + "-" + day;
  }

  function setLoading(on) {
    var el = $("downloadLoading");
    if (el) el.style.display = on ? "flex" : "none";
    ["downloadPreviewBtn", "downloadJsonBtn"].forEach(function (id) {
      var button = $(id);
      if (button) button.disabled = on;
    });
    if ($("downloadGlobalSymbolSelect")) $("downloadGlobalSymbolSelect").disabled = on;
  }

  function showError(message) {
    var el = $("downloadError");
    if (!el) return;
    el.textContent = message || "";
    el.style.display = message ? "block" : "none";
  }

  function formValues() {
    return {
      symbol: ($("downloadSymbolInput")?.value || "").trim().toUpperCase(),
      type: $("downloadTypeSelect")?.value || "crypto",
      basis: $("downloadBasis").disabled ? "adjusted" : $("downloadBasis").value,
      period: $("downloadPeriodSelect")?.value || "daily",
      start_date: $("downloadStartDate")?.value || "",
      end_date: $("downloadEndDate")?.value || "",
    };
  }

  function saveState() {
    var values = formValues();
    values.global_symbol = $("downloadGlobalSymbolSelect")?.value || "";
    try {
      localStorage.setItem(DOWNLOAD_STATE_STORAGE_KEY, JSON.stringify(values));
    } catch (_) { /* localStorage unavailable — keep the current form value */ }
  }

  function validIsoDate(value, latest) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    var parsed = new Date(value + "T00:00:00");
    return !Number.isNaN(parsed.getTime()) && localIsoDate(parsed) === value && value <= latest;
  }

  function validate(values) {
    if (!values.symbol || !values.start_date || !values.end_date) {
      return __("download.errorRequired");
    }
    if (values.start_date > values.end_date) {
      return __("download.errorDateRange");
    }
    return "";
  }

  function enforceIntradayRange() {
    var limits = { "1m": 7, "5m": 60, "1h": 730, "4h": 730 };
    var period = $("downloadPeriodSelect").value;
    var maxDays = limits[period];
    syncBasis();
    if (!maxDays || !$("downloadEndDate").value) return;
    var end = new Date($("downloadEndDate").value + "T00:00:00");
    var earliest = new Date(end.getFullYear(), end.getMonth(), end.getDate() - maxDays + 1);
    var start = $("downloadStartDate").value;
    if (!start || start < localIsoDate(earliest)) {
      $("downloadStartDate").value = localIsoDate(earliest);
    }
  }

  function syncBasis() {
    var basis = $("downloadBasis");
    var single = ["crypto", "cn_stock"].includes($("downloadTypeSelect").value)
      || ["1m", "5m", "1h", "4h"].includes($("downloadPeriodSelect").value);
    if (single && !basis.disabled) basis.dataset.choice = basis.value;
    if (single) basis.value = "source";
    else if (basis.disabled) basis.value = basis.dataset.choice || "adjusted";
    basis.disabled = single;
  }

  function syncAssetTypeControls() {
    syncBasis();
    var isGlobal = $("downloadTypeSelect")?.value === "global_stock";
    var popular = $("downloadGlobalSymbolSelect");
    var hint = $("downloadGlobalHint");
    if (popular) popular.style.display = isGlobal ? "inline-block" : "none";
    if (hint) hint.style.display = isGlobal ? "block" : "none";
  }

  function render(result) {
    var empty = $("downloadEmpty");
    var resultEl = $("downloadResult");
    if (empty) empty.style.display = "none";
    if (resultEl) resultEl.style.display = "block";
    if ($("downloadSummary")) {
      $("downloadSummary").textContent = __("download.summary", {
        symbol: result.symbol,
        period: result.period,
        count: result.count,
      }) + " · " + __("research." + result.basis);
    }
    if ($("downloadPreview")) {
      var preview = Object.assign({}, result, { data: (result.data || []).slice(0, 20) });
      $("downloadPreview").textContent = JSON.stringify(preview, null, 2);
    }
  }

  async function fetchData() {
    var values = formValues();
    saveState();
    var error = validate(values);
    if (error) {
      showError(error);
      throw new Error(error);
    }
    showError("");
    setLoading(true);
    try {
      var response = await fetch(HISTORY_DOWNLOAD_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      var result = await response.json().catch(function () { return {}; });
      if (!response.ok) throw new Error(result.error || "HTTP " + response.status);
      render(result);
      gahResearch.actions($("downloadAssetActions"), result, null, result.start_date, result.end_date);
      if (typeof gahHistoryRecord === "function") {
        gahHistoryRecord("gah_download_history", {
          symbol: result.symbol || values.symbol,
          name: "",
          type: values.type,
        });
      }
      return result;
    } catch (err) {
      showError(__("download.errorRequest") + " " + err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }

  async function preview() {
    try { await fetchData(); } catch (_) {}
  }

  async function downloadJson() {
    var result;
    try {
      result = await fetchData();
    } catch (_) {
      return;
    }
    var json = JSON.stringify(result, null, 2);
    var blob = new Blob([json], { type: "application/json;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = [result.symbol, result.period, result.start_date, result.end_date].join("-") + ".json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 0);
  }

  function restoreState() {
    var today = new Date();
    var yearAgo = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
    var todayValue = localIsoDate(today);
    var defaultStart = localIsoDate(yearAgo);
    $("downloadStartDate").value = defaultStart;
    $("downloadEndDate").value = todayValue;
    $("downloadEndDate").max = todayValue;
    try {
      var saved = JSON.parse(localStorage.getItem(DOWNLOAD_STATE_STORAGE_KEY) || "null");
      if (saved) {
        if (["raw", "adjusted", "both"].includes(saved.basis)) $("downloadBasis").value = saved.basis;
        if (typeof saved.symbol === "string" && saved.symbol.trim()) {
          $("downloadSymbolInput").value = saved.symbol.trim().toUpperCase().slice(0, 20);
        }
        if (DOWNLOAD_ASSET_TYPES.indexOf(saved.type) !== -1) {
          $("downloadTypeSelect").value = saved.type;
        }
        if (DOWNLOAD_PERIODS.indexOf(saved.period) !== -1) {
          $("downloadPeriodSelect").value = saved.period;
        }
        if (validIsoDate(saved.start_date, todayValue)) {
          $("downloadStartDate").value = saved.start_date;
        }
        if (validIsoDate(saved.end_date, todayValue)) {
          $("downloadEndDate").value = saved.end_date;
        }
        if ($("downloadStartDate").value > $("downloadEndDate").value) {
          $("downloadStartDate").value = defaultStart <= $("downloadEndDate").value
            ? defaultStart : $("downloadEndDate").value;
        }
        var popular = $("downloadGlobalSymbolSelect");
        var preferredPopular = saved.global_symbol || $("downloadSymbolInput").value;
        if (popular && Array.from(popular.options).some(function (option) {
          return option.value === preferredPopular;
        })) {
          popular.value = preferredPopular;
        }
      }
    } catch (_) {}
    enforceIntradayRange();
    syncAssetTypeControls();
  }

  function init() {
    if (!$("downloadPreviewBtn")) return;
    restoreState();
    const linked = gahResearch.apply($("downloadSymbolInput"), $("downloadTypeSelect"), $("downloadStartDate"), $("downloadEndDate"));
    if (linked) {
      if (linked.start) $("downloadPeriodSelect").value = "daily";
      $("downloadGlobalSymbolSelect").value = linked.symbol;
      syncAssetTypeControls();
    }
    var hasSharedDownload = false;
    if (typeof gahShare !== "undefined") {
      var sp = gahShare.params();
      var periodSel = $("downloadPeriodSelect");
      var basisSel = $("downloadBasis");
      if (sp.get("period") && periodSel && Array.from(periodSel.options).some(function (o) { return o.value === sp.get("period"); })) {
        periodSel.value = sp.get("period");
        hasSharedDownload = true;
      }
      if (sp.get("basis") && basisSel && Array.from(basisSel.options).some(function (o) { return o.value === sp.get("basis"); })) {
        basisSel.value = sp.get("basis");
        hasSharedDownload = true;
      }
      if (sp.get("share") === "1") hasSharedDownload = true;
      if (hasSharedDownload) {
        enforceIntradayRange();
        syncAssetTypeControls();
      }
      gahShare.register("download", function () {
        var typeVal = $("downloadTypeSelect") ? $("downloadTypeSelect").value : "stock";
        return {
          symbol: normalizeAssetSymbol($("downloadSymbolInput") ? $("downloadSymbolInput").value : "", typeVal),
          type: typeVal,
          period: periodSel ? periodSel.value : "",
          basis: basisSel ? basisSel.value : "",
          start: $("downloadStartDate") ? $("downloadStartDate").value : "",
          end: $("downloadEndDate") ? $("downloadEndDate").value : "",
        };
      });
    }
    if (hasSharedDownload && $("downloadSymbolInput") && $("downloadSymbolInput").value.trim()) {
      setTimeout(preview, 0);
    }
    $("downloadBasis").addEventListener("change", saveState);
    $("downloadPreviewBtn").addEventListener("click", preview);
    $("downloadJsonBtn").addEventListener("click", downloadJson);
    $("downloadPeriodSelect").addEventListener("change", function () {
      enforceIntradayRange();
      saveState();
    });
    $("downloadStartDate").addEventListener("change", saveState);
    $("downloadEndDate").addEventListener("change", function () {
      enforceIntradayRange();
      saveState();
    });
    $("downloadTypeSelect").addEventListener("change", function () {
      syncAssetTypeControls();
      saveState();
    });
    $("downloadGlobalSymbolSelect").addEventListener("change", function () {
      if (this.value) $("downloadSymbolInput").value = this.value;
      saveState();
    });
    $("downloadSymbolInput").addEventListener("input", saveState);
    $("downloadSymbolInput").addEventListener("keydown", function (event) {
      if (event.key === "Enter") preview();
    });
    if (typeof gahHistoryBind === "function") {
      gahHistoryBind("gah_download_history", $("downloadHistory"), function (rec) {
        var input = $("downloadSymbolInput");
        var typeSel = $("downloadTypeSelect");
        if (input) input.value = rec.symbol.slice(0, 20);
        if (typeSel) {
          typeSel.value = rec.type;
          typeSel.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
