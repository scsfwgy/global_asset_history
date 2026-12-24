/** Crash statistics — detect big single-day drops, recovery metrics, and charts. */

(function () {
    /* ── DOM refs ── */
    const btnRun = document.getElementById("crashRunBtn");
    const symbolInput = document.getElementById("crashSymbol");
    const typeSelect = document.getElementById("crashType");
    const startInput = document.getElementById("crashStartDate");
    const endInput = document.getElementById("crashEndDate");
    const thresholdInput = document.getElementById("crashThreshold");
    const periodTypeSelect = document.getElementById("crashPeriodType");
    const periodDaysInput = document.getElementById("crashPeriodDays");
    const periodDaysWrap = document.getElementById("crashPeriodDaysWrap");
    const chartDaysInput = document.getElementById("crashChartDays");
    const resultWrap = document.getElementById("crashResult");
    const summaryDiv = document.getElementById("crashSummary");
    const tableBody = document.getElementById("crashTableBody");
    const tableHead = document.getElementById("crashTableHead");
    const tableWrap = document.getElementById("crashTableWrap");
    const loadingEl = document.getElementById("crashLoading");
    const errorEl = document.getElementById("crashError");
    const emptyEl = document.getElementById("crashEmpty");
    const closeBtn = document.getElementById("crashCloseBtn");

    /* ── State ── */
    var _lastCrashes = [];        // crash events from last query
    var _lastSymbol = "";
    var _lastAssetType = "";
    var _expandedRowIdx = -1;    // currently expanded crash index
    var _paramsCollapsed = false;
    const CRASH_SYMBOL_STORAGE_KEY = "gah_crash_symbol";

    function saveSymbolPreference(symbol, type) {
        try {
            localStorage.setItem(CRASH_SYMBOL_STORAGE_KEY, JSON.stringify({
                symbol: symbol,
                type: type,
            }));
        } catch (_) { /* localStorage unavailable — keep the current form value */ }
    }

    function restoreSymbolPreference() {
        try {
            var raw = localStorage.getItem(CRASH_SYMBOL_STORAGE_KEY);
            if (!raw) return false;
            var state = JSON.parse(raw);
            var type = state && state.type;
            var symbol = normalizeAssetSymbol(state && state.symbol || "", type);
            if (!symbol) return false;
            if (symbolInput) symbolInput.value = symbol;
            if (typeSelect && ["stock", "hk_stock", "global_stock", "crypto", "cn_stock"].indexOf(type) !== -1) {
                typeSelect.value = type;
            }
            return true;
        } catch (_) {
            return false;
        }
    }

    function saveCurrentPreference() {
        var type = typeSelect ? typeSelect.value : "stock";
        var symbol = normalizeAssetSymbol(symbolInput && symbolInput.value || "", type);
        if (symbol) saveSymbolPreference(symbol, type);
    }

    function syncPeriodControls() {
        var isNDays = periodTypeSelect && periodTypeSelect.value === "n_days";
        if (periodDaysWrap) periodDaysWrap.style.display = isNDays ? "inline-flex" : "none";
        if (periodDaysInput) periodDaysInput.disabled = !isNDays;
    }

    function getPeriodLabel(periodType, periodDays) {
        if (periodType === "n_days") {
            return __("crash.periodNDaysValue", {days: periodDays});
        }
        var keys = {
            day: "crash.periodDay",
            week: "crash.periodWeek",
            month: "crash.periodMonth",
        };
        return __(keys[periodType] || keys.day);
    }

    function formatPeriodRange(crash) {
        var start = crash.period_start_date || crash.pre_crash_date;
        var end = crash.period_end_date || crash.crash_date;
        return start && end && start !== end ? start + " ~ " + end : (end || start || "—");
    }

    function setParamsCollapsed(collapsed) {
        var panel = document.getElementById("crashParamsPanel");
        var toggle = document.getElementById("crashParamsToggle");
        _paramsCollapsed = Boolean(collapsed);
        if (panel) panel.style.display = _paramsCollapsed ? "none" : "block";
        if (toggle) {
            toggle.textContent = __(_paramsCollapsed ? "detail.expandParams" : "detail.collapseParams");
            toggle.setAttribute("aria-expanded", String(!_paramsCollapsed));
        }
    }

    /* ── Init ── */
    function init() {
        var now = new Date();
        var defaultStart = new Date(2020, 0, 1); // 2020-01-01
        restoreSymbolPreference();
        if (endInput) endInput.value = now.toISOString().slice(0, 10);
        if (startInput) startInput.value = defaultStart.toISOString().slice(0, 10);
        gahResearch.apply(symbolInput, typeSelect, startInput, endInput);
        var hasSharedCrash = false;
        if (typeof gahShare !== "undefined") {
            var sp = gahShare.params();
            if (sp.has("threshold") && thresholdInput) {
                var th = parseFloat(sp.get("threshold"));
                if (Number.isFinite(th) && th > 0) thresholdInput.value = String(th);
                hasSharedCrash = true;
            }
            if (sp.has("period") && periodTypeSelect) {
                var pv = sp.get("period");
                if (Array.from(periodTypeSelect.options).some(function (o) { return o.value === pv; })) {
                    periodTypeSelect.value = pv;
                    hasSharedCrash = true;
                }
            }
            if (sp.has("days") && periodDaysInput) {
                var dv = parseInt(sp.get("days"), 10);
                if (Number.isFinite(dv) && dv >= 2 && dv <= 250) {
                    periodDaysInput.value = String(dv);
                    hasSharedCrash = true;
                }
            }
            if (sp.get("share") === "1") hasSharedCrash = true;
            gahShare.register("crash", function () {
                var pt = periodTypeSelect ? periodTypeSelect.value : "day";
                return {
                    symbol: normalizeAssetSymbol(symbolInput ? symbolInput.value : "", typeSelect ? typeSelect.value : "stock"),
                    type: typeSelect ? typeSelect.value : "stock",
                    start: startInput ? startInput.value : "",
                    end: endInput ? endInput.value : "",
                    threshold: thresholdInput ? thresholdInput.value : "",
                    period: pt,
                    days: pt === "n_days" && periodDaysInput ? periodDaysInput.value : "",
                };
            });
        }
        syncPeriodControls();
        if (hasSharedCrash && symbolInput && symbolInput.value.trim()) {
            setTimeout(run, 0);
        }
        var paramsToggle = document.getElementById("crashParamsToggle");
        if (paramsToggle) {
            paramsToggle.addEventListener("click", function () {
                setParamsCollapsed(!_paramsCollapsed);
            });
        }
        if (typeof gahHistoryBind === "function") {
            gahHistoryBind("gah_crash_history", document.getElementById("crashHistory"), function (rec) {
                symbolInput.value = rec.symbol;
                typeSelect.value = rec.type;
            });
        }
    }

    /* ── Run query ── */
    function run() {
        var assetType = typeSelect.value;
        var symbol = normalizeAssetSymbol(symbolInput.value || "", assetType);
        symbolInput.value = symbol;
        var startDate = (startInput.value || "").trim();
        var endDate = (endInput.value || "").trim();
        var threshold = parseFloat(thresholdInput.value || "4.77");
        var periodType = periodTypeSelect ? periodTypeSelect.value : "day";
        var periodDays = parseInt(periodDaysInput ? periodDaysInput.value : "5", 10);

        if (!symbol) { showError(__("crash.errorNoSymbol"), run); return; }
        if (!startDate || !endDate) { showError(__("crash.errorNoDate"), run); return; }
        if (isNaN(threshold) || threshold <= 0) { showError(__("crash.errorDropPositive"), run); return; }
        if (periodType === "n_days" && (isNaN(periodDays) || periodDays < 2 || periodDays > 250)) {
            showError(__("crash.errorPeriodDays"), run);
            return;
        }
        saveSymbolPreference(symbol, assetType);

        setLoading(true);
        hideError();
        resultWrap.style.display = "none";
        _expandedRowIdx = -1;

        fetch(CRASH_STATS_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                symbol: symbol,
                type: assetType,
                start_date: startDate,
                end_date: endDate,
                threshold_pct: threshold,
                period_type: periodType,
                period_days: periodDays,
            }),
        })
            .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
            .then(function (res) {
                setLoading(false);
                if (!res.ok || res.data.error) { showError(res.data.error || __("crash.requestFailed"), run); return; }
                render(res.data);
                gahResearch.actions(document.getElementById("crashAssetActions"), {symbol, type:assetType}, null, startDate, endDate);
                if (typeof gahHistoryRecord === "function") {
                    gahHistoryRecord("gah_crash_history", { symbol: symbol, name: "", type: assetType });
                }
            })
            .catch(function (e) {
                setLoading(false);
                showError(e.message || __("crash.networkError"), run);
            });
    }

    /* ── Render table ── */
    function render(data) {
        resultWrap.style.display = "block";
        var s = data.summary;
        var crashes = data.crashes || [];
        _lastCrashes = crashes;
        _lastSymbol = data.symbol;
        _lastAssetType = data.type;

        // Summary grid
        var recoveredPct = s.total_crashes > 0 ? Math.round(s.recovered / s.total_crashes * 100) : 0;
        var periodLabel = getPeriodLabel(data.period_type || "day", data.period_days);
        summaryDiv.innerHTML = '<div class="crash-period-context">' + __("crash.periodSummary", {period: periodLabel, pct: data.threshold_pct}) + '</div>' +
            '<div class="crash-summary-grid">' +
            '<div class="crash-summary-item"><div class="crash-summary-label">' + __("crash.crashCount") + '</div><div class="crash-summary-val" style="color:' + (s.total_crashes > 0 ? 'var(--data-negative)' : 'var(--data-positive)') + '">' + s.total_crashes + '</div></div>' +
            '<div class="crash-summary-item"><div class="crash-summary-label">' + __("crash.recovered") + '</div><div class="crash-summary-val">' + s.recovered + ' / ' + s.total_crashes + ' (' + recoveredPct + '%)</div></div>' +
            '<div class="crash-summary-item"><div class="crash-summary-label">' + __("crash.avgRecoveryDays") + '</div><div class="crash-summary-val">' + (s.avg_recovery_days != null ? s.avg_recovery_days : "—") + '</div></div>' +
            '<div class="crash-summary-item"><div class="crash-summary-label">' + __("crash.medianRecoveryDays") + '</div><div class="crash-summary-val">' + (s.median_recovery_days != null ? s.median_recovery_days : "—") + '</div></div>' +
            '<div class="crash-summary-item"><div class="crash-summary-label">' + __("crash.maxDrop") + '</div><div class="crash-summary-val" style="color:var(--data-negative)">' + (s.max_drop_pct != null ? s.max_drop_pct.toFixed(2) + "%" : "—") + '</div></div>' +
            '<div class="crash-summary-item"><div class="crash-summary-label">' + __("crash.avgDrop") + '</div><div class="crash-summary-val" style="color:var(--data-negative)">' + (s.avg_drop_pct != null ? s.avg_drop_pct.toFixed(2) + "%" : "—") + '</div></div>' +
            '</div>';

        // Table header
        tableHead.innerHTML = '<th>' + __("crash.colPeriod") + '</th><th>' + __("crash.colPeriodOpen") + '</th><th>' + __("crash.colPeriodClose") + '</th><th>' + __("crash.colDrop") + '</th><th>' + __("crash.colBottomDate") + '</th><th>' + __("crash.colBottomPrice") + '</th><th>' + __("crash.colBottomDrop") + '</th><th>' + __("crash.colBottomDays") + '</th><th>' + __("crash.colRecoveryDate") + '</th><th>' + __("crash.colRecoveryClose") + '</th><th>' + __("crash.colRecoveryDays") + '</th><th>' + __("crash.colStatus") + '</th>';

        if (crashes.length === 0) {
            tableWrap.style.display = "none";
            emptyEl.style.display = "block";
            emptyEl.innerHTML = '<div style="font-size:24px;margin-bottom:8px;">&#9989;</div><div>' + __("crash.noCrashFound", {pct: data.threshold_pct, period: periodLabel}) + '</div>';
        } else {
            tableWrap.style.display = "block";
            emptyEl.style.display = "none";

            var bodyHtml = "";
            crashes.forEach(function (c, idx) {
                var statusHtml = c.recovered
                    ? '<span class="crash-status recovered">' + __("crash.statusRecovered") + '</span>'
                    : '<span class="crash-status not-recovered">' + __("crash.statusNotRecovered") + '</span>';
                bodyHtml += '<tr class="crash-row" data-crash-idx="' + idx + '">' +
                    '<td>' + formatPeriodRange(c) + '</td>' +
                    '<td>' + c.pre_crash_close.toFixed(2) + '</td>' +
                    '<td style="color:var(--data-negative);">' + c.crash_close.toFixed(2) + '</td>' +
                    '<td style="color:var(--data-negative);font-weight:600;">' + c.drop_pct.toFixed(2) + '%</td>' +
                    '<td>' + c.bottom_date + '</td>' +
                    '<td style="color:var(--data-negative);">' + c.bottom_close.toFixed(2) + '</td>' +
                    '<td style="color:var(--data-negative);font-weight:600;">' + c.bottom_pct.toFixed(2) + '%</td>' +
                    '<td>' + c.days_to_bottom + '</td>' +
                    '<td>' + (c.recovery_date || "—") + '</td>' +
                    '<td style="color:var(--data-positive);">' + (c.recovery_close != null ? c.recovery_close.toFixed(2) : "—") + '</td>' +
                    '<td>' + (c.recovery_days != null ? c.recovery_days : "—") + '</td>' +
                    '<td>' + statusHtml + '</td>' +
                    '</tr>';
            });
            tableBody.innerHTML = bodyHtml;

            // Bind click handlers
            var rows = tableBody.querySelectorAll("tr.crash-row");
            rows.forEach(function (row) {
                row.addEventListener("click", function () {
                    var idx = parseInt(row.getAttribute("data-crash-idx"), 10);
                    onRowClick(idx);
                });
            });
        }
    }

    /* ── Row click: toggle chart ── */
    function onRowClick(idx) {
        var crash = _lastCrashes[idx];
        if (!crash) return;

        // If clicking the already-expanded row, collapse it
        if (_expandedRowIdx === idx) {
            collapseChart();
            return;
        }

        // Remove previous expansion
        collapseChart();

        // Expand this row
        _expandedRowIdx = idx;
        var row = tableBody.querySelector('tr[data-crash-idx="' + idx + '"]');
        if (row) row.classList.add("expanded");

        // Insert chart row after the clicked row
        var chartRow = document.createElement("tr");
        chartRow.className = "crash-chart-row";
        chartRow.id = "crashChartRow";
        var chartTd = document.createElement("td");
        chartTd.colSpan = 12;
        chartTd.innerHTML = '<div class="crash-chart-container" id="crashChartContainer">' +
            '<div style="display:flex;align-items:center;justify-content:center;padding:40px;color:var(--apple-text-tertiary);">' +
                '<div class="spinner" style="margin-right:10px;"></div>' + __("crash.loadingChart") +
            '</div></div>';
        chartRow.appendChild(chartTd);
        row.parentNode.insertBefore(chartRow, row.nextSibling);

        // Fetch chart data
        var tradingDays = parseInt(chartDaysInput.value || "30", 10);
        fetch(CRASH_CHART_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                symbol: _lastSymbol,
                type: _lastAssetType,
                pre_crash_date: crash.pre_crash_date,
                trading_days: tradingDays,
            }),
        })
            .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
            .then(function (res) {
                if (!res.ok || res.data.error) {
                    document.getElementById("crashChartContainer").innerHTML =
                        '<div style="padding:20px;color:var(--data-negative);">' + __("crash.loadFailed") + (res.data.error || __("crash.unknownError")) + '</div>';
                    return;
                }
                renderCrashChart(res.data, crash);
            })
            .catch(function (e) {
                document.getElementById("crashChartContainer").innerHTML =
                    '<div style="padding:20px;color:var(--data-negative);">' + __("crash.loadFailed") + e.message + '</div>';
            });
    }

    function collapseChart() {
        var chartRow = document.getElementById("crashChartRow");
        if (chartRow) chartRow.parentNode.removeChild(chartRow);
        if (_expandedRowIdx >= 0) {
            var row = tableBody.querySelector('tr[data-crash-idx="' + _expandedRowIdx + '"]');
            if (row) row.classList.remove("expanded");
        }
        _expandedRowIdx = -1;
    }

    /* ── SVG Chart ── */
    function getCrashChartColors() {
        var s = getComputedStyle(document.documentElement);
        return {
            line: "#2997ff",
            preCrash: "var(--apple-text-tertiary)",
            bottom: s.getPropertyValue('--data-negative').trim() || '#ff453a',
            recovery: s.getPropertyValue('--data-positive').trim() || '#30d158',
            crashDot: "#ff9f0a",
            grid: "var(--apple-divider)",
            up: s.getPropertyValue('--data-positive').trim() || '#30d158',
            down: s.getPropertyValue('--data-negative').trim() || '#ff453a',
        };
    }

    function renderCrashChart(chartData, crash) {
        var C = getCrashChartColors();
        var prices = chartData.prices || [];
        if (prices.length < 2) {
            document.getElementById("crashChartContainer").innerHTML =
                '<div style="padding:20px;color:var(--apple-text-tertiary);">' + __("crash.insufficientData") + '</div>';
            return;
        }

        var preCrashClose = crash.pre_crash_close != null
            ? crash.pre_crash_close
            : chartData.pre_crash_close;
        var W = 700, H = 320;
        var PAD = { top: 24, right: 60, bottom: 66, left: 64 };
        var cw = W - PAD.left - PAD.right;
        var ch = H - PAD.top - PAD.bottom;
        var plotBottom = H - PAD.bottom;

        // Use candlesticks when the backend provided OHLC AND the window is
        // small enough for candles to stay readable; otherwise fall back to a
        // close-only line chart (e.g. A-share indices, or very wide windows).
        var useCandles = !!chartData.has_ohlc && prices.length <= 80;

        // Find value range. In candle mode include highs/lows so wicks fit.
        var allVals = [];
        prices.forEach(function (p) {
            if (useCandles) {
                allVals.push(p.high, p.low);
            } else {
                allVals.push(p.close);
            }
        });
        if (preCrashClose != null) allVals.push(preCrashClose);
        var minVal = Math.min.apply(null, allVals);
        var maxVal = Math.max.apply(null, allVals);
        var range = maxVal - minVal || 1;
        var yMin = minVal - range * 0.08;
        var yMax = maxVal + range * 0.08;
        var yRange = yMax - yMin;

        // ── Horizontal layout ──
        // Cap the per-point slot width so that a few data points pack to the
        // LEFT instead of stretching across the full width (which looks sparse
        // and ugly). The SVG viewBox is then trimmed to the actual data width so
        // there is no dead space on the right.
        var MAX_SLOT = 24;
        var slot = Math.min(MAX_SLOT, cw / prices.length);
        var plotRight = PAD.left + slot * prices.length;
        var chartW = Math.min(W, plotRight + PAD.right);

        // Coordinate helpers — each point sits at the center of its slot.
        var xPos = function (i) { return PAD.left + (i + 0.5) * slot; };
        var yPos = function (v) { return PAD.top + ch - ((v - yMin) / yRange) * ch; };

        // Identify key indices in the price array
        var periodStartIdx = -1, crashIdx = -1, bottomIdx = -1, recoveryIdx = -1;
        prices.forEach(function (p, i) {
            if (p.date === crash.period_start_date) periodStartIdx = i;
            if (p.date === crash.crash_date) crashIdx = i;
            if (p.date === crash.bottom_date) bottomIdx = i;
            if (crash.recovery_date && p.date === crash.recovery_date) recoveryIdx = i;
        });

        // ── Y-axis grid ──
        var yTicks = 5;
        var yGrid = "";
        for (var i = 0; i <= yTicks; i++) {
            var v = yMin + (yRange * i) / yTicks;
            var y = yPos(v);
            yGrid += '<line x1="' + PAD.left + '" y1="' + y + '" x2="' + plotRight + '" y2="' + y + '" stroke="var(--apple-divider)" stroke-width="1"/>';
            yGrid += '<text x="' + (PAD.left - 8) + '" y="' + (y + 4) + '" text-anchor="end" fill="var(--apple-text-tertiary)" font-size="11">' + v.toFixed(2) + '</text>';
        }

        // ── Pre-crash horizontal reference line ──
        var refLine = "";
        if (preCrashClose != null) {
            var refY = yPos(preCrashClose);
            refLine = '<line x1="' + PAD.left + '" y1="' + refY + '" x2="' + plotRight + '" y2="' + refY + '" stroke="var(--apple-text-tertiary)" stroke-width="1" stroke-dasharray="6,4" opacity="0.5"/>';
            refLine += '<text x="' + (plotRight + 6) + '" y="' + (refY + 4) + '" fill="var(--apple-text-tertiary)" font-size="10">' + __("crash.labelPreCrash") + preCrashClose.toFixed(2) + '</text>';
        }

        // ── Price geometry: candlesticks (with OHLC) or a close line ──
        var seriesSvg = "";
        if (useCandles) {
            // Candle width derived from the (capped) slot size; gap between candles.
            var bodyW = Math.max(2, Math.min(14, slot * 0.62));
            prices.forEach(function (p, i) {
                var cx = xPos(i);
                var up = p.close >= p.open;
                var color = up ? C.up : C.down;
                var yHigh = yPos(p.high);
                var yLow = yPos(p.low);
                var yOpen = yPos(p.open);
                var yClose = yPos(p.close);
                var bodyTop = Math.min(yOpen, yClose);
                var bodyH = Math.max(1, Math.abs(yClose - yOpen));
                // Wick (high-low)
                seriesSvg += '<line x1="' + cx + '" y1="' + yHigh + '" x2="' + cx + '" y2="' + yLow + '" stroke="' + color + '" stroke-width="1"/>';
                // Body (open-close)
                seriesSvg += '<rect x="' + (cx - bodyW / 2) + '" y="' + bodyTop + '" width="' + bodyW + '" height="' + bodyH + '" fill="' + color + '" stroke="' + color + '" stroke-width="0.6"/>';
            });
        } else {
            var linePath = "";
            prices.forEach(function (p, i) {
                linePath += (i === 0 ? "M" : "L") + xPos(i) + "," + yPos(p.close);
            });
            seriesSvg = '<path d="' + linePath + '" fill="none" stroke="' + C.line + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>';
            prices.forEach(function (p, i) {
                var dotColor = C.line, dotR = 1.5;
                if (i === crashIdx) { dotColor = C.crashDot; dotR = 4; }
                else if (i === bottomIdx) { dotColor = C.bottom; dotR = 4; }
                else if (i === recoveryIdx) { dotColor = C.recovery; dotR = 4; }
                seriesSvg += '<circle cx="' + xPos(i) + '" cy="' + yPos(p.close) + '" r="' + dotR + '" fill="' + dotColor + '" stroke="var(--apple-bg)" stroke-width="0.8"/>';
            });
        }

        // ── Key event markers (vertical lines + staggered labels) ──
        // When two events are close together their labels would collide, so we
        // assign each label to the first row where it doesn't overlap the one
        // before it, and draw the guide line down to its own label row.
        var markerDefs = [];
        if (periodStartIdx >= 0 && periodStartIdx !== crashIdx) {
            markerDefs.push({ idx: periodStartIdx, color: C.preCrash, label: __("crash.labelPeriodStart") + " " + prices[periodStartIdx].date });
        }
        if (crashIdx >= 0) markerDefs.push({ idx: crashIdx, color: C.crashDot, label: __("crash.labelCrashDay") + prices[crashIdx].date });
        if (bottomIdx >= 0 && bottomIdx !== crashIdx) markerDefs.push({ idx: bottomIdx, color: C.bottom, label: __("crash.labelBottom") + prices[bottomIdx].date });
        if (recoveryIdx >= 0 && recoveryIdx !== crashIdx && recoveryIdx !== bottomIdx) markerDefs.push({ idx: recoveryIdx, color: C.recovery, label: __("crash.labelRecovery") + prices[recoveryIdx].date });
        markerDefs.sort(function (a, b) { return a.idx - b.idx; });

        // Rough label-width estimate (CJK glyphs are ~10px, ASCII ~5.5px at 10px font).
        function estLabelW(text) {
            var w = 0;
            for (var k = 0; k < text.length; k++) w += text.charCodeAt(k) > 255 ? 10 : 5.5;
            return w;
        }

        var markers = "";
        var markerRowH = 13;
        var markerBaseY = plotBottom + 28;
        var rowRightEdge = [];  // furthest right edge used on each row so far
        markerDefs.forEach(function (m) {
            var cx = xPos(m.idx);
            var halfW = estLabelW(m.label) / 2;
            var left = cx - halfW;
            var row = 0;
            while (row < rowRightEdge.length && left < rowRightEdge[row] + 4) row++;
            rowRightEdge[row] = cx + halfW;
            var labelY = markerBaseY + row * markerRowH;
            markers += '<line x1="' + cx + '" y1="' + PAD.top + '" x2="' + cx + '" y2="' + (labelY - 9) + '" stroke="' + m.color + '" stroke-width="1" stroke-dasharray="3,3" opacity="0.45"/>';
            markers += '<text x="' + cx + '" y="' + labelY + '" text-anchor="middle" fill="' + m.color + '" font-size="10">' + m.label + '</text>';
        });

        // ── X-axis labels (trading-day index) ──
        var xLabels = "";
        var labelInterval = Math.max(1, Math.floor(prices.length / 10));
        prices.forEach(function (p, i) {
            if (i % labelInterval === 0 || i === prices.length - 1 || i === crashIdx || i === bottomIdx || i === recoveryIdx) {
                var relativeDay = crashIdx >= 0 ? i - crashIdx : i - 1;
                var label = "D" + relativeDay;
                if (p.date === crash.period_start_date && periodStartIdx !== crashIdx) {
                    label = __("crash.labelPeriodStart");
                }
                var cx = xPos(i);
                xLabels += '<text x="' + cx + '" y="' + (plotBottom + 14) + '" text-anchor="middle" fill="var(--apple-text-tertiary)" font-size="10">' + label + '</text>';
            }
        });

        // ── Hover tooltip (invisible overlay) ──
        var tooltipRects = "";
        prices.forEach(function (p, i) {
            var cx = xPos(i);
            var attrs = ' data-idx="' + i + '" data-date="' + p.date + '" data-close="' + p.close.toFixed(2) + '"';
            if (p.open != null && p.high != null && p.low != null) {
                attrs += ' data-open="' + p.open.toFixed(2) + '" data-high="' + p.high.toFixed(2) + '" data-low="' + p.low.toFixed(2) + '"';
            }
            // Pct change vs previous trading day's close
            if (i > 0 && prices[i - 1].close) {
                var chg = (p.close / prices[i - 1].close - 1) * 100;
                attrs += ' data-chg="' + chg.toFixed(2) + '"';
            }
            tooltipRects += '<rect x="' + (cx - slot / 2) + '" y="' + PAD.top + '" width="' + slot + '" height="' + ch + '" fill="transparent"' + attrs + '/>';
        });

        // ── Assemble SVG ──
        // The viewBox is trimmed to the data width and the rendered width scaled
        // proportionally, so sparse data shrinks the chart and packs it to the
        // left (the container is a block element) instead of stretching across.
        var widthPct = (chartW / W) * 100;
        var svg = '<svg viewBox="0 0 ' + chartW + ' ' + H + '" style="width:' + widthPct.toFixed(2) + '%;height:auto;display:block;font-family:-apple-system,SF Pro Text,Helvetica,Arial,sans-serif;">' +
            '<rect width="' + chartW + '" height="' + H + '" fill="transparent"/>' +
            yGrid +
            refLine +
            seriesSvg +
            markers +
            xLabels +
            '<g class="crash-chart-hover-zones">' + tooltipRects + '</g>' +
            '</svg>';

        var container = document.getElementById("crashChartContainer");
        container.innerHTML = svg;

        // ── Tooltip element ──
        var tooltipEl = document.createElement("div");
        tooltipEl.className = "crash-chart-tooltip";
        tooltipEl.id = "crashChartTooltip";
        container.appendChild(tooltipEl);

        // ── Hover interactions ──
        var hoverRects = container.querySelectorAll(".crash-chart-hover-zones rect");
        hoverRects.forEach(function (rect) {
            rect.addEventListener("mouseenter", function () {
                var d = rect.getAttribute("data-date");
                var c = rect.getAttribute("data-close");
                var o = rect.getAttribute("data-open");
                var h = rect.getAttribute("data-high");
                var l = rect.getAttribute("data-low");
                var chg = rect.getAttribute("data-chg");
                var html = '<div style="font-weight:600;">' + d + '</div>';
                if (o != null && h != null && l != null) {
                    html += '<div>' + __("crash.tooltipOpen") + ' <span style="color:var(--apple-text-secondary);">' + o + '</span>' +
                        '　' + __("crash.tooltipHigh") + ' <span style="color:var(--data-positive);">' + h + '</span></div>' +
                        '<div>' + __("crash.tooltipLow") + ' <span style="color:var(--data-negative);">' + l + '</span>' +
                        '　' + __("crash.tooltipClose") + ' <span style="color:var(--apple-blue);">' + c + '</span></div>';
                } else {
                    html += '<div>' + __("crash.tooltipClosePrice") + ' <span style="color:var(--apple-blue);">' + c + '</span></div>';
                }
                if (chg != null) {
                    var chgNum = parseFloat(chg);
                    var chgColor = chgNum >= 0 ? "var(--data-positive)" : "var(--data-negative)";
                    html += '<div>' + __("crash.tooltipChange") + ' <span style="color:' + chgColor + ';">' + (chgNum >= 0 ? "+" : "") + chg + '%</span></div>';
                }
                tooltipEl.innerHTML = html;
                tooltipEl.style.display = "block";
            });
            rect.addEventListener("mousemove", function (e) {
                // Position the tooltip in physical pixels relative to the
                // container (which is position:relative). The SVG no longer
                // fills the container width, so scaling by viewBox units would
                // be wrong — use the cursor's pixel offset directly.
                var box = container.getBoundingClientRect();
                var relX = e.clientX - box.left;
                var tooltipW = 150;
                var left = Math.max(0, Math.min(relX + 12, box.width - tooltipW));
                tooltipEl.style.left = left + "px";
                tooltipEl.style.top = "8px";
            });
            rect.addEventListener("mouseleave", function () {
                tooltipEl.style.display = "none";
            });
        });
    }

    /* ── Helpers ── */
    function setLoading(show) {
        loadingEl.style.display = show ? "flex" : "none";
        if (show) resultWrap.style.display = "none";
    }

    function showError(msg, retryFn) {
        errorEl.style.display = "block";
        var html = msg;
        if (retryFn) {
            html += ' <button class="pc-error-retry">' + __("status.retry") + '</button>';
        }
        errorEl.innerHTML = html;
        if (retryFn) {
            var btn = errorEl.querySelector(".pc-error-retry");
            if (btn) btn.addEventListener("click", retryFn);
        }
    }

    function hideError() {
        errorEl.style.display = "none";
    }

    function closeResult() {
        resultWrap.style.display = "none";
        hideError();
        _expandedRowIdx = -1;
    }

    /* ── Bind ── */
    if (btnRun) btnRun.addEventListener("click", run);
    if (closeBtn) closeBtn.addEventListener("click", closeResult);
    if (periodTypeSelect) periodTypeSelect.addEventListener("change", syncPeriodControls);
    if (symbolInput) {
        symbolInput.addEventListener("input", saveCurrentPreference);
        symbolInput.addEventListener("keydown", function (e) {
            if (e.key === "Enter") run();
        });
    }
    if (typeSelect) typeSelect.addEventListener("change", saveCurrentPreference);

    init();
})();
