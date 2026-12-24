/**
 * Unified URL-based state sharing across all GlobalAssetHistory analysis tools.
 *
 * Each tool registers a serializer via gahShare.register(tabName, fn) returning
 * a plain { key: value } object of its current analysis parameters. Clicking
 * the header Share button builds a clean, readable URL with those query params,
 * syncs the address bar, and shares (Web Share API on touch devices) or copies
 * it to the clipboard with visual feedback.
 *
 * When another user opens the shared link, each tool reads gahShare.params()
 * during init(), overrides localStorage defaults, and triggers data loading.
 */
(function (root) {
  "use strict";

  var VALID_ASSET_TYPES = {
    stock: true,
    hk_stock: true,
    global_stock: true,
    crypto: true,
    cn_stock: true,
  };

  var _serializers = {};
  var _toastTimer = null;
  var _btnTimer = null;

  function isIsoDate(str) {
    if (typeof str !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
    var parsed = Date.parse(str);
    return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === str;
  }

  function normalizeSymbolToken(symbol, type) {
    var raw = String(symbol || "").trim().toUpperCase();
    if (!raw) return "";
    if (typeof root.normalizeAssetSymbol === "function") {
      raw = root.normalizeAssetSymbol(raw, type || "stock");
    }
    return /^[A-Z0-9.^=_&-]{1,30}$/.test(raw) ? raw : "";
  }

  function formatTypedSymbols(items) {
    if (!Array.isArray(items)) return "";
    var out = [];
    var seen = {};
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (!item) continue;
      var type = VALID_ASSET_TYPES[item.type] ? item.type : "stock";
      var sym = normalizeSymbolToken(item.symbol, type);
      if (!sym) continue;
      var key = type + ":" + sym;
      if (seen[key]) continue;
      seen[key] = true;
      out.push(key);
    }
    return out.join(",");
  }

  function parseTypedSymbols(raw, defaultType, maxCount) {
    if (typeof raw !== "string" || !raw.trim()) return [];
    var fallback = VALID_ASSET_TYPES[defaultType] ? defaultType : "stock";
    var limit = maxCount || 20;
    var parts = raw.split(",");
    var out = [];
    var seen = {};
    for (var i = 0; i < parts.length && out.length < limit; i++) {
      var token = parts[i].trim();
      if (!token) continue;
      var type = fallback;
      var symRaw = token;
      var colon = token.indexOf(":");
      if (colon > 0) {
        var maybeType = token.slice(0, colon).trim().toLowerCase();
        if (VALID_ASSET_TYPES[maybeType]) {
          type = maybeType;
          symRaw = token.slice(colon + 1);
        }
      }
      var sym = normalizeSymbolToken(symRaw, type);
      if (!sym) continue;
      var key = type + ":" + sym;
      if (seen[key]) continue;
      seen[key] = true;
      out.push({ symbol: sym, type: type });
    }
    return out;
  }

  function formatPortfolio(rows) {
    if (!Array.isArray(rows)) return "";
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r) continue;
      var type = VALID_ASSET_TYPES[r.type] ? r.type : "stock";
      var sym = normalizeSymbolToken(r.symbol, type);
      var weight = Number(r.weight);
      if (!sym || !Number.isFinite(weight) || weight <= 0) continue;
      var wStr = Number.isInteger(weight) ? String(weight) : String(Math.round(weight * 100) / 100);
      out.push(type + ":" + sym + ":" + wStr);
    }
    return out.join(",");
  }

  function parsePortfolio(raw, maxCount) {
    if (typeof raw !== "string" || !raw.trim()) return [];
    var limit = maxCount || 15;
    var parts = raw.split(",");
    var out = [];
    for (var i = 0; i < parts.length && out.length < limit; i++) {
      var segs = parts[i].trim().split(":");
      if (segs.length !== 3) continue;
      var type = segs[0].trim().toLowerCase();
      if (!VALID_ASSET_TYPES[type]) continue;
      var sym = normalizeSymbolToken(segs[1], type);
      var weight = Number(segs[2]);
      if (!sym || !Number.isFinite(weight) || weight <= 0 || weight > 1000) continue;
      out.push({ type: type, symbol: sym, weight: weight });
    }
    return out;
  }

  function buildUrlFromParts(origin, pathname, paramsObj) {
    var url = new URL(pathname || "/", origin || "https://example.com");
    url.search = "";
    if (paramsObj && typeof paramsObj === "object") {
      Object.keys(paramsObj).forEach(function (k) {
        var v = paramsObj[k];
        if (v === undefined || v === null || v === "") return;
        url.searchParams.set(k, String(v));
      });
    }
    return url.href;
  }

  function activeTabName() {
    if (typeof document === "undefined") return null;
    var btn = document.querySelector(".tab-btn.active");
    return btn ? btn.dataset.tab : null;
  }

  function register(tabName, serializer) {
    if (tabName && typeof serializer === "function") {
      _serializers[tabName] = serializer;
    }
  }

  function params() {
    if (typeof window === "undefined") return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }

  function hasParams(keys) {
    var p = params();
    if (!keys || !keys.length) return p.toString().length > 0;
    for (var i = 0; i < keys.length; i++) {
      if (p.has(keys[i])) return true;
    }
    return false;
  }

  function buildUrl(tabName) {
    var tab = tabName || activeTabName();
    var serializer = tab && _serializers[tab];
    if (typeof serializer !== "function") {
      return window.location.href;
    }
    var state = serializer();
    if (!state || typeof state !== "object") {
      return window.location.href;
    }
    return buildUrlFromParts(window.location.origin, window.location.pathname, state);
  }

  function t(key, fallback) {
    if (typeof root.__ === "function") {
      var val = root.__(key);
      if (val && val !== "[" + key + "]") return val;
    }
    return fallback;
  }

  function showToast(message) {
    if (typeof document === "undefined") return;
    var toast = document.getElementById("gahShareToast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "gahShareToast";
      toast.className = "gah-share-toast";
      toast.setAttribute("role", "status");
      toast.setAttribute("aria-live", "polite");
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(function () {
      toast.classList.remove("show");
    }, 2400);
  }

  function copyTextFallback(text) {
    var textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    var ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (_) {
      ok = false;
    }
    document.body.removeChild(textarea);
    return ok;
  }

  function copyToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).then(
        function () { return true; },
        function () { return copyTextFallback(text); }
      );
    }
    return Promise.resolve(copyTextFallback(text));
  }

  function isTouchShareDevice() {
    if (typeof window === "undefined" || typeof navigator === "undefined") return false;
    if (typeof navigator.share !== "function") return false;
    return (window.matchMedia && window.matchMedia("(pointer: coarse)").matches)
      || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  }

  function flashButtonCopied(btn) {
    if (!btn) return;
    btn.classList.add("copied");
    var label = btn.querySelector(".header-share-label");
    if (label) label.textContent = t("share.copiedShort", "已复制");
    clearTimeout(_btnTimer);
    _btnTimer = setTimeout(function () {
      btn.classList.remove("copied");
      if (label) label.textContent = t("share.button", "分享");
    }, 2000);
  }

  function share(triggerBtn) {
    var url = buildUrl();
    try {
      var parsed = new URL(url);
      if (parsed.origin === window.location.origin && window.history && window.history.replaceState) {
        window.history.replaceState(window.history.state, "", parsed.pathname + parsed.search + parsed.hash);
      }
    } catch (_) {}

    if (isTouchShareDevice()) {
      return navigator.share({ title: document.title, url: url }).then(
        function () { return true; },
        function (err) {
          if (err && err.name === "AbortError") return false;
          return copyToClipboard(url).then(function (ok) {
            if (ok) {
              flashButtonCopied(triggerBtn);
              showToast(t("share.copiedToast", "已复制分享链接，对方打开即可看到当前分析参数"));
            } else {
              showToast(t("share.copyFailed", "复制失败，请手动复制浏览器地址栏链接"));
            }
            return ok;
          });
        }
      );
    }

    return copyToClipboard(url).then(function (ok) {
      if (ok) {
        flashButtonCopied(triggerBtn);
        showToast(t("share.copiedToast", "已复制分享链接，对方打开即可看到当前分析参数"));
      } else {
        showToast(t("share.copyFailed", "复制失败，请手动复制浏览器地址栏链接"));
      }
      return ok;
    });
  }

  function bindHeaderButton() {
    var btn = document.getElementById("headerShareBtn");
    if (!btn || btn.dataset.shareBound === "1") return;
    btn.dataset.shareBound = "1";
    btn.addEventListener("click", function () {
      share(btn);
    });
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bindHeaderButton);
    } else {
      bindHeaderButton();
    }
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    var radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function svgToImage(svgEl) {
    return new Promise(function (resolve) {
      if (!svgEl) { resolve(null); return; }
      try {
        var clone = svgEl.cloneNode(true);
        var vb = (clone.getAttribute("viewBox") || "").trim().split(/\s+/).map(Number);
        var w = (vb.length === 4 && vb[2] > 0) ? vb[2] : (svgEl.clientWidth || 960);
        var h = (vb.length === 4 && vb[3] > 0) ? vb[3] : (svgEl.clientHeight || 360);
        clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        clone.setAttribute("width", String(w));
        clone.setAttribute("height", String(h));
        // Resolve CSS custom properties used in inline SVG styles.
        var cs = getComputedStyle(document.documentElement);
        var serialized = new XMLSerializer().serializeToString(clone).replace(/var\((--[a-zA-Z0-9-]+)(?:,\s*([^)]+))?\)/g, function (_, name, fb) {
          var val = cs.getPropertyValue(name).trim();
          return val || (fb ? fb.trim() : "#888");
        });
        var blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
        var url = URL.createObjectURL(blob);
        var img = new Image();
        img.onload = function () {
          URL.revokeObjectURL(url);
          resolve({ img: img, width: w, height: h });
        };
        img.onerror = function () {
          URL.revokeObjectURL(url);
          resolve(null);
        };
        img.src = url;
      } catch (_) {
        resolve(null);
      }
    });
  }

  function exportCard(spec) {
    if (typeof document === "undefined" || !spec) return Promise.resolve(false);
    var isLight = document.documentElement.getAttribute("data-theme") === "light";
    var cs = getComputedStyle(document.documentElement);
    var posColor = cs.getPropertyValue("--data-positive").trim() || "#30d158";
    var negColor = cs.getPropertyValue("--data-negative").trim() || "#ff453a";
    var accentColor = cs.getPropertyValue("--tool-accent").trim() || "#2997ff";
    var bgColor = isLight ? "#f5f5f7" : "#0b0d12";
    var cardBg = isLight ? "#ffffff" : "#151922";
    var tileBg = isLight ? "#f7f8fa" : "#1d2230";
    var borderColor = isLight ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.10)";
    var textPrimary = isLight ? "#1d1d1f" : "#f5f5f7";
    var textSecondary = isLight ? "#6e6e73" : "#98a2b3";

    var metrics = Array.isArray(spec.metrics) ? spec.metrics.slice(0, 4) : [];
    var W = 1200;
    var pad = 44;
    var hasChart = Boolean(spec.chartSvg);
    var chartBoxH = hasChart ? 380 : 0;
    var metricsH = metrics.length ? 116 : 0;
    var H = 190 + metricsH + (hasChart ? chartBoxH + 28 : 0) + 64;

    return svgToImage(spec.chartSvg).then(function (svgInfo) {
      var scale = 2;
      var canvas = document.createElement("canvas");
      canvas.width = W * scale;
      canvas.height = H * scale;
      var ctx = canvas.getContext("2d");
      if (!ctx) return false;
      ctx.scale(scale, scale);

      var fontSans = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Helvetica Neue", Arial, sans-serif';

      // Outer backdrop
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, W, H);

      // Main card container
      roundRectPath(ctx, 20, 20, W - 40, H - 40, 24);
      ctx.fillStyle = cardBg;
      ctx.fill();
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Top badge
      var cursorY = 58;
      if (spec.badge) {
        ctx.font = "600 15px " + fontSans;
        var bw = ctx.measureText(spec.badge).width + 26;
        roundRectPath(ctx, pad, cursorY - 22, bw, 32, 16);
        ctx.fillStyle = isLight ? "rgba(41,151,255,0.12)" : "rgba(41,151,255,0.18)";
        ctx.fill();
        ctx.fillStyle = accentColor;
        ctx.fillText(spec.badge, pad + 13, cursorY);
        cursorY += 42;
      }

      // Title & subtitle
      ctx.fillStyle = textPrimary;
      ctx.font = "700 32px " + fontSans;
      ctx.fillText(String(spec.title || "GlobalAssetHistory").slice(0, 60), pad, cursorY);
      cursorY += 30;
      if (spec.subtitle) {
        ctx.fillStyle = textSecondary;
        ctx.font = "400 17px " + fontSans;
        ctx.fillText(String(spec.subtitle).slice(0, 96), pad, cursorY);
      }
      cursorY += 28;

      // Metrics row
      if (metrics.length) {
        var gap = 16;
        var colW = (W - pad * 2 - gap * (metrics.length - 1)) / metrics.length;
        metrics.forEach(function (m, idx) {
          var mx = pad + idx * (colW + gap);
          roundRectPath(ctx, mx, cursorY, colW, 96, 14);
          ctx.fillStyle = tileBg;
          ctx.fill();
          ctx.strokeStyle = borderColor;
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.fillStyle = textSecondary;
          ctx.font = "500 15px " + fontSans;
          ctx.fillText(String(m.label || "").slice(0, 24), mx + 18, cursorY + 32);

          ctx.fillStyle = m.tone === "positive" ? posColor : (m.tone === "negative" ? negColor : textPrimary);
          ctx.font = "700 26px " + fontSans;
          ctx.fillText(String(m.value || "—").slice(0, 22), mx + 18, cursorY + 72);
        });
        cursorY += metricsH;
      }

      // Embedded SVG chart
      if (svgInfo && svgInfo.img) {
        var boxX = pad;
        var boxW = W - pad * 2;
        roundRectPath(ctx, boxX, cursorY, boxW, chartBoxH, 16);
        ctx.fillStyle = tileBg;
        ctx.fill();
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 1;
        ctx.stroke();

        var innerPad = 14;
        var availW = boxW - innerPad * 2;
        var availH = chartBoxH - innerPad * 2;
        var ratio = Math.min(availW / svgInfo.width, availH / svgInfo.height);
        var drawW = svgInfo.width * ratio;
        var drawH = svgInfo.height * ratio;
        var drawX = boxX + (boxW - drawW) / 2;
        var drawY = cursorY + (chartBoxH - drawH) / 2;
        ctx.drawImage(svgInfo.img, drawX, drawY, drawW, drawH);
        cursorY += chartBoxH + 24;
      }

      // Footer watermark
      var footerY = H - 44;
      ctx.fillStyle = textSecondary;
      ctx.font = "600 15px " + fontSans;
      var host = (window.location && window.location.host) ? window.location.host : "qqq.tools24.uk";
      ctx.fillText("GlobalAssetHistory · " + host, pad, footerY);
      var stamp = new Date().toISOString().slice(0, 10);
      var stampW = ctx.measureText(stamp).width;
      ctx.font = "400 14px " + fontSans;
      ctx.fillText(stamp, W - pad - stampW, footerY);

      return new Promise(function (resolve) {
        canvas.toBlob(function (blob) {
          if (!blob) {
            showToast(t("share.exportCardFailed", "导出分享图失败"));
            resolve(false);
            return;
          }
          var dlUrl = URL.createObjectURL(blob);
          var a = document.createElement("a");
          a.href = dlUrl;
          a.download = String(spec.filename || "global-asset-history.png").replace(/[^a-zA-Z0-9._-]/g, "-");
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(dlUrl); }, 1000);
          showToast(t("share.exportCardDone", "已导出高清分享图"));
          resolve(true);
        }, "image/png");
      });
    });
  }

  var api = {
    register: register,
    params: params,
    hasParams: hasParams,
    buildUrl: buildUrl,
    buildUrlFromParts: buildUrlFromParts,
    share: share,
    exportCard: exportCard,
    isIsoDate: isIsoDate,
    formatTypedSymbols: formatTypedSymbols,
    parseTypedSymbols: parseTypedSymbols,
    formatPortfolio: formatPortfolio,
    parsePortfolio: parsePortfolio,
  };

  root.gahShare = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
