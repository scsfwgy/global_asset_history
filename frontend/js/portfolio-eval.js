/* Multi-Asset Portfolio Historical Return Evaluation */
(function () {
    'use strict';

    const STORAGE_KEY = 'gah_portfolio_eval_v1';
    const HISTORY_KEY = 'gah_portfolio_eval_history_v1';
    const MAX_SAVED_PORTFOLIOS = 20;

    const ASSET_TYPES = [
        { value: 'stock', label: '美股' },
        { value: 'hk_stock', label: '港股' },
        { value: 'cn_stock', label: 'A股' },
        { value: 'crypto', label: '数字货币' },
        { value: 'global_stock', label: '全球股票' }
    ];

    const TYPE_LABELS = {
        stock: '美股',
        hk_stock: '港股',
        cn_stock: 'A股',
        crypto: '数字货币',
        global_stock: '全球股票'
    };

    const SAMPLE_TRADES = [
        { symbol: 'AAPL', name: '苹果', asset_type: 'stock', side: 'buy', date: '2024-01-15', end_date: '', mode: 'quantity', value: '10', price: '' },
        { symbol: '0700.HK', name: '腾讯控股', asset_type: 'hk_stock', side: 'buy', date: '2024-03-01', end_date: '', mode: 'quantity', value: '100', price: '' },
        { symbol: 'BTC', name: 'Bitcoin', asset_type: 'crypto', side: 'buy', date: '2024-06-01', end_date: '', mode: 'quantity', value: '0.1', price: '' },
        { symbol: 'AAPL', name: '苹果', asset_type: 'stock', side: 'sell', date: '2024-10-15', end_date: '', mode: 'quantity', value: '4', price: '' }
    ];

    let _lastResult = null;
    let _chartMode = 'value'; // 'value' | 'pnl' | 'return'
    let _activeSavedId = null;

    function escHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function fmtNum(val, decimals) {
        const num = Number(val || 0);
        const d = decimals == null ? 2 : decimals;
        return num.toLocaleString(undefined, {
            minimumFractionDigits: d,
            maximumFractionDigits: d
        });
    }

    function pnlClass(val) {
        if (val > 0) return 'bt-val-positive';
        if (val < 0) return 'bt-val-negative';
        return '';
    }

    function showError(msg) {
        const el = document.getElementById('peError');
        if (!el) return;
        if (!msg) {
            el.textContent = '';
            el.style.display = 'none';
        } else {
            el.textContent = msg;
            el.style.display = 'block';
        }
    }

    function readRawRows() {
        const rows = document.querySelectorAll('#peTradesBody tr');
        const out = [];
        rows.forEach((tr) => {
            const side = tr.querySelector('.pe-side')?.value || 'buy';
            out.push({
                symbol: (tr.querySelector('.pe-symbol')?.value || '').trim(),
                name: (tr.dataset.assetName || '').trim(),
                asset_type: tr.querySelector('.pe-type')?.value || 'stock',
                side: side,
                date: tr.querySelector('.pe-date')?.value || '',
                end_date: side === 'buy' ? (tr.querySelector('.pe-end-date')?.value || '') : '',
                mode: tr.querySelector('.pe-val-mode')?.value || 'quantity',
                value: tr.querySelector('.pe-val')?.value || '',
                price: tr.querySelector('.pe-price')?.value || ''
            });
        });
        return out;
    }

    function saveLocalState() {
        try {
            const state = {
                name: (document.getElementById('pePortfolioName')?.value || '').trim(),
                base_currency: document.getElementById('peBaseCurrency')?.value || 'CNY',
                rows: readRawRows()
            };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (_) {
            // ignore storage quota errors
        }
    }

    function loadLocalState() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.rows) && parsed.rows.length > 0) {
                return parsed;
            }
        } catch (_) {
            // ignore corrupted storage
        }
        return null;
    }

    function loadSavedPortfolios() {
        try {
            const raw = localStorage.getItem(HISTORY_KEY);
            if (!raw) return [];
            const list = JSON.parse(raw);
            return Array.isArray(list) ? list : [];
        } catch (_) {
            return [];
        }
    }

    function persistSavedPortfolios(list) {
        try {
            localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, MAX_SAVED_PORTFOLIOS)));
        } catch (_) {
            // ignore storage errors
        }
    }

    function buildDefaultPortfolioName(rows) {
        const syms = [];
        const seen = new Set();
        rows.forEach((r) => {
            const sym = (r.symbol || '').trim().toUpperCase();
            if (sym && !seen.has(sym)) {
                seen.add(sym);
                syms.push(sym);
            }
        });
        if (!syms.length) return '未命名组合';
        return syms.length <= 3 ? syms.join(' + ') : `${syms.slice(0, 3).join(' + ')} 等${syms.length}只`;
    }

    function portfolioSignature(name, baseCurrency, rows) {
        const cleanRows = rows
            .filter((r) => (r.symbol || '').trim())
            .map((r) => [
                r.symbol.trim().toUpperCase(),
                r.asset_type,
                r.side,
                r.date,
                r.end_date || '',
                r.mode,
                String(r.value || ''),
                String(r.price || '')
            ]);
        return JSON.stringify({ name: (name || '').trim(), baseCurrency, rows: cleanRows });
    }

    function upsertSavedPortfolio(summary, forceNewName) {
        const rows = readRawRows().filter((r) => r.symbol);
        if (!rows.length) return;
        const baseCurrency = document.getElementById('peBaseCurrency')?.value || 'CNY';
        const customName = (document.getElementById('pePortfolioName')?.value || '').trim();
        const displayName = forceNewName || customName || buildDefaultPortfolioName(rows);
        const sig = portfolioSignature(displayName, baseCurrency, rows);

        const list = loadSavedPortfolios();
        const existingIdx = list.findIndex((item) => item.sig === sig);
        const entry = {
            id: existingIdx >= 0 ? list[existingIdx].id : `pe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            sig: sig,
            name: displayName,
            base_currency: baseCurrency,
            rows: rows,
            trade_count: rows.length,
            total_return_pct: summary ? summary.total_return_pct : (existingIdx >= 0 ? list[existingIdx].total_return_pct : null),
            saved_at: new Date().toISOString()
        };

        if (existingIdx >= 0) {
            list.splice(existingIdx, 1);
        }
        list.unshift(entry);
        _activeSavedId = entry.id;
        persistSavedPortfolios(list);
        renderSavedPortfolios();
    }

    function formatShortTime(iso) {
        if (!iso) return '';
        try {
            const d = new Date(iso);
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            const hh = String(d.getHours()).padStart(2, '0');
            const mi = String(d.getMinutes()).padStart(2, '0');
            return `${mm}-${dd} ${hh}:${mi}`;
        } catch (_) {
            return '';
        }
    }

    function renderSavedPortfolios() {
        const wrap = document.getElementById('peSavedWrap');
        const listEl = document.getElementById('peSavedList');
        const countEl = document.getElementById('peSavedCount');
        if (!wrap || !listEl) return;

        const list = loadSavedPortfolios();
        if (!list.length) {
            wrap.style.display = 'none';
            listEl.innerHTML = '';
            return;
        }

        wrap.style.display = 'block';
        if (countEl) countEl.textContent = `(${list.length})`;

        listEl.innerHTML = '';
        list.forEach((item) => {
            const chip = document.createElement('div');
            chip.className = `pe-saved-chip${item.id === _activeSavedId ? ' is-active' : ''}`;
            chip.setAttribute('role', 'button');
            chip.setAttribute('tabindex', '0');

            const retHtml = item.total_return_pct != null
                ? `<span class="pe-saved-ret ${pnlClass(item.total_return_pct)}">${item.total_return_pct > 0 ? '+' : ''}${fmtNum(item.total_return_pct)}%</span>`
                : '';

            chip.innerHTML = `
                <span class="pe-saved-name" title="${escHtml(item.name)}">${escHtml(item.name)}</span>
                ${retHtml}
                <span class="pe-saved-meta">${escHtml(item.base_currency)} · ${item.trade_count || item.rows.length}笔 · ${escHtml(formatShortTime(item.saved_at))}</span>
                <button type="button" class="pe-saved-del" title="删除该组合" aria-label="删除该组合">✕</button>
            `;

            const activate = () => {
                _activeSavedId = item.id;
                const curSel = document.getElementById('peBaseCurrency');
                const nameInput = document.getElementById('pePortfolioName');
                if (curSel && item.base_currency) curSel.value = item.base_currency;
                if (nameInput) nameInput.value = item.name || '';
                populateRows(item.rows);
                saveLocalState();
                renderSavedPortfolios();
                runEvaluation();
            };

            chip.addEventListener('click', (e) => {
                if (e.target.closest('.pe-saved-del')) return;
                activate();
            });
            chip.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    activate();
                }
            });

            chip.querySelector('.pe-saved-del')?.addEventListener('click', (e) => {
                e.stopPropagation();
                const updated = loadSavedPortfolios().filter((x) => x.id !== item.id);
                if (_activeSavedId === item.id) _activeSavedId = null;
                persistSavedPortfolios(updated);
                renderSavedPortfolios();
            });

            listEl.appendChild(chip);
        });
    }

    async function searchAssetsMultiMarket(query, preferredType) {
        const typesToTry = [preferredType].concat(
            ['stock', 'hk_stock', 'cn_stock', 'crypto', 'global_stock'].filter((t) => t !== preferredType)
        );
        const collected = [];
        const seen = new Set();

        for (const t of typesToTry.slice(0, 4)) {
            try {
                const resp = await fetch(`/api/price-change/symbol-search?q=${encodeURIComponent(query)}&type=${encodeURIComponent(t)}`);
                if (!resp.ok) continue;
                const data = await resp.json();
                for (const item of data.results || []) {
                    const sym = item.symbol || '';
                    const atype = item.asset_type || item.type || t;
                    const key = `${sym}|${atype}`;
                    if (!sym || seen.has(key)) continue;
                    seen.add(key);
                    collected.push({
                        symbol: sym,
                        name: item.name || item.cn_name || item.en_name || sym,
                        asset_type: atype
                    });
                    if (collected.length >= 8) return collected;
                }
            } catch (_) {
                // ignore individual market search errors
            }
        }
        return collected;
    }

    function attachAutocomplete(tr) {
        const input = tr.querySelector('.pe-symbol');
        const typeSel = tr.querySelector('.pe-type');
        const nameEl = tr.querySelector('.pe-symbol-name');
        const wrap = tr.querySelector('.pe-symbol-wrap');
        if (!input || !wrap) return;

        let timer = null;
        let popover = null;

        function closePopover() {
            if (popover) {
                popover.remove();
                popover = null;
            }
        }

        input.addEventListener('input', () => {
            tr.dataset.assetName = '';
            if (nameEl) nameEl.textContent = '';
            saveLocalState();

            clearTimeout(timer);
            const q = input.value.trim();
            if (!q) {
                closePopover();
                return;
            }
            timer = setTimeout(async () => {
                const items = await searchAssetsMultiMarket(q, typeSel?.value || 'stock');
                if (document.activeElement !== input) return;
                closePopover();
                if (!items.length) return;

                popover = document.createElement('div');
                popover.className = 'pe-ac-list';
                items.forEach((item) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'pe-ac-item';
                    btn.innerHTML = `
                        <span class="pe-ac-sym">${escHtml(item.symbol)}</span>
                        <span class="pe-ac-name">${escHtml(item.name)}</span>
                        <span class="pe-ac-tag">${escHtml(TYPE_LABELS[item.asset_type] || item.asset_type)}</span>
                    `;
                    btn.addEventListener('mousedown', (e) => {
                        e.preventDefault();
                        input.value = item.symbol;
                        tr.dataset.assetName = item.name || item.symbol;
                        if (nameEl) nameEl.textContent = item.name && item.name !== item.symbol ? item.name : '';
                        if (typeSel && TYPE_LABELS[item.asset_type]) {
                            typeSel.value = item.asset_type;
                        }
                        closePopover();
                        saveLocalState();
                    });
                    popover.appendChild(btn);
                });
                wrap.appendChild(popover);
            }, 220);
        });

        input.addEventListener('blur', () => {
            setTimeout(closePopover, 160);
        });
    }

    function createRow(trade) {
        const tr = document.createElement('tr');
        const t = trade || { symbol: '', name: '', asset_type: 'stock', side: 'buy', date: '2024-01-02', end_date: '', mode: 'quantity', value: '', price: '' };
        const mode = t.mode || (!t.quantity && t.amount ? 'amount' : 'quantity');
        const val = t.value != null ? t.value : (mode === 'amount' ? (t.amount || '') : (t.quantity || ''));
        const side = t.side === 'sell' ? 'sell' : 'buy';
        const assetName = t.name && t.name !== t.symbol ? t.name : '';
        tr.dataset.assetName = t.name || '';

        const typeOptions = ASSET_TYPES.map(
            (opt) => `<option value="${opt.value}" ${opt.value === t.asset_type ? 'selected' : ''}>${opt.label}</option>`
        ).join('');

        tr.innerHTML = `
            <td data-label="标的">
                <div class="pe-symbol-wrap">
                    <input type="text" class="pc-bt-input pe-symbol" placeholder="搜名称或代码，如 腾讯 / AAPL" value="${escHtml(t.symbol || '')}" autocomplete="off">
                    <span class="pe-symbol-name">${escHtml(assetName)}</span>
                </div>
            </td>
            <td data-label="市场">
                <select class="pc-bt-input pe-type">${typeOptions}</select>
            </td>
            <td data-label="方向">
                <select class="pc-bt-input pe-side pe-side-select ${side === 'buy' ? 'is-buy' : 'is-sell'}">
                    <option value="buy" ${side === 'buy' ? 'selected' : ''}>买入</option>
                    <option value="sell" ${side === 'sell' ? 'selected' : ''}>卖出</option>
                </select>
            </td>
            <td data-label="买入/卖出日期">
                <input type="date" class="pc-bt-input pe-date" value="${escHtml(t.date || '2024-01-02')}">
            </td>
            <td data-label="结束日期 (可选)">
                <input type="date" class="pc-bt-input pe-end-date" value="${side === 'buy' ? escHtml(t.end_date || '') : ''}" ${side === 'sell' ? 'disabled' : ''} title="留空一直持有至最新；填写则按该日收盘价结清">
            </td>
            <td data-label="数量 / 金额">
                <div class="pe-val-group">
                    <select class="pc-bt-input pe-val-mode">
                        <option value="quantity" ${mode === 'quantity' ? 'selected' : ''}>按数量</option>
                        <option value="amount" ${mode === 'amount' ? 'selected' : ''}>按金额</option>
                    </select>
                    <input type="number" step="any" min="0" class="pc-bt-input pe-val" placeholder="${mode === 'amount' ? '输入金额' : '输入数量'}" value="${escHtml(val)}">
                </div>
            </td>
            <td data-label="成交价 (可选)">
                <input type="number" step="any" min="0" class="pc-bt-input pe-price" placeholder="收盘价" value="${escHtml(t.price || '')}">
            </td>
            <td class="pe-cell-actions">
                <div class="pe-row-actions">
                    <button type="button" class="pe-icon-btn pe-dup-btn" title="再记一笔同标的">＋</button>
                    <button type="button" class="pe-icon-btn pe-remove-btn" title="删除此笔">✕</button>
                </div>
            </td>
        `;

        const sideSel = tr.querySelector('.pe-side');
        const endInput = tr.querySelector('.pe-end-date');
        sideSel?.addEventListener('change', () => {
            const isBuy = sideSel.value === 'buy';
            sideSel.classList.toggle('is-buy', isBuy);
            sideSel.classList.toggle('is-sell', !isBuy);
            if (endInput) {
                endInput.disabled = !isBuy;
                if (!isBuy) endInput.value = '';
            }
            saveLocalState();
        });

        const modeSel = tr.querySelector('.pe-val-mode');
        const valInput = tr.querySelector('.pe-val');
        modeSel?.addEventListener('change', () => {
            if (valInput) {
                valInput.placeholder = modeSel.value === 'amount' ? '输入金额' : '输入数量';
            }
            saveLocalState();
        });

        tr.querySelectorAll('input, select').forEach((el) => {
            if (!el.classList.contains('pe-symbol')) {
                el.addEventListener('change', saveLocalState);
            }
        });

        tr.querySelector('.pe-dup-btn')?.addEventListener('click', () => {
            const clone = createRow({
                symbol: tr.querySelector('.pe-symbol')?.value || '',
                name: tr.dataset.assetName || '',
                asset_type: tr.querySelector('.pe-type')?.value || 'stock',
                side: 'buy',
                date: tr.querySelector('.pe-date')?.value || '2024-01-02',
                end_date: '',
                mode: tr.querySelector('.pe-val-mode')?.value || 'quantity',
                value: '',
                price: ''
            });
            tr.after(clone);
            clone.querySelector('.pe-date')?.focus();
            saveLocalState();
        });

        tr.querySelector('.pe-remove-btn')?.addEventListener('click', () => {
            const tbody = document.getElementById('peTradesBody');
            if (tbody && tbody.children.length > 1) {
                tr.remove();
                saveLocalState();
            }
        });

        attachAutocomplete(tr);
        return tr;
    }

    function collectTrades() {
        const rows = readRawRows();
        const trades = [];
        rows.forEach((r) => {
            if (!r.symbol) return;
            const item = {
                symbol: r.symbol,
                name: r.name || r.symbol,
                asset_type: r.asset_type,
                side: r.side,
                date: r.date
            };
            if (r.side === 'buy' && r.end_date) {
                item.end_date = r.end_date;
            }
            if (r.value !== '') {
                item[r.mode === 'amount' ? 'amount' : 'quantity'] = Number(r.value);
            }
            if (r.price !== '') {
                item.price = Number(r.price);
            }
            trades.push(item);
        });
        return trades;
    }

    function renderSummary(summary) {
        const container = document.getElementById('peSummaryCards');
        if (!container) return;
        const cur = summary.base_currency;
        const pnlSign = summary.total_pnl > 0 ? '+' : '';
        const retSign = summary.total_return_pct > 0 ? '+' : '';
        const twrSign = summary.twr_return_pct > 0 ? '+' : '';
        const xirrText = summary.xirr_pct == null
            ? '--'
            : `${summary.xirr_pct > 0 ? '+' : ''}${fmtNum(summary.xirr_pct)}%`;
        const xirrCls = summary.xirr_pct == null ? '' : pnlClass(summary.xirr_pct);

        const cards = [
            {
                label: '当前总市值',
                value: `${fmtNum(summary.current_value)} ${cur}`,
                note: `区间 ${summary.start_date} ~ ${summary.end_date}`
            },
            {
                label: '累计净投入',
                value: `${fmtNum(summary.net_invested)} ${cur}`,
                note: `买入 ${fmtNum(summary.total_bought, 0)} · 卖出 ${fmtNum(summary.total_sold, 0)}`
            },
            {
                label: '总收益',
                value: `${pnlSign}${fmtNum(summary.total_pnl)} ${cur}`,
                cls: pnlClass(summary.total_pnl),
                note: `已实现 ${summary.realized_pnl >= 0 ? '+' : ''}${fmtNum(summary.realized_pnl, 0)} · 浮盈 ${summary.unrealized_pnl >= 0 ? '+' : ''}${fmtNum(summary.unrealized_pnl, 0)}`
            },
            {
                label: '总收益率',
                value: `${retSign}${fmtNum(summary.total_return_pct)}%`,
                cls: pnlClass(summary.total_return_pct),
                note: `净值收益(TWR) ${twrSign}${fmtNum(summary.twr_return_pct)}%`
            },
            {
                label: 'XIRR 年化收益',
                value: xirrText,
                cls: xirrCls,
                note: '按每笔买卖资金占用时长加权'
            },
            {
                label: '最大回撤',
                value: `${fmtNum(summary.max_drawdown_pct)}%`,
                cls: summary.max_drawdown_pct < 0 ? 'bt-val-negative' : '',
                note: `共 ${summary.trade_count} 笔成交 · 剔除出入金影响`
            }
        ];

        container.innerHTML = cards.map((c) => `
            <div class="pc-bt-summary-item">
                <div class="pc-bt-summary-label">${escHtml(c.label)}</div>
                <div class="pc-bt-summary-val ${c.cls || ''}">${escHtml(c.value)}</div>
                <div class="pc-bt-summary-note">${escHtml(c.note)}</div>
            </div>
        `).join('');
    }

    function renderChart(result) {
        const container = document.getElementById('peChartContainer');
        const legend = document.getElementById('peChartLegend');
        if (!container || !result || !result.chart || !result.chart.dates || !result.chart.dates.length) return;

        const chart = result.chart;
        const baseCurrency = result.summary.base_currency;
        const dates = chart.dates;
        const n = dates.length;

        let primarySeries = chart.portfolio_values;
        let secondarySeries = chart.net_invested_series;
        let primaryLabel = `总资产 (${baseCurrency})`;
        let secondaryLabel = `累计净投入 (${baseCurrency})`;
        let primaryColor = 'var(--apple-blue, #0071e3)';

        if (_chartMode === 'pnl') {
            primarySeries = chart.pnl_series;
            secondarySeries = null;
            primaryLabel = `累计收益额 (${baseCurrency})`;
            primaryColor = result.summary.total_pnl >= 0 ? 'var(--data-positive, #30d158)' : 'var(--data-negative, #ff453a)';
        } else if (_chartMode === 'return') {
            primarySeries = chart.return_pct_series;
            secondarySeries = chart.twr_pct_series;
            primaryLabel = '净投入收益率 (%)';
            secondaryLabel = '时间加权收益率 TWR (%)';
            primaryColor = 'var(--apple-accent-teal, #5ac8fa)';
        }

        if (legend) {
            let html = `<span class="pe-legend-item"><span class="pe-legend-dot" style="background:${primaryColor};"></span>${escHtml(primaryLabel)}</span>`;
            if (secondarySeries) {
                html += `<span class="pe-legend-item"><span class="pe-legend-dot is-dashed"></span>${escHtml(secondaryLabel)}</span>`;
            }
            html += `<span class="pe-legend-item"><span style="color:var(--data-positive);">●</span>买入</span>`;
            html += `<span class="pe-legend-item"><span style="color:var(--data-negative);">●</span>卖出</span>`;
            legend.innerHTML = html;
        }

        const w = 960;
        const h = 320;
        const pad = { top: 22, right: 24, bottom: 34, left: 76 };
        const innerW = w - pad.left - pad.right;
        const innerH = h - pad.top - pad.bottom;

        const combined = secondarySeries ? primarySeries.concat(secondarySeries) : primarySeries.slice();
        if (_chartMode !== 'value') combined.push(0);
        let minV = Math.min(...combined);
        let maxV = Math.max(...combined);
        if (minV === maxV) {
            minV = minV - 1;
            maxV = maxV + 1;
        } else {
            const margin = (maxV - minV) * 0.08;
            minV -= margin;
            maxV += margin;
        }
        const range = maxV - minV;

        const xFor = (i) => pad.left + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
        const yFor = (v) => pad.top + innerH - ((v - minV) / range) * innerH;

        const primaryPath = primarySeries
            .map((v, i) => `${i === 0 ? 'M' : 'L'}${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`)
            .join(' ');

        const secondaryPath = secondarySeries
            ? secondarySeries.map((v, i) => `${i === 0 ? 'M' : 'L'}${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`).join(' ')
            : '';

        const zeroLine = (_chartMode !== 'value' && minV < 0 && maxV > 0)
            ? `<line x1="${pad.left}" y1="${yFor(0).toFixed(1)}" x2="${w - pad.right}" y2="${yFor(0).toFixed(1)}" stroke="var(--apple-chart-guide)" stroke-width="1.2"/>`
            : '';

        const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => {
            const val = minV + r * range;
            const y = yFor(val);
            const label = _chartMode === 'return' ? `${fmtNum(val, 1)}%` : fmtNum(val, 0);
            return `
                <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${w - pad.right}" y2="${y.toFixed(1)}" stroke="var(--apple-chart-grid)" stroke-dasharray="3,3"/>
                <text x="${pad.left - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--apple-chart-text-dim)">${escHtml(label)}</text>
            `;
        }).join('');

        const tradesByDate = {};
        (result.trades || []).forEach((tr) => {
            if (!tradesByDate[tr.date]) tradesByDate[tr.date] = [];
            tradesByDate[tr.date].push(tr);
        });

        const dateToIndex = {};
        dates.forEach((d, i) => { dateToIndex[d] = i; });

        const tradeMarkers = Object.keys(tradesByDate).map((d) => {
            const idx = dateToIndex[d];
            if (idx == null) return '';
            const dayTrades = tradesByDate[d];
            const hasSell = dayTrades.some((t) => t.side === 'sell');
            const color = hasSell ? 'var(--data-negative, #ff453a)' : 'var(--data-positive, #30d158)';
            return `<circle cx="${xFor(idx).toFixed(1)}" cy="${yFor(primarySeries[idx]).toFixed(1)}" r="4" fill="${color}" stroke="var(--apple-surface-1)" stroke-width="1.5"/>`;
        }).join('');

        const xTickIndices = n <= 5
            ? dates.map((_, i) => i)
            : [0, Math.floor((n - 1) * 0.25), Math.floor((n - 1) * 0.5), Math.floor((n - 1) * 0.75), n - 1];
        const xLabels = Array.from(new Set(xTickIndices)).map((idx, pos, arr) => {
            const anchor = pos === 0 ? 'start' : (pos === arr.length - 1 ? 'end' : 'middle');
            return `<text x="${xFor(idx).toFixed(1)}" y="${h - 10}" text-anchor="${anchor}" font-size="11" fill="var(--apple-chart-text-dim)">${escHtml(dates[idx])}</text>`;
        }).join('');

        container.innerHTML = `
            <svg class="pe-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Portfolio performance chart">
                ${yTicks}
                ${zeroLine}
                ${secondaryPath ? `<path d="${secondaryPath}" fill="none" stroke="var(--apple-chart-invested)" stroke-width="1.8" stroke-dasharray="5,4"/>` : ''}
                <path d="${primaryPath}" fill="none" stroke="${primaryColor}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
                ${tradeMarkers}
                ${xLabels}
                <line class="pe-xhair" x1="0" y1="${pad.top}" x2="0" y2="${h - pad.bottom}" stroke="var(--apple-chart-crosshair)" stroke-width="1" stroke-dasharray="3,3" style="display:none;"/>
                <circle class="pe-xdot" cx="0" cy="0" r="5" fill="${primaryColor}" stroke="var(--apple-surface-1)" stroke-width="2" style="display:none;"/>
                <rect class="pe-hover-layer" x="${pad.left}" y="${pad.top}" width="${innerW}" height="${innerH}" fill="transparent" style="cursor:crosshair;"/>
            </svg>
            <div class="pe-chart-tooltip"></div>
        `;

        const svg = container.querySelector('.pe-chart-svg');
        const hoverLayer = container.querySelector('.pe-hover-layer');
        const xhair = container.querySelector('.pe-xhair');
        const xdot = container.querySelector('.pe-xdot');
        const tooltip = container.querySelector('.pe-chart-tooltip');

        function handleMove(clientX) {
            const rect = svg.getBoundingClientRect();
            const relX = ((clientX - rect.left) / rect.width) * w;
            const ratio = Math.max(0, Math.min(1, (relX - pad.left) / innerW));
            const idx = Math.round(ratio * (n - 1));
            const cx = xFor(idx);
            const cy = yFor(primarySeries[idx]);

            xhair.setAttribute('x1', cx.toFixed(1));
            xhair.setAttribute('x2', cx.toFixed(1));
            xhair.style.display = 'block';
            xdot.setAttribute('cx', cx.toFixed(1));
            xdot.setAttribute('cy', cy.toFixed(1));
            xdot.style.display = 'block';

            const d = dates[idx];
            const val = chart.portfolio_values[idx];
            const inv = chart.net_invested_series[idx];
            const pnl = chart.pnl_series[idx];
            const ret = chart.return_pct_series[idx];
            const twr = chart.twr_pct_series ? chart.twr_pct_series[idx] : null;
            const dayTrades = tradesByDate[d] || [];

            const tradesHtml = dayTrades.length
                ? `<div class="pe-tt-trades">${dayTrades.map((t) =>
                    `<div style="color:${t.side === 'buy' ? 'var(--data-positive)' : 'var(--data-negative)'};">${t.side === 'buy' ? '买入' : (t.price_source === 'auto_close' ? '到期结清' : '卖出')} ${escHtml(t.symbol)} × ${fmtNum(t.quantity, 4)} @ ${fmtNum(t.price, 2)} ${escHtml(t.currency)}</div>`
                ).join('')}</div>`
                : '';

            tooltip.innerHTML = `
                <div class="pe-tt-date">${escHtml(d)}</div>
                <div class="pe-tt-row"><span class="pe-tt-label">总资产</span><strong>${fmtNum(val)} ${escHtml(baseCurrency)}</strong></div>
                <div class="pe-tt-row"><span class="pe-tt-label">净投入</span><span>${fmtNum(inv)} ${escHtml(baseCurrency)}</span></div>
                <div class="pe-tt-row"><span class="pe-tt-label">累计收益</span><span class="${pnlClass(pnl)}">${pnl > 0 ? '+' : ''}${fmtNum(pnl)} ${escHtml(baseCurrency)}</span></div>
                <div class="pe-tt-row"><span class="pe-tt-label">收益率</span><span class="${pnlClass(ret)}">${ret > 0 ? '+' : ''}${fmtNum(ret)}%</span></div>
                ${twr != null ? `<div class="pe-tt-row"><span class="pe-tt-label">TWR 净值</span><span class="${pnlClass(twr)}">${twr > 0 ? '+' : ''}${fmtNum(twr)}%</span></div>` : ''}
                ${tradesHtml}
            `;
            tooltip.style.display = 'block';

            const pxLeft = (cx / w) * rect.width;
            const ttW = tooltip.offsetWidth || 200;
            const leftPos = pxLeft + 14 + ttW > rect.width ? Math.max(8, pxLeft - ttW - 14) : pxLeft + 14;
            tooltip.style.left = `${leftPos}px`;
            tooltip.style.top = '12px';
        }

        function handleLeave() {
            xhair.style.display = 'none';
            xdot.style.display = 'none';
            tooltip.style.display = 'none';
        }

        hoverLayer.addEventListener('mousemove', (e) => handleMove(e.clientX));
        hoverLayer.addEventListener('touchmove', (e) => {
            if (e.touches && e.touches[0]) handleMove(e.touches[0].clientX);
        }, { passive: true });
        hoverLayer.addEventListener('mouseleave', handleLeave);
        hoverLayer.addEventListener('touchend', handleLeave);
    }

    function renderHoldings(holdings, baseCurrency) {
        const tbody = document.getElementById('peHoldingsBody');
        const countEl = document.getElementById('peHoldingsCount');
        if (!tbody) return;
        const activeCount = holdings.filter((h) => !h.is_closed).length;
        const closedCount = holdings.length - activeCount;
        if (countEl) {
            countEl.textContent = closedCount > 0
                ? `持仓 ${activeCount} 只 · 已清仓 ${closedCount} 只`
                : `共 ${holdings.length} 只标的`;
        }

        tbody.innerHTML = holdings.map((h) => {
            const totalCls = pnlClass(h.total_pnl_base);
            const realCls = pnlClass(h.realized_pnl_base);
            const unrealCls = pnlClass(h.unrealized_pnl_base);
            const sign = h.total_pnl_base > 0 ? '+' : '';
            const rSign = h.realized_pnl_base > 0 ? '+' : '';
            const uSign = h.unrealized_pnl_base > 0 ? '+' : '';
            const nameSub = h.name && h.name !== h.symbol
                ? `<div style="font-size:11px;color:var(--apple-text-tertiary);">${escHtml(h.name)}</div>`
                : '';
            const closedBadge = h.is_closed ? '<span class="pe-badge-closed">已清仓</span>' : '';

            return `
                <tr>
                    <td><strong>${escHtml(h.symbol)}</strong>${closedBadge}${nameSub}</td>
                    <td>${escHtml(TYPE_LABELS[h.asset_type] || h.asset_type)}</td>
                    <td>
                        <div class="pe-weight-cell">
                            <div class="pe-weight-track"><div class="pe-weight-fill" style="width:${Math.min(100, Math.max(0, h.weight_pct || 0))}%;"></div></div>
                            <span>${fmtNum(h.weight_pct || 0, 1)}%</span>
                        </div>
                    </td>
                    <td>${h.is_closed ? '0' : fmtNum(h.quantity, 4)}</td>
                    <td>${fmtNum(h.current_price, 2)} ${escHtml(h.currency)}</td>
                    <td>${fmtNum(h.current_value_base, 2)} ${escHtml(baseCurrency)}</td>
                    <td class="${realCls}">${rSign}${fmtNum(h.realized_pnl_base, 2)}</td>
                    <td class="${unrealCls}">${uSign}${fmtNum(h.unrealized_pnl_base, 2)}</td>
                    <td class="${totalCls}" style="font-weight:600;">${sign}${fmtNum(h.total_pnl_base, 2)}</td>
                    <td class="${totalCls}" style="font-weight:600;">${sign}${fmtNum(h.return_pct, 2)}%</td>
                </tr>
            `;
        }).join('');
    }

    function renderLedger(trades, baseCurrency) {
        const tbody = document.getElementById('peLedgerBody');
        const countEl = document.getElementById('peTradesCount');
        if (!tbody) return;
        if (countEl) countEl.textContent = `共 ${trades.length} 笔`;

        const srcLabel = (src) => {
            if (src === 'custom') return '自定义';
            if (src === 'auto_close') return '到期收盘价';
            return '收盘价';
        };

        tbody.innerHTML = trades.map((t) => `
            <tr>
                <td>${escHtml(t.date)}</td>
                <td><strong>${escHtml(t.symbol)}</strong>${t.name && t.name !== t.symbol ? ` <span style="color:var(--apple-text-tertiary);font-size:11px;">${escHtml(t.name)}</span>` : ''}</td>
                <td><span class="pe-badge-side ${t.side === 'buy' ? 'is-buy' : 'is-sell'}">${t.side === 'buy' ? '买入' : (t.price_source === 'auto_close' ? '到期结清' : '卖出')}</span></td>
                <td>${fmtNum(t.quantity, 4)}</td>
                <td>${fmtNum(t.price, 2)} ${escHtml(t.currency)}</td>
                <td>${srcLabel(t.price_source)}</td>
                <td>${fmtNum(t.fx_rate, 4)}</td>
                <td>${fmtNum(t.amount_base, 2)} ${escHtml(baseCurrency)}</td>
            </tr>
        `).join('');
    }

    async function runEvaluation() {
        const statusEl = document.getElementById('peStatusMsg');
        const resultsEl = document.getElementById('peResultsSection');
        const evalBtn = document.getElementById('peEvaluateBtn');
        const baseCurrency = document.getElementById('peBaseCurrency')?.value || 'CNY';
        const trades = collectTrades();

        showError('');
        if (!trades.length) {
            showError('请至少填写一笔有效交易记录');
            return;
        }

        saveLocalState();
        if (statusEl) statusEl.textContent = '正在拉取多市场行情与汇率并计算...';
        if (evalBtn) evalBtn.disabled = true;

        try {
            const resp = await fetch('/api/price-change/portfolio-evaluate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ base_currency: baseCurrency, trades })
            });
            const data = await resp.json();
            if (!resp.ok) {
                throw new Error(data.error || `HTTP ${resp.status}`);
            }

            _lastResult = data;
            if (statusEl) statusEl.textContent = '';
            if (resultsEl) resultsEl.style.display = 'flex';
            renderSummary(data.summary);
            renderChart(data);
            renderHoldings(data.holdings, data.summary.base_currency);
            renderLedger(data.trades || [], data.summary.base_currency);
            upsertSavedPortfolio(data.summary);
        } catch (err) {
            if (statusEl) statusEl.textContent = '';
            showError(`评估失败：${err.message}`);
        } finally {
            if (evalBtn) evalBtn.disabled = false;
        }
    }

    function populateRows(rows) {
        const tbody = document.getElementById('peTradesBody');
        if (!tbody) return;
        tbody.innerHTML = '';
        (rows && rows.length ? rows : [{}]).forEach((r) => tbody.appendChild(createRow(r)));
    }

    function initPortfolioEval() {
        const tbody = document.getElementById('peTradesBody');
        if (!tbody || tbody.dataset.initialized === '1') return;
        tbody.dataset.initialized = '1';

        const saved = loadLocalState();
        if (saved) {
            const curSel = document.getElementById('peBaseCurrency');
            const nameInput = document.getElementById('pePortfolioName');
            if (curSel && saved.base_currency) curSel.value = saved.base_currency;
            if (nameInput && saved.name != null) nameInput.value = saved.name;
            populateRows(saved.rows);
        } else {
            populateRows(SAMPLE_TRADES);
        }
        renderSavedPortfolios();

        document.getElementById('peBaseCurrency')?.addEventListener('change', saveLocalState);
        document.getElementById('pePortfolioName')?.addEventListener('input', saveLocalState);

        document.getElementById('peSavePresetBtn')?.addEventListener('click', () => {
            const rows = readRawRows().filter((r) => r.symbol);
            if (!rows.length) {
                showError('请先填写至少一笔交易再保存组合');
                return;
            }
            showError('');
            upsertSavedPortfolio(_lastResult ? _lastResult.summary : null);
        });

        document.getElementById('peClearHistoryBtn')?.addEventListener('click', () => {
            _activeSavedId = null;
            persistSavedPortfolios([]);
            renderSavedPortfolios();
        });

        document.getElementById('peAddRowBtn')?.addEventListener('click', () => {
            const row = createRow();
            tbody.appendChild(row);
            row.querySelector('.pe-symbol')?.focus();
            saveLocalState();
        });

        document.getElementById('peLoadSampleBtn')?.addEventListener('click', () => {
            const nameInput = document.getElementById('pePortfolioName');
            if (nameInput) nameInput.value = '';
            _activeSavedId = null;
            populateRows(SAMPLE_TRADES);
            saveLocalState();
            renderSavedPortfolios();
            showError('');
        });

        document.getElementById('peClearBtn')?.addEventListener('click', () => {
            const nameInput = document.getElementById('pePortfolioName');
            if (nameInput) nameInput.value = '';
            _activeSavedId = null;
            populateRows([{ symbol: '', asset_type: 'stock', side: 'buy', date: '2024-01-02', end_date: '', mode: 'quantity', value: '', price: '' }]);
            const resultsEl = document.getElementById('peResultsSection');
            if (resultsEl) resultsEl.style.display = 'none';
            _lastResult = null;
            saveLocalState();
            renderSavedPortfolios();
            showError('');
        });

        document.getElementById('peExportBtn')?.addEventListener('click', () => {
            const data = {
                name: (document.getElementById('pePortfolioName')?.value || '').trim(),
                base_currency: document.getElementById('peBaseCurrency')?.value || 'CNY',
                trades: readRawRows()
            };
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `portfolio-trades-${new Date().toISOString().slice(0, 10)}.json`;
            a.click();
            URL.revokeObjectURL(url);
        });

        const importInput = document.getElementById('peImportFile');
        document.getElementById('peImportBtn')?.addEventListener('click', () => importInput?.click());
        importInput?.addEventListener('change', async () => {
            const file = importInput.files && importInput.files[0];
            if (!file) return;
            try {
                const parsed = JSON.parse(await file.text());
                const rows = Array.isArray(parsed) ? parsed : (parsed.trades || parsed.rows || []);
                if (!rows.length) throw new Error('文件中未找到交易记录');
                if (parsed.base_currency) {
                    const curSel = document.getElementById('peBaseCurrency');
                    if (curSel) curSel.value = parsed.base_currency;
                }
                if (parsed.name != null) {
                    const nameInput = document.getElementById('pePortfolioName');
                    if (nameInput) nameInput.value = parsed.name;
                }
                populateRows(rows);
                saveLocalState();
                showError('');
            } catch (err) {
                showError(`导入失败：${err.message}`);
            } finally {
                importInput.value = '';
            }
        });

        document.getElementById('peChartModeTabs')?.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-pe-chart]');
            if (!btn) return;
            _chartMode = btn.dataset.peChart || 'value';
            document.querySelectorAll('#peChartModeTabs .transfer-tab').forEach((tab) => {
                const active = tab === btn;
                tab.classList.toggle('active', active);
                tab.setAttribute('aria-selected', active ? 'true' : 'false');
            });
            if (_lastResult) renderChart(_lastResult);
        });

        document.getElementById('peEvaluateBtn')?.addEventListener('click', runEvaluation);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initPortfolioEval);
    } else {
        initPortfolioEval();
    }
})();
