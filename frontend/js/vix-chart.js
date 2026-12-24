/**
 * US Fear Index tab — embedded in price-change.html.
 *
 * - SPY / QQQ candlesticks on left Y-axis as % change
 * - VIX / VXN on right Y-axis as absolute index values
 * - Period switching: 1hour / daily / weekly / monthly (default daily)
 * - Manual bar count input (default 30)
 * - Legend click to toggle series visibility
 * - Hover crosshair with tooltip
 */

(function () {
    function getVixColors() {
        var s = getComputedStyle(document.documentElement);
        return {
            spy: "#2997ff",
            qqq: "#e8a43e",
            positive: s.getPropertyValue('--data-positive').trim() || '#30d158',
            negative: s.getPropertyValue('--data-negative').trim() || '#ff453a',
            vix: s.getPropertyValue('--data-negative').trim() || '#ff453a',
            vxn: '#bf5af2',
            grid: s.getPropertyValue('--apple-chart-grid').trim() || 'rgba(255,255,255,0.10)',
            text: s.getPropertyValue('--apple-chart-text').trim() || 'rgba(255,255,255,0.75)',
            textDim: s.getPropertyValue('--apple-chart-text-dim').trim() || 'rgba(255,255,255,0.50)',
            crosshair: s.getPropertyValue('--apple-chart-crosshair').trim() || 'rgba(255,255,255,0.32)',
            tooltipBg: s.getPropertyValue('--apple-tooltip-bg').trim() || 'rgba(0,0,0,0.85)',
            tooltipText: s.getPropertyValue('--apple-tooltip-text').trim() || '#fff',
        };
    }

    var VIX_COLORS = getVixColors();

    function isStepWise(period) {
        return period === "1hour" || period === "daily";
    }

    var _vixData = null;
    var _vixPeriod = "daily";
    var _vixHidden = {};
    var _vixLoading = false;
    var _fearStatsData = null;
    var _fearStatsPage = 1;
    var _fearStatsPageSize = 50;
    var _fearStatsLoading = false;

    function $(id) { return document.getElementById(id); }

    function readCount() {
        var input = $("vixCountInput");
        var n = input ? parseInt(input.value, 10) : 30;
        if (!Number.isFinite(n)) n = 30;
        n = Math.max(5, Math.min(n, _vixPeriod === "1hour" ? 240 : 2000));
        if (input) input.value = String(n);
        return n;
    }

    function fetchVixData(callback) {
        if (_vixLoading) return;
        _vixLoading = true;

        var loadingEl = $("vixLoading");
        var errorEl = $("vixError");
        if (loadingEl) loadingEl.style.display = "flex";
        if (errorEl) errorEl.style.display = "none";

        fetch(VIX_COMPARISON_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ period: _vixPeriod, count: readCount() }),
        })
            .then(function (r) {
                if (!r.ok) return r.json().then(function (e) { throw new Error(e.error || "HTTP " + r.status); });
                return r.json();
            })
            .then(function (data) {
                _vixData = data;
                if (loadingEl) loadingEl.style.display = "none";
                updateVixAdvice(data.latest_vix, data.stats || {});
                window.VixBadge.update(data.latest_vix);
                renderVixChart();
                if (callback) callback(null, data);
            })
            .catch(function (err) {
                _vixData = null;
                if (loadingEl) loadingEl.style.display = "none";
                if (errorEl) {
                    errorEl.textContent = __("vix.loadFailed") + err.message;
                    errorEl.style.display = "block";
                }
                if (callback) callback(err);
            })
            .finally(function () { _vixLoading = false; });
    }

    function updateVixAdvice(vixVal, stats) {
        var card = $("vixAdviceCard");
        var valEl = $("vixAdviceValue");
        var zoneEl = $("vixAdviceZone");
        var pctEl = $("vixPercentile");
        var corrEl = $("vixCorrelation");
        var tipEl = $("vixAdviceTip");
        if (!card) return;

        var zone = window.VixBadge.zone(vixVal);
        if (!zone) { card.style.display = "none"; return; }

        stats = stats || {};
        card.style.display = "";
        if (valEl) {
            valEl.textContent = vixVal.toFixed(2);
            valEl.style.color = zone.recommend === true ? "var(--data-positive)" :
                                zone.recommend === false ? "var(--data-negative)" :
                                "var(--apple-text-primary)";
        }
        if (zoneEl) { zoneEl.textContent = zone.label; zoneEl.className = "vix-advice-zone " + zone.cls; }
        if (pctEl) {
            if (stats.vix_percentile_1y == null) {
                pctEl.textContent = "--";
                pctEl.style.color = "var(--apple-text-secondary)";
            } else {
                pctEl.textContent = stats.vix_percentile_1y.toFixed(1) + "%";
                pctEl.style.color = stats.vix_percentile_1y >= 80 ? "var(--data-negative)" :
                                    stats.vix_percentile_1y >= 60 ? "#ff9f0a" :
                                    "var(--apple-text-primary)";
            }
        }
        if (corrEl) {
            if (stats.spy_vix_corr_30 == null) {
                corrEl.textContent = "--";
                corrEl.style.color = "var(--apple-text-secondary)";
            } else {
                corrEl.textContent = stats.spy_vix_corr_30.toFixed(2);
                corrEl.style.color = stats.spy_vix_corr_30 > -0.2 ? "#ff9f0a" : "var(--apple-text-primary)";
            }
        }
        if (tipEl) {
            var extras = [];
            if (stats.vix_percentile_1y != null) extras.push(__("vix.percentilePrefix") + stats.vix_percentile_1y.toFixed(1) + __("vix.percentileSuffix"));
            if (stats.spy_vix_corr_30 != null) {
                extras.push(stats.spy_vix_corr_30 > -0.2 ? __("vix.corrWeakening") : __("vix.corrNormal"));
            }
            tipEl.textContent = zone.tip + (extras.length ? "。" + extras.join("；") : "");
        }
    }

    function normalizeCandleSeries(points, fallbackPoints, stepWise) {
        if (!points || points.length < 2) {
            points = (fallbackPoints || []).map(function (p) {
                return {
                    date: p.date,
                    open: p.close,
                    high: p.close,
                    low: p.close,
                    close: p.close,
                    previous_close: null,
                };
            });
        }
        if (!points || points.length < 2) return [];

        var cumulativeBase = points[0].previous_close || points[0].open || points[0].close;
        if (!cumulativeBase) return [];
        var result = [];
        for (var i = 0; i < points.length; i++) {
            var point = points[i];
            var base = cumulativeBase;
            if (stepWise) {
                base = point.previous_close || (i > 0 ? points[i - 1].close : point.open) || point.close;
            }
            if (!base || !point.close) continue;
            var open = Number(point.open || point.close);
            var close = Number(point.close);
            var high = Math.max(Number(point.high || close), open, close);
            var low = Math.min(Number(point.low || close), open, close);
            result.push({
                date: point.date,
                openPct: ((open - base) / base) * 100,
                highPct: ((high - base) / base) * 100,
                lowPct: ((low - base) / base) * 100,
                closePct: ((close - base) / base) * 100,
                pct: ((close - base) / base) * 100,
                open: open,
                high: high,
                low: low,
                close: close,
            });
        }
        return result;
    }

    function vixValueSeries(points) {
        if (!points || points.length < 2) return [];
        return points.map(function (p) { return { date: p.date, value: p.close, close: p.close }; });
    }

    function formatDateLabel(dateStr, period) {
        if (period === "1hour") {
            var t = dateStr.indexOf("T");
            if (t > 0) return dateStr.substring(5, 10) + " " + dateStr.substring(t + 1, t + 6);
            return dateStr;
        }
        if (period === "monthly") return dateStr.substring(0, 7);
        return dateStr.substring(5);
    }

    function rangeWithPad(values, fallbackMin, fallbackMax, padRatio) {
        var valid = values.filter(function (v) { return Number.isFinite(v); });
        if (!valid.length) return { min: fallbackMin, max: fallbackMax, range: fallbackMax - fallbackMin };
        var min = Math.min.apply(null, valid);
        var max = Math.max.apply(null, valid);
        if (min === max) { min -= 1; max += 1; }
        var range = max - min;
        var pad = range * (padRatio || 0.12);
        min -= pad; max += pad;
        return { min: min, max: max, range: max - min };
    }

    function renderVixChart() {
        var container = $("vixChartContainer");
        if (!container || !_vixData) return;

        var stepWise = isStepWise(_vixPeriod);
        var spySeries = { key: "spy", name: "SPY", kind: "candle", axis: "left", points: normalizeCandleSeries(_vixData.spy_candles || [], _vixData.spy || [], stepWise), color: getVixColors().spy };
        var qqqSeries = { key: "qqq", name: "QQQ", kind: "candle", axis: "left", points: normalizeCandleSeries(_vixData.qqq_candles || [], _vixData.qqq || [], stepWise), color: getVixColors().qqq };
        var vixSeries = { key: "vix", name: "VIX", kind: "line", axis: "right", points: vixValueSeries(_vixData.vix || []), color: getVixColors().vix, dash: "4,3" };
        var vxnSeries = { key: "vxn", name: "VXN", kind: "line", axis: "right", points: vixValueSeries(_vixData.vxn || []), color: getVixColors().vxn, dash: "" };
        var allSeries = [spySeries, qqqSeries, vixSeries, vxnSeries];
        var validSeries = allSeries.filter(function (s) { return s.points.length >= 2; });

        if (validSeries.length === 0) {
            container.innerHTML = '<div style="text-align:center;padding:32px;color:var(--apple-text-secondary);">' + __("vix.noData") + '</div>';
            return;
        }

        var CLR = getVixColors();
        var allDates = [];
        var dateSet = {};
        validSeries.forEach(function (s) {
            s.points.forEach(function (p) {
                if (!dateSet[p.date]) { dateSet[p.date] = true; allDates.push(p.date); }
            });
        });
        allDates.sort();
        if (allDates.length < 2) {
            container.innerHTML = '<div style="text-align:center;padding:32px;color:var(--apple-text-secondary);">' + __("vix.insufficientPoints") + '</div>';
            return;
        }

        var visibleLeft = validSeries.filter(function (s) { return s.axis === "left" && !_vixHidden[s.key]; });
        var visibleRight = validSeries.filter(function (s) { return s.axis === "right" && !_vixHidden[s.key]; });
        var leftVals = [];
        visibleLeft.forEach(function (s) {
            s.points.forEach(function (p) {
                leftVals.push(p.openPct, p.highPct, p.lowPct, p.closePct);
            });
        });
        var rightVals = [];
        visibleRight.forEach(function (s) { s.points.forEach(function (p) { rightVals.push(p.value); }); });

        var leftRange = rangeWithPad(leftVals, -1, 1, 0.15);
        var rightRange = rangeWithPad(rightVals, 10, 40, 0.12);

        var W = 920, H = 350;
        var PAD = { top: 22, right: 62, bottom: 38, left: 62 };
        var plotW = W - PAD.left - PAD.right;
        var plotH = H - PAD.top - PAD.bottom;
        var xScale = function (i) { return PAD.left + (i / Math.max(allDates.length - 1, 1)) * plotW; };
        var leftY = function (v) { return PAD.top + plotH - ((v - leftRange.min) / leftRange.range) * plotH; };
        var rightY = function (v) { return PAD.top + plotH - ((v - rightRange.min) / rightRange.range) * plotH; };

        var dateX = {};
        allDates.forEach(function (d, i) { dateX[d] = xScale(i); });
        var slotW = plotW / Math.max(allDates.length - 1, 1);
        var candleWidth = Math.min(8, Math.max(2, slotW * 0.24));

        var svg = '<rect width="' + W + '" height="' + H + '" fill="transparent"/>';
        var gridLines = 5;
        for (var g = 0; g <= gridLines; g++) {
            var leftVal = leftRange.min + (leftRange.range / gridLines) * g;
            var y = leftY(leftVal);
            var rightVal = rightRange.min + (rightRange.range / gridLines) * g;
            svg += '<line x1="' + PAD.left + '" y1="' + y + '" x2="' + (W - PAD.right) + '" y2="' + y + '" stroke="' + CLR.grid + '" stroke-width="0.5"/>';
            svg += '<text x="' + (PAD.left - 6) + '" y="' + (y + 4) + '" fill="' + CLR.textDim + '" font-size="10" text-anchor="end">' + leftVal.toFixed(1) + '%</text>';
            if (visibleRight.length) {
                svg += '<text x="' + (W - PAD.right + 6) + '" y="' + (y + 4) + '" fill="' + getVixColors().vix + '" font-size="10" text-anchor="start" opacity="0.75">' + rightVal.toFixed(1) + '</text>';
            }
        }

        var zeroY = leftY(0);
        if (zeroY > PAD.top && zeroY < H - PAD.bottom) {
            svg += '<line x1="' + PAD.left + '" y1="' + zeroY + '" x2="' + (W - PAD.right) + '" y2="' + zeroY + '" stroke="' + CLR.textDim + '" stroke-width="0.5" stroke-dasharray="4,3"/>';
        }

        validSeries.forEach(function (series) {
            if (_vixHidden[series.key]) return;
            svg += '<g id="vs-' + series.key + '">';
            if (series.kind === "candle") {
                var candleStyle = series.key === "spy" ? "solid" : "hollow";
                var seriesCandleWidth = candleStyle === "solid"
                    ? candleWidth
                    : Math.max(1.2, candleWidth * 0.58);
                for (var i = 0; i < series.points.length; i++) {
                    var point = series.points[i];
                    var candleX = dateX[point.date];
                    var highY = leftY(point.highPct);
                    var lowY = leftY(point.lowPct);
                    var openY = leftY(point.openPct);
                    var closeY = leftY(point.closePct);
                    if (![candleX, highY, lowY, openY, closeY].every(Number.isFinite)) continue;
                    var rising = point.closePct >= point.openPct;
                    var directionColor = rising ? CLR.positive : CLR.negative;
                    var bodyY = Math.min(openY, closeY);
                    var bodyHeight = Math.max(1.5, Math.abs(closeY - openY));
                    var wickDash = candleStyle === "hollow" ? ' stroke-dasharray="2,1.5"' : "";
                    var bodyFill = candleStyle === "solid" ? directionColor : "none";
                    var bodyOpacity = candleStyle === "solid" ? "0.78" : "1";
                    svg += '<line class="vix-candle-wick vix-candle-' + candleStyle + '" data-series="' + series.key + '" data-style="' + candleStyle + '" data-direction="' + (rising ? "up" : "down") + '" x1="' + candleX.toFixed(1) + '" y1="' + highY.toFixed(1) + '" x2="' + candleX.toFixed(1) + '" y2="' + lowY.toFixed(1) + '" stroke="' + directionColor + '" stroke-width="1"' + wickDash + '/>';
                    svg += '<rect class="vix-candle-body vix-candle-' + candleStyle + '" data-series="' + series.key + '" data-style="' + candleStyle + '" data-direction="' + (rising ? "up" : "down") + '" x="' + (candleX - seriesCandleWidth / 2).toFixed(1) + '" y="' + bodyY.toFixed(1) + '" width="' + seriesCandleWidth.toFixed(1) + '" height="' + bodyHeight.toFixed(1) + '" fill="' + bodyFill + '" fill-opacity="' + bodyOpacity + '" stroke="' + directionColor + '" stroke-width="1"/>';
                }
            } else {
                var pathD = "";
                for (var j = 0; j < series.points.length; j++) {
                    var x = dateX[series.points[j].date];
                    var y = rightY(series.points[j].value);
                    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
                    pathD += (pathD ? "L" : "M") + x.toFixed(1) + "," + y.toFixed(1) + " ";
                }
                if (pathD) {
                    svg += '<path d="' + pathD + '" fill="none" stroke="' + series.color + '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"' + (series.dash ? ' stroke-dasharray="' + series.dash + '"' : '') + '/>';
                }
                for (var k = 0; k < series.points.length; k++) {
                    var dx = dateX[series.points[k].date];
                    var dy = rightY(series.points[k].value);
                    if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
                    svg += '<circle cx="' + dx.toFixed(1) + '" cy="' + dy.toFixed(1) + '" r="1.5" fill="' + series.color + '" stroke="var(--apple-bg)" stroke-width="0.5"/>';
                }
            }
            svg += '</g>';
        });

        var leftLabel = stepWise ? __("vix.axisPeriodReturn") : __("vix.axisCumReturn");
        svg += '<text x="8" y="14" fill="' + CLR.text + '" font-size="10">' + leftLabel + '</text>';
        if (visibleRight.length) {
            svg += '<text x="' + (W - PAD.right + 2) + '" y="14" fill="' + getVixColors().vix + '" font-size="10">' + __("vix.axisVix") + '</text>';
        }

        var labelEvery = Math.max(1, Math.floor(allDates.length / 8));
        for (var k = 0; k < allDates.length; k++) {
            if (k % labelEvery !== 0 && k !== allDates.length - 1) continue;
            var cx = dateX[allDates[k]];
            svg += '<text x="' + cx + '" y="' + (H - PAD.bottom + 16) + '" fill="' + CLR.textDim + '" font-size="9" text-anchor="middle">' + formatDateLabel(allDates[k], _vixPeriod) + '</text>';
        }

        var legendY = H + 6;
        validSeries.forEach(function (series, idx) {
            var hidden = !!_vixHidden[series.key];
            var lx = 10 + idx * 155;
            svg += '<g data-vix-legend="' + series.key + '" style="cursor:pointer;">';
            svg += '<rect x="' + (lx - 4) + '" y="' + (legendY - 12) + '" width="145" height="20" rx="4" fill="rgba(0,0,0,0.001)"/>';
            if (series.kind === "candle") {
                var legendHollow = series.key === "qqq";
                var legendFillUp = legendHollow ? "none" : CLR.positive;
                var legendFillDown = legendHollow ? "none" : CLR.negative;
                var legendDash = legendHollow ? ' stroke-dasharray="2,1.5"' : "";
                svg += '<line x1="' + (lx + 3) + '" y1="' + (legendY - 8) + '" x2="' + (lx + 3) + '" y2="' + (legendY + 2) + '" stroke="' + CLR.positive + '" opacity="' + (hidden ? 0.25 : 1) + '"' + legendDash + '/>';
                svg += '<rect x="' + lx + '" y="' + (legendY - 5) + '" width="6" height="5" fill="' + legendFillUp + '" stroke="' + CLR.positive + '" opacity="' + (hidden ? 0.25 : 0.78) + '"/>';
                svg += '<line x1="' + (lx + 9) + '" y1="' + (legendY - 8) + '" x2="' + (lx + 9) + '" y2="' + (legendY + 2) + '" stroke="' + CLR.negative + '" opacity="' + (hidden ? 0.25 : 1) + '"' + legendDash + '/>';
                svg += '<rect x="' + (lx + 6) + '" y="' + (legendY - 3) + '" width="6" height="5" fill="' + legendFillDown + '" stroke="' + CLR.negative + '" opacity="' + (hidden ? 0.25 : 0.78) + '"/>';
            } else {
                svg += '<rect x="' + lx + '" y="' + (legendY - 5) + '" width="10" height="3" rx="1.5" fill="' + series.color + '" opacity="' + (hidden ? 0.25 : 1) + '"/>';
            }
            svg += '<text x="' + (lx + 16) + '" y="' + (legendY + 1) + '" fill="var(--apple-text-secondary)" font-size="11" opacity="' + (hidden ? 0.3 : 0.85) + '" text-decoration="' + (hidden ? "line-through" : "none") + '">' + series.name + (series.axis === "right" ? __("vix.tooltipRightAxis") : "") + '</text>';
            svg += '</g>';
        });

        var svgH = legendY + 22;
        svg += '<line id="vixCrosshair" x1="0" y1="' + PAD.top + '" x2="0" y2="' + (H - PAD.bottom) + '" stroke="' + CLR.crosshair + '" stroke-width="1" stroke-dasharray="4,2" style="display:none;pointer-events:none"/>';
        svg += '<rect id="vixTipRect" x="0" y="0" width="190" height="1" rx="6" fill="' + CLR.tooltipBg + '" style="display:none;pointer-events:none"/>';
        svg += '<text id="vixTipText" x="0" y="0" fill="' + CLR.tooltipText + '" font-size="11" style="display:none;pointer-events:none"></text>';

        for (var z = 0; z < allDates.length; z++) {
            var sx = dateX[allDates[z]] - slotW / 2;
            svg += '<rect x="' + sx.toFixed(1) + '" y="' + PAD.top + '" width="' + slotW.toFixed(1) + '" height="' + plotH + '" fill="transparent" data-vix-idx="' + z + '" class="vix-hover-zone"/>';
        }

        container.innerHTML = '<svg id="vixSvg" viewBox="0 0 ' + W + ' ' + svgH + '" style="width:100%;height:auto;display:block;font-family:-apple-system,SF Pro Text,Helvetica,Arial,sans-serif;">' + svg + '</svg>';
        attachVixInteractions(allDates, dateX, validSeries, W, H, PAD, slotW);
    }

    function attachVixInteractions(allDates, dateX, validSeries, W, H, PAD, slotW) {
        var svgEl = document.getElementById("vixSvg");
        if (!svgEl) return;

        validSeries.forEach(function (series) {
            var g = svgEl.querySelector('g[data-vix-legend="' + series.key + '"]');
            if (!g) return;
            g.addEventListener("click", function (e) {
                e.stopPropagation();
                _vixHidden[series.key] = !_vixHidden[series.key];
                renderVixChart();
            });
            g.addEventListener("mouseenter", function () {
                validSeries.forEach(function (s) {
                    if (s.key === series.key || _vixHidden[s.key]) return;
                    var el = svgEl.querySelector("#vs-" + s.key);
                    if (el) el.style.opacity = "0.12";
                });
            });
            g.addEventListener("mouseleave", function () {
                validSeries.forEach(function (s) {
                    if (_vixHidden[s.key]) return;
                    var el = svgEl.querySelector("#vs-" + s.key);
                    if (el) el.style.opacity = "1";
                });
            });
        });

        var crosshair = document.getElementById("vixCrosshair");
        var tipRect = document.getElementById("vixTipRect");
        var tipText = document.getElementById("vixTipText");

        svgEl.addEventListener("mousemove", function (e) {
            var rect = svgEl.getBoundingClientRect();
            var mx = (e.clientX - rect.left) / rect.width * W;
            var closestI = 0, closestDist = Infinity;
            for (var i = 0; i < allDates.length; i++) {
                var d = Math.abs(dateX[allDates[i]] - mx);
                if (d < closestDist) { closestDist = d; closestI = i; }
            }
            if (closestDist > slotW * 1.5) {
                crosshair.style.display = "none"; tipRect.style.display = "none"; tipText.style.display = "none";
                return;
            }

            var cx = dateX[allDates[closestI]];
            var dateStr = allDates[closestI];
            crosshair.setAttribute("x1", cx); crosshair.setAttribute("x2", cx);
            crosshair.style.display = "";

            var lines = [__("vix.tooltipDate") + dateStr];
            validSeries.forEach(function (series) {
                if (_vixHidden[series.key]) return;
                var pt = null;
                for (var j = 0; j < series.points.length; j++) {
                    if (series.points[j].date === dateStr) { pt = series.points[j]; break; }
                }
                if (!pt) return;
                if (series.axis === "right") {
                    lines.push(series.name + "：" + pt.value.toFixed(2));
                } else {
                    var pct = function (value) {
                        return (value >= 0 ? "+" : "") + value.toFixed(2) + "%";
                    };
                    lines.push(
                        series.name + " " + __("vix.tooltipOhlc") + "：" +
                        pct(pt.openPct) + " / " + pct(pt.highPct) + " / " +
                        pct(pt.lowPct) + " / " + pct(pt.closePct)
                    );
                    lines.push(series.name + " " + __("vix.tooltipClosePrice") + " $" + pt.close.toFixed(2));
                }
            });

            var tipW = 300, lineH = 14, tipH = lineH * lines.length + 14;
            var tipX = cx + 10, tipY = PAD.top + 4;
            if (tipX + tipW > W - PAD.right) tipX = cx - tipW - 10;
            tipRect.setAttribute("x", tipX); tipRect.setAttribute("y", tipY);
            tipRect.setAttribute("width", tipW); tipRect.setAttribute("height", tipH);
            tipRect.style.display = "";

            var tspans = "";
            lines.forEach(function (l, li) {
                tspans += '<tspan x="' + (tipX + 8) + '" y="' + (tipY + lineH + li * lineH + 2) + '">' + l + '</tspan>';
            });
            tipText.innerHTML = tspans;
            tipText.style.display = "";
        });

        svgEl.addEventListener("mouseleave", function () {
            if (crosshair) crosshair.style.display = "none";
            if (tipRect) tipRect.style.display = "none";
            if (tipText) tipText.style.display = "none";
        });
    }

    function initPeriodTabs() {
        var tabs = document.querySelectorAll("#vixPeriodTabs .transfer-tab");
        tabs.forEach(function (btn) {
            btn.addEventListener("click", function () {
                var period = btn.dataset.vixPeriod;
                if (period === _vixPeriod) return;
                _vixPeriod = period;
                tabs.forEach(function (b) { b.classList.remove("active"); });
                btn.classList.add("active");
                _vixHidden = {};
                fetchVixData();
            });
        });
    }

    function initReloadControls() {
        var btn = $("vixReloadBtn");
        var input = $("vixCountInput");
        if (btn) btn.addEventListener("click", function () { fetchVixData(); });
        if (input) {
            input.addEventListener("keydown", function (e) {
                if (e.key === "Enter") fetchVixData();
            });
        }
    }

    function initDemoControls() {
        var tabs = document.querySelectorAll("#vixDemoTabs .transfer-tab");
        tabs.forEach(function (btn) {
            btn.addEventListener("click", function () {
                var val = parseFloat(btn.dataset.vixDemo);
                if (!Number.isFinite(val)) return;
                tabs.forEach(function (b) { b.classList.remove("active"); });
                btn.classList.add("active");
                window.VixBadge.update(val);
                updateVixAdvice(val, _vixData && _vixData.stats ? _vixData.stats : {});
            });
        });
    }

    function formatFearPercent(value) {
        if (value == null || !Number.isFinite(Number(value))) return __("vix.thresholdUnavailable");
        var number = Number(value);
        return (number > 0 ? "+" : "") + number.toFixed(2) + "%";
    }

    function renderFearSummaryMetric(elementId, horizon) {
        var element = $(elementId);
        if (!element) return;
        if (!horizon || horizon.average_return_pct == null) {
            element.textContent = __("vix.thresholdUnavailable");
            element.style.color = "var(--apple-text-primary)";
            return;
        }
        element.textContent = formatFearPercent(horizon.average_return_pct) + " / " +
            Number(horizon.positive_rate_pct).toFixed(1) + "%";
        element.style.color = horizon.average_return_pct >= 0
            ? "var(--data-positive)" : "var(--data-negative)";
    }

    function fearForwardCell(item) {
        if (!item) {
            return '<span style="color:var(--apple-text-tertiary);">' +
                __("vix.thresholdUnavailable") + '</span>';
        }
        var returnValue = Number(item.return_pct);
        var returnClass = returnValue >= 0 ? "positive" : "negative";
        return '<span class="vix-forward-price" title="' + item.date + '">$' +
            Number(item.price).toFixed(2) + '</span>' +
            '<span class="vix-forward-return ' + returnClass + '">' +
            formatFearPercent(returnValue) + '</span>';
    }

    function renderFearStatsPage() {
        if (!_fearStatsData) return;
        var events = _fearStatsData.events || [];
        var totalPages = Math.max(1, Math.ceil(events.length / _fearStatsPageSize));
        _fearStatsPage = Math.max(1, Math.min(_fearStatsPage, totalPages));
        var start = (_fearStatsPage - 1) * _fearStatsPageSize;
        var rows = events.slice(start, start + _fearStatsPageSize);
        var body = $("fearStatsBody");
        if (body) {
            if (!rows.length) {
                body.innerHTML = '<tr><td colspan="8" class="vix-threshold-empty">' +
                    __("vix.thresholdNoEvents") + '</td></tr>';
            } else {
                body.innerHTML = rows.map(function (event) {
                    var forward = event.forward || {};
                    return '<tr>' +
                        '<td>' + event.date + '</td>' +
                        '<td>' + Number(event.fear_value).toFixed(2) + '</td>' +
                        '<td>$' + Number(event.asset_price).toFixed(2) + '</td>' +
                        '<td>' + fearForwardCell(forward.day_1) + '</td>' +
                        '<td>' + fearForwardCell(forward.week_1) + '</td>' +
                        '<td>' + fearForwardCell(forward.month_1) + '</td>' +
                        '<td>' + fearForwardCell(forward.half_year) + '</td>' +
                        '<td>' + fearForwardCell(forward.year_1) + '</td>' +
                        '</tr>';
                }).join("");
            }
        }
        var pageInfo = $("fearStatsPageInfo");
        if (pageInfo) pageInfo.textContent = __("vix.thresholdPageInfo", {
            page: _fearStatsPage,
            pages: totalPages,
            total: events.length,
        });
        var prev = $("fearStatsPrevBtn");
        var next = $("fearStatsNextBtn");
        if (prev) prev.disabled = _fearStatsPage <= 1;
        if (next) next.disabled = _fearStatsPage >= totalPages;
    }

    function renderFearStats(data) {
        _fearStatsData = data;
        _fearStatsPage = 1;
        var summary = data.summary || {};
        var horizons = summary.horizons || {};
        var summaryEl = $("fearStatsSummary");
        var resultsEl = $("fearStatsResults");
        var emptyEl = $("fearStatsEmpty");
        if (summaryEl) summaryEl.style.display = "grid";
        if (resultsEl) resultsEl.style.display = "block";
        if (emptyEl) emptyEl.style.display = "none";
        if ($("fearStatsEventCount")) $("fearStatsEventCount").textContent = String(summary.event_count || 0);
        if ($("fearStatsPair")) $("fearStatsPair").textContent = data.index + " → " + data.asset;
        renderFearSummaryMetric("fearStatsDaySummary", horizons.day_1);
        renderFearSummaryMetric("fearStatsMonthSummary", horizons.month_1);
        renderFearSummaryMetric("fearStatsYearSummary", horizons.year_1);
        if ($("fearStatsMeta")) {
            $("fearStatsMeta").textContent = __("vix.thresholdMeta", {
                index: data.index,
                threshold: Number(data.threshold).toFixed(2),
                asset: data.asset,
                source: (data.meta && data.meta.asset_source) || "--",
            });
        }
        renderFearStatsPage();
    }

    function fetchFearThresholdStats() {
        if (_fearStatsLoading) return;
        var indexInput = $("fearStatsIndex");
        var thresholdInput = $("fearStatsThreshold");
        var startInput = $("fearStatsStartDate");
        var endInput = $("fearStatsEndDate");
        var threshold = thresholdInput ? Number(thresholdInput.value) : NaN;
        var startDate = startInput ? startInput.value : "";
        var endDate = endInput ? endInput.value : "";
        var errorEl = $("fearStatsError");
        if (!Number.isFinite(threshold) || threshold <= 0) {
            if (errorEl) {
                errorEl.textContent = __("vix.thresholdInvalidValue");
                errorEl.style.display = "block";
            }
            return;
        }
        if (!startDate || !endDate || endDate < startDate) {
            if (errorEl) {
                errorEl.textContent = __("vix.thresholdInvalidRange");
                errorEl.style.display = "block";
            }
            return;
        }

        _fearStatsLoading = true;
        var loadingEl = $("fearStatsLoading");
        var runBtn = $("fearStatsRunBtn");
        if (loadingEl) loadingEl.style.display = "flex";
        if (errorEl) errorEl.style.display = "none";
        if (runBtn) runBtn.disabled = true;
        fetch(FEAR_THRESHOLD_STATS_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                index: indexInput ? indexInput.value : "VIX",
                threshold: threshold,
                start_date: startDate,
                end_date: endDate,
            }),
        })
            .then(function (response) {
                if (!response.ok) {
                    return response.json().then(function (payload) {
                        throw new Error(payload.error || "HTTP " + response.status);
                    });
                }
                return response.json();
            })
            .then(renderFearStats)
            .catch(function (error) {
                if (errorEl) {
                    errorEl.textContent = __("vix.thresholdLoadFailed") + error.message;
                    errorEl.style.display = "block";
                }
            })
            .finally(function () {
                _fearStatsLoading = false;
                if (loadingEl) loadingEl.style.display = "none";
                if (runBtn) runBtn.disabled = false;
            });
    }

    function selectVixView(view, updateUrl) {
        var target = view === "threshold" || view === "overview" ? view : "chart";
        var zhOverview = $("kb-vix-vxn-study");
        var enOverview = $("kb-vix-vxn-study-en");
        var useEnglish = typeof __lang === "function" && __lang() === "en";
        var activeOverview = useEnglish ? enOverview : zhOverview;
        var lang = typeof __lang === "function" ? __lang() : "zh-CN";
        var overviewPath = typeof __langPath === "function"
            ? __langPath("/knowledge/vix-vxn-investing-signal", lang)
            : "/knowledge/vix-vxn-investing-signal";
        if (target === "overview" && !activeOverview) {
            if (updateUrl || (!zhOverview && !enOverview && window.location.pathname !== overviewPath)) {
                window.location.assign(overviewPath);
                return;
            }
            activeOverview = zhOverview || enOverview;
        }
        var chartView = $("vixChartView");
        var thresholdView = $("vixThresholdView");
        var overviewView = $("vixOverviewView");
        if (chartView) chartView.style.display = target === "chart" ? "block" : "none";
        if (thresholdView) thresholdView.style.display = target === "threshold" ? "block" : "none";
        if (overviewView) overviewView.style.display = target === "overview" ? "block" : "none";
        if (zhOverview) zhOverview.style.display = target === "overview" && zhOverview === activeOverview ? "block" : "none";
        if (enOverview) enOverview.style.display = target === "overview" && enOverview === activeOverview ? "block" : "none";
        document.querySelectorAll("#vixViewTabs .transfer-tab").forEach(function (button) {
            var active = button.dataset.vixView === target;
            button.classList.toggle("active", active);
            button.setAttribute("aria-selected", active ? "true" : "false");
        });
        if (updateUrl && window.history && window.URL) {
            var url = new URL(window.location.href);
            if (target === "overview") {
                url.pathname = typeof __langPath === "function"
                    ? __langPath("/knowledge/vix-vxn-investing-signal", lang)
                    : "/knowledge/vix-vxn-investing-signal";
                url.search = "";
            } else {
                url.pathname = typeof __langPath === "function" ? __langPath("/vix", lang) : "/vix";
                if (target === "threshold") {
                    url.searchParams.set("view", "threshold");
                } else {
                    url.searchParams.delete("view");
                    url.searchParams.delete("index");
                    url.searchParams.delete("threshold");
                    url.searchParams.delete("autorun");
                }
            }
            window.history.replaceState({}, "", url.pathname + url.search + url.hash);
            if (typeof window.__GAH_UPDATE_SEO__ === "function") window.__GAH_UPDATE_SEO__("vix");
        }
        if (target === "chart" && !_vixData) onTabActivated();
    }

    var _lastThresholdAutorunKey = null;

    function openFearThresholdWithParams(opts) {
        var options = opts || {};
        var targetIndex = String(options.index || "VIX").toUpperCase() === "VXN" ? "VXN" : "VIX";
        var indexInput = $("fearStatsIndex");
        var thresholdInput = $("fearStatsThreshold");
        var startInput = $("fearStatsStartDate");
        var endInput = $("fearStatsEndDate");
        var today = new Date().toISOString().slice(0, 10);

        if (indexInput) {
            var prevIndex = indexInput.value;
            indexInput.value = targetIndex;
            if (startInput && (!startInput.value || prevIndex !== targetIndex)) {
                startInput.value = targetIndex === "VXN" ? "2001-01-01" : "2000-01-01";
            }
        }
        if (startInput && options.start && typeof gahShare !== "undefined" && gahShare.isIsoDate(options.start)) {
            startInput.value = options.start;
        }
        if (endInput && options.end && typeof gahShare !== "undefined" && gahShare.isIsoDate(options.end)) {
            endInput.value = options.end;
        } else if (endInput && !endInput.value) {
            endInput.value = today;
        }
        var rawThreshold = options.threshold;
        var parsedThreshold = rawThreshold != null && rawThreshold !== "" ? Number(rawThreshold) : NaN;
        if (thresholdInput && Number.isFinite(parsedThreshold) && parsedThreshold > 0 && parsedThreshold <= 500) {
            thresholdInput.value = parsedThreshold.toFixed(2);
        }

        selectVixView("threshold", Boolean(options.updateUrl));

        if (options.updateUrl && window.history && window.URL) {
            var url = new URL(window.location.href);
            url.searchParams.set("view", "threshold");
            url.searchParams.set("index", targetIndex);
            if (Number.isFinite(parsedThreshold) && parsedThreshold > 0 && parsedThreshold <= 500) {
                url.searchParams.set("threshold", parsedThreshold.toFixed(2));
            }
            url.searchParams.delete("autorun");
            window.history.replaceState({}, "", url.pathname + url.search + url.hash);
        }

        if (options.autorun) {
            fetchFearThresholdStats();
        }
    }

    function initFearThresholdControls() {
        var overviewView = $("vixOverviewView");
        [$("kb-vix-vxn-study"), $("kb-vix-vxn-study-en")].forEach(function (panel) {
            if (overviewView && panel) overviewView.appendChild(panel);
        });
        var endInput = $("fearStatsEndDate");
        var today = new Date().toISOString().slice(0, 10);
        if (endInput) {
            endInput.max = today;
            if (!endInput.value) endInput.value = today;
        }
        var startInput = $("fearStatsStartDate");
        if (startInput) startInput.max = today;

        document.querySelectorAll("#vixViewTabs .transfer-tab").forEach(function (button) {
            button.addEventListener("click", function () {
                selectVixView(button.dataset.vixView, true);
            });
        });
        var runBtn = $("fearStatsRunBtn");
        if (runBtn) runBtn.addEventListener("click", fetchFearThresholdStats);
        var thresholdInput = $("fearStatsThreshold");
        if (thresholdInput) thresholdInput.addEventListener("keydown", function (event) {
            if (event.key === "Enter") fetchFearThresholdStats();
        });
        var indexInput = $("fearStatsIndex");
        if (indexInput) indexInput.addEventListener("change", function () {
            if (thresholdInput) thresholdInput.value = indexInput.value === "VXN" ? "40" : "30";
            if (startInput) startInput.value = indexInput.value === "VXN" ? "2001-01-01" : "2000-01-01";
        });
        var pageSize = $("fearStatsPageSize");
        if (pageSize) pageSize.addEventListener("change", function () {
            _fearStatsPageSize = parseInt(pageSize.value, 10) || 50;
            _fearStatsPage = 1;
            renderFearStatsPage();
        });
        if ($("fearStatsPrevBtn")) $("fearStatsPrevBtn").addEventListener("click", function () {
            _fearStatsPage -= 1;
            renderFearStatsPage();
        });
        if ($("fearStatsNextBtn")) $("fearStatsNextBtn").addEventListener("click", function () {
            _fearStatsPage += 1;
            renderFearStatsPage();
        });

        window.VixThresholdJump = openFearThresholdWithParams;
        syncVixViewFromLocation();
    }

    function syncVixViewFromLocation() {
        var cleanPath = window.location.pathname.replace(/^\/(en|zh)(?=\/|$)/, "") || "/";
        var params = new URLSearchParams(window.location.search);
        var initialView = params.get("view");
        if (cleanPath !== "/knowledge/vix-vxn-investing-signal" && initialView === "threshold") {
            var paramIndex = params.get("index");
            var paramThreshold = params.get("threshold");
            var wantAutorun = params.get("autorun") === "1";
            var runKey = window.location.search;
            var shouldAutorun = wantAutorun && _lastThresholdAutorunKey !== runKey;
            if (shouldAutorun) _lastThresholdAutorunKey = runKey;
            openFearThresholdWithParams({
                index: paramIndex || "VIX",
                threshold: paramThreshold,
                start: params.get("start"),
                end: params.get("end"),
                autorun: shouldAutorun,
                updateUrl: false,
            });
            return;
        }
        var sharePeriod = params.get("period");
        if (sharePeriod && ["1hour", "daily", "weekly", "monthly"].indexOf(sharePeriod) !== -1) {
            _vixPeriod = sharePeriod;
            document.querySelectorAll("#vixPeriodTabs .transfer-tab").forEach(function (btn) {
                btn.classList.toggle("active", btn.dataset.vixPeriod === sharePeriod);
            });
        }
        var shareCount = parseInt(params.get("count") || "", 10);
        if (Number.isFinite(shareCount) && shareCount > 0 && $("vixCountInput")) {
            $("vixCountInput").value = String(shareCount);
        }
        selectVixView(
            cleanPath === "/knowledge/vix-vxn-investing-signal"
                ? "overview"
                : "chart",
            false
        );
    }

    function onTabActivated() {
        if (!_vixData) { _vixHidden = {}; fetchVixData(); }
    }

    function init() {
        initPeriodTabs();
        initReloadControls();
        initDemoControls();
        initFearThresholdControls();
        if (typeof gahShare !== "undefined") {
            gahShare.register("vix", function () {
                var activeViewBtn = document.querySelector("#vixViewTabs .transfer-tab.active");
                var view = activeViewBtn ? activeViewBtn.dataset.vixView : "chart";
                if (view === "overview") return null;
                if (view === "threshold") {
                    return {
                        view: "threshold",
                        index: $("fearStatsIndex") ? $("fearStatsIndex").value : "VIX",
                        threshold: $("fearStatsThreshold") ? $("fearStatsThreshold").value : "",
                        start: $("fearStatsStartDate") ? $("fearStatsStartDate").value : "",
                        end: $("fearStatsEndDate") ? $("fearStatsEndDate").value : "",
                        autorun: "1",
                    };
                }
                return {
                    view: "chart",
                    period: _vixPeriod,
                    count: String(readCount()),
                };
            });
        }
        var vixTab = document.querySelector('.tab-btn[data-tab="vix"]');
        if (vixTab) vixTab.addEventListener("click", function () {
            onTabActivated();
            setTimeout(syncVixViewFromLocation, 0);
        });
        window.addEventListener("popstate", syncVixViewFromLocation);
        if (document.getElementById("tab-vix") && document.getElementById("tab-vix").classList.contains("active")) onTabActivated();
        window._vixRefreshChart = function () { if (_vixData) renderVixChart(); };
        var origRefresh = window._refreshCharts;
        window._refreshCharts = function () {
            if (typeof origRefresh === "function") origRefresh();
            if (typeof window._vixRefreshChart === "function") window._vixRefreshChart();
        };
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
