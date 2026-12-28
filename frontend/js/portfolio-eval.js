/* Multi-Asset Portfolio Historical Return Evaluation */
(function () {
    'use strict';

    const STORAGE_KEY = 'gah_portfolio_eval_v1';
    const HISTORY_KEY = 'gah_portfolio_eval_history_v1';
    const MAX_SAVED_PORTFOLIOS = 20;

    const ASSET_TYPE_VALUES = ['stock', 'hk_stock', 'cn_stock', 'crypto', 'global_stock'];
    const ALLOC_COLORS = ['#0071e3', '#30d158', '#ff9f0a', '#5ac8fa', '#bf5af2', '#ff453a', '#64d2ff'];

    const SAMPLE_TRADES = [
        { symbol: 'AAPL', name: 'Apple', asset_type: 'stock', side: 'buy', date: '2024-01-15', end_date: '', mode: 'quantity', value: '10', price: '' },
        { symbol: '0700.HK', name: 'Tencent', asset_type: 'hk_stock', side: 'buy', date: '2024-03-01', end_date: '', mode: 'quantity', value: '100', price: '' },
        { symbol: 'BTC', name: 'Bitcoin', asset_type: 'crypto', side: 'buy', date: '2024-06-01', end_date: '', mode: 'quantity', value: '0.1', price: '' },
        { symbol: 'AAPL', name: 'Apple', asset_type: 'stock', side: 'sell', date: '2024-10-15', end_date: '', mode: 'quantity', value: '4', price: '' }
    ];

    let _lastResult = null;
    let _chartMode = 'value'; // 'value' | 'pnl' | 'return'
    let _chartRange = 'all'; // '3m' | '6m' | 'ytd' | '1y' | 'all'
    let _periodicGran = 'monthly'; // 'monthly' | 'yearly'
    let _periodicMetric = 'return_pct'; // 'return_pct' | 'pnl'
    let _allocDim = 'by_market'; // 'by_market' | 'by_currency'
    let _privacyMode = false;
    let _activeSavedId = null;

    function tr(key, vars) {
        const fullKey = 'portfolioEval.' + key;
        if (typeof window.__ === 'function') {
            const val = window.__(fullKey, vars);
            if (val && val !== `[${fullKey}]`) return val;
        }
        return key;
    }

    function typeLabel(assetType) {
        const map = {
            stock: 'typeStock',
            hk_stock: 'typeHkStock',
            cn_stock: 'typeCnStock',
            crypto: 'typeCrypto',
            global_stock: 'typeGlobalStock'
        };
        return map[assetType] ? tr(map[assetType]) : assetType;
    }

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

    function fmtMoney(val, cur, signed, decimals) {
        if (_privacyMode) return cur ? `**** ${cur}` : '****';
        const sign = signed && val > 0 ? '+' : '';
        return cur ? `${sign}${fmtNum(val, decimals)} ${cur}` : `${sign}${fmtNum(val, decimals)}`;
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

    function flashStatus(msg) {
        const el = document.getElementById('peStatusMsg');
        if (!el) return;
        el.textContent = msg;
        if (msg) {
            setTimeout(() => {
                if (el.textContent === msg) el.textContent = '';
            }, 3500);
        }
    }

    function readRawRows() {
        const rows = document.querySelectorAll('#peTradesBody tr');
        const out = [];
        rows.forEach((trEl) => {
            const side = trEl.querySelector('.pe-side')?.value || 'buy';
            out.push({
                symbol: (trEl.querySelector('.pe-symbol')?.value || '').trim(),
                name: (trEl.dataset.assetName || '').trim(),
                asset_type: trEl.querySelector('.pe-type')?.value || 'stock',
                side: side,
                date: trEl.querySelector('.pe-date')?.value || '',
                end_date: side === 'buy' ? (trEl.querySelector('.pe-end-date')?.value || '') : '',
                mode: trEl.querySelector('.pe-val-mode')?.value || 'quantity',
                value: trEl.querySelector('.pe-val')?.value || '',
                price: trEl.querySelector('.pe-price')?.value || ''
            });
        });
        return out;
    }

    function saveLocalState() {
        try {
            const state = {
                name: (document.getElementById('pePortfolioName')?.value || '').trim(),
                base_currency: document.getElementById('peBaseCurrency')?.value || 'CNY',
                benchmark: document.getElementById('peBenchmark')?.value ?? 'SPY',
                rows: readRawRows()
            };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (_) {
            // ignore storage errors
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
            // ignore
        }
        return null;
    }

    function encodeShareState() {
        const rows = readRawRows().filter((r) => r.symbol);
        const compact = {
            c: document.getElementById('peBaseCurrency')?.value || 'CNY',
            b: document.getElementById('peBenchmark')?.value || '',
            n: (document.getElementById('pePortfolioName')?.value || '').trim(),
            t: rows.map((r) => [
                r.symbol,
                r.asset_type,
                r.side,
                r.date,
                r.end_date || '',
                r.mode === 'amount' ? 'a' : 'q',
                r.value,
                r.price || '',
                r.name && r.name !== r.symbol ? r.name : ''
            ])
        };
        const json = JSON.stringify(compact);
        const bytes = new TextEncoder().encode(json);
        let bin = '';
        bytes.forEach((b) => { bin += String.fromCharCode(b); });
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    function decodeShareState(encoded) {
        if (!encoded) return null;
        try {
            const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((encoded.length + 3) % 4);
            const bin = atob(padded);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const obj = JSON.parse(new TextDecoder().decode(bytes));
            if (!obj || !Array.isArray(obj.t) || !obj.t.length) return null;
            return {
                base_currency: obj.c || 'CNY',
                benchmark: obj.b != null ? obj.b : 'SPY',
                name: obj.n || '',
                rows: obj.t.map((arr) => ({
                    symbol: arr[0] || '',
                    asset_type: arr[1] || 'stock',
                    side: arr[2] || 'buy',
                    date: arr[3] || '2024-01-02',
                    end_date: arr[4] || '',
                    mode: arr[5] === 'a' ? 'amount' : 'quantity',
                    value: arr[6] != null ? String(arr[6]) : '',
                    price: arr[7] != null ? String(arr[7]) : '',
                    name: arr[8] || arr[0] || ''
                }))
            };
        } catch (_) {
            return null;
        }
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
            // ignore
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
        if (!syms.length) return tr('unnamed');
        return syms.length <= 3 ? syms.join(' + ') : `${syms.slice(0, 3).join(' + ')} +${syms.length - 3}`;
    }

    function portfolioSignature(name, baseCurrency, benchmark, rows) {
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
        return JSON.stringify({ name: (name || '').trim(), baseCurrency, benchmark: benchmark || '', rows: cleanRows });
    }

    function upsertSavedPortfolio(summary) {
        const rows = readRawRows().filter((r) => r.symbol);
        if (!rows.length) return;
        const baseCurrency = document.getElementById('peBaseCurrency')?.value || 'CNY';
        const benchmark = document.getElementById('peBenchmark')?.value || '';
        const customName = (document.getElementById('pePortfolioName')?.value || '').trim();
        const displayName = customName || buildDefaultPortfolioName(rows);
        const sig = portfolioSignature(displayName, baseCurrency, benchmark, rows);

        const list = loadSavedPortfolios();
        const existingIdx = list.findIndex((item) => item.sig === sig);
        const entry = {
            id: existingIdx >= 0 ? list[existingIdx].id : `pe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            sig: sig,
            name: displayName,
            base_currency: baseCurrency,
            benchmark: benchmark,
            rows: rows,
            trade_count: rows.length,
            total_return_pct: summary ? summary.total_return_pct : (existingIdx >= 0 ? list[existingIdx].total_return_pct : null),
            saved_at: new Date().toISOString()
        };

        if (existingIdx >= 0) list.splice(existingIdx, 1);
        list.unshift(entry);
        _activeSavedId = entry.id;
        persistSavedPortfolios(list);
        renderSavedPortfolios();
    }

    function formatShortTime(iso) {
        if (!iso) return '';
        try {
            const d = new Date(iso);
            return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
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
                <span class="pe-saved-meta">${escHtml(item.base_currency)} · ${item.trade_count || item.rows.length}${escHtml(tr('tradesCountSuffix'))} · ${escHtml(formatShortTime(item.saved_at))}</span>
                <button type="button" class="pe-saved-del" title="${escHtml(tr('delSavedTitle'))}" aria-label="${escHtml(tr('delSavedTitle'))}">✕</button>
            `;

            const activate = () => {
                _activeSavedId = item.id;
                const curSel = document.getElementById('peBaseCurrency');
                const benchSel = document.getElementById('peBenchmark');
                const nameInput = document.getElementById('pePortfolioName');
                if (curSel && item.base_currency) curSel.value = item.base_currency;
                if (benchSel && item.benchmark != null) benchSel.value = item.benchmark;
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
            ASSET_TYPE_VALUES.filter((t) => t !== preferredType)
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
                // ignore
            }
        }
        return collected;
    }

    function attachAutocomplete(trEl) {
        const input = trEl.querySelector('.pe-symbol');
        const typeSel = trEl.querySelector('.pe-type');
        const nameEl = trEl.querySelector('.pe-symbol-name');
        const wrap = trEl.querySelector('.pe-symbol-wrap');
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
            trEl.dataset.assetName = '';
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
                        <span class="pe-ac-tag">${escHtml(typeLabel(item.asset_type))}</span>
                    `;
                    btn.addEventListener('mousedown', (e) => {
                        e.preventDefault();
                        input.value = item.symbol;
                        trEl.dataset.assetName = item.name || item.symbol;
                        if (nameEl) nameEl.textContent = item.name && item.name !== item.symbol ? item.name : '';
                        if (typeSel && ASSET_TYPE_VALUES.includes(item.asset_type)) {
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
        const trEl = document.createElement('tr');
        const t = trade || { symbol: '', name: '', asset_type: 'stock', side: 'buy', date: '2024-01-02', end_date: '', mode: 'quantity', value: '', price: '' };
        const mode = t.mode || (!t.quantity && t.amount ? 'amount' : 'quantity');
        const val = t.value != null ? t.value : (mode === 'amount' ? (t.amount || '') : (t.quantity || ''));
        const side = t.side === 'sell' ? 'sell' : 'buy';
        const assetName = t.name && t.name !== t.symbol ? t.name : '';
        trEl.dataset.assetName = t.name || '';

        const typeOptions = ASSET_TYPE_VALUES.map(
            (v) => `<option value="${v}" ${v === t.asset_type ? 'selected' : ''}>${escHtml(typeLabel(v))}</option>`
        ).join('');

        trEl.innerHTML = `
            <td data-label="${escHtml(tr('colAsset'))}">
                <div class="pe-symbol-wrap">
                    <input type="text" class="pc-bt-input pe-symbol" placeholder="${escHtml(tr('placeholderSymbol'))}" value="${escHtml(t.symbol || '')}" autocomplete="off">
                    <span class="pe-symbol-name">${escHtml(assetName)}</span>
                </div>
            </td>
            <td data-label="${escHtml(tr('colMarket'))}">
                <select class="pc-bt-input pe-type">${typeOptions}</select>
            </td>
            <td data-label="${escHtml(tr('colSide'))}">
                <select class="pc-bt-input pe-side pe-side-select ${side === 'buy' ? 'is-buy' : 'is-sell'}">
                    <option value="buy" ${side === 'buy' ? 'selected' : ''}>${escHtml(tr('sideBuy'))}</option>
                    <option value="sell" ${side === 'sell' ? 'selected' : ''}>${escHtml(tr('sideSell'))}</option>
                </select>
            </td>
            <td data-label="${escHtml(tr('colTradeDate'))}">
                <input type="date" class="pc-bt-input pe-date" value="${escHtml(t.date || '2024-01-02')}">
            </td>
            <td data-label="${escHtml(tr('colEndDate'))}">
                <input type="date" class="pc-bt-input pe-end-date" value="${side === 'buy' ? escHtml(t.end_date || '') : ''}" ${side === 'sell' ? 'disabled' : ''} title="${escHtml(tr('endDateInputTitle'))}">
            </td>
            <td data-label="${escHtml(tr('colQtyAmt'))}">
                <div class="pe-val-group">
                    <select class="pc-bt-input pe-val-mode">
                        <option value="quantity" ${mode === 'quantity' ? 'selected' : ''}>${escHtml(tr('modeQty'))}</option>
                        <option value="amount" ${mode === 'amount' ? 'selected' : ''}>${escHtml(tr('modeAmount'))}</option>
                    </select>
                    <input type="number" step="any" min="0" class="pc-bt-input pe-val" placeholder="${escHtml(mode === 'amount' ? tr('placeholderAmount') : tr('placeholderQty'))}" value="${escHtml(val)}">
                </div>
            </td>
            <td data-label="${escHtml(tr('colPrice'))}">
                <input type="number" step="any" min="0" class="pc-bt-input pe-price" placeholder="${escHtml(tr('placeholderClose'))}" value="${escHtml(t.price || '')}">
            </td>
            <td class="pe-cell-actions">
                <div class="pe-row-actions">
                    <button type="button" class="pe-icon-btn pe-dup-btn" title="${escHtml(tr('dupRowTitle'))}">＋</button>
                    <button type="button" class="pe-icon-btn pe-remove-btn" title="${escHtml(tr('delRowTitle'))}">✕</button>
                </div>
            </td>
        `;

        const sideSel = trEl.querySelector('.pe-side');
        const endInput = trEl.querySelector('.pe-end-date');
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

        const modeSel = trEl.querySelector('.pe-val-mode');
        const valInput = trEl.querySelector('.pe-val');
        modeSel?.addEventListener('change', () => {
            if (valInput) valInput.placeholder = modeSel.value === 'amount' ? tr('placeholderAmount') : tr('placeholderQty');
            saveLocalState();
        });

        trEl.querySelectorAll('input, select').forEach((el) => {
            if (!el.classList.contains('pe-symbol')) el.addEventListener('change', saveLocalState);
        });

        trEl.querySelector('.pe-dup-btn')?.addEventListener('click', () => {
            const clone = createRow({
                symbol: trEl.querySelector('.pe-symbol')?.value || '',
                name: trEl.dataset.assetName || '',
                asset_type: trEl.querySelector('.pe-type')?.value || 'stock',
                side: 'buy',
                date: trEl.querySelector('.pe-date')?.value || '2024-01-02',
                end_date: '',
                mode: trEl.querySelector('.pe-val-mode')?.value || 'quantity',
                value: '',
                price: ''
            });
            trEl.after(clone);
            clone.querySelector('.pe-date')?.focus();
            saveLocalState();
        });

        trEl.querySelector('.pe-remove-btn')?.addEventListener('click', () => {
            const tbody = document.getElementById('peTradesBody');
            if (tbody && tbody.children.length > 1) {
                trEl.remove();
                saveLocalState();
            }
        });

        attachAutocomplete(trEl);
        return trEl;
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
            if (r.side === 'buy' && r.end_date) item.end_date = r.end_date;
            if (r.value !== '') item[r.mode === 'amount' ? 'amount' : 'quantity'] = Number(r.value);
            if (r.price !== '') item.price = Number(r.price);
            trades.push(item);
        });
        return trades;
    }

    function computeRangeStartIdx(dates) {
        if (!dates || dates.length <= 1 || _chartRange === 'all') return 0;
        const endDate = new Date(dates[dates.length - 1] + 'T00:00:00Z');
        let cutoff = new Date(endDate);
        if (_chartRange === '3m') cutoff.setUTCMonth(cutoff.getUTCMonth() - 3);
        else if (_chartRange === '6m') cutoff.setUTCMonth(cutoff.getUTCMonth() - 6);
        else if (_chartRange === '1y') cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
        else if (_chartRange === 'ytd') cutoff = new Date(Date.UTC(endDate.getUTCFullYear(), 0, 1));
        const cutStr = cutoff.toISOString().slice(0, 10);
        const idx = dates.findIndex((d) => d >= cutStr);
        return idx >= 0 ? idx : 0;
    }

    function renderWarnings(warnings) {
        const el = document.getElementById('peWarnings');
        if (!el) return;
        if (!warnings || !warnings.length) {
            el.style.display = 'none';
            el.innerHTML = '';
            return;
        }
        el.style.display = 'flex';
        el.innerHTML = warnings.map((w) => {
            let text = '';
            if (w.type === 'early_trade_date') {
                text = tr('warnEarlyTrade', { symbol: w.symbol, earliest: w.earliest_date, tradeDate: w.trade_date });
            } else if (w.type === 'early_benchmark_date') {
                text = tr('warnEarlyBench', { symbol: w.symbol, earliest: w.earliest_date });
            } else {
                text = w.message || '';
            }
            return `<div>⚠ ${escHtml(text)}</div>`;
        }).join('');
    }

    function renderSummary(summary) {
        const container = document.getElementById('peSummaryCards');
        if (!container) return;
        const cur = summary.base_currency;
        const retSign = summary.total_return_pct > 0 ? '+' : '';
        const twrSign = summary.twr_return_pct > 0 ? '+' : '';
        const xirrText = summary.xirr_pct == null ? '--' : `${summary.xirr_pct > 0 ? '+' : ''}${fmtNum(summary.xirr_pct)}%`;
        const xirrCls = summary.xirr_pct == null ? '' : pnlClass(summary.xirr_pct);

        const cards = [
            {
                label: tr('sumCurValue'),
                value: fmtMoney(summary.current_value, cur, false, 2),
                note: tr('sumRange', { start: summary.start_date, end: summary.end_date })
            },
            {
                label: tr('sumNetInvested'),
                value: fmtMoney(summary.net_invested, cur, false, 2),
                note: _privacyMode
                    ? tr('sumTradesNote', { n: summary.trade_count })
                    : tr('sumBuySellNote', { buy: fmtNum(summary.total_bought, 0), sell: fmtNum(summary.total_sold, 0) })
            },
            {
                label: tr('sumTotalPnl'),
                value: fmtMoney(summary.total_pnl, cur, true, 2),
                cls: pnlClass(summary.total_pnl),
                note: _privacyMode
                    ? tr('sumPrivacyNote')
                    : tr('sumFxSplitNote', {
                        price: `${summary.price_pnl >= 0 ? '+' : ''}${fmtNum(summary.price_pnl, 0)}`,
                        fx: `${summary.fx_pnl >= 0 ? '+' : ''}${fmtNum(summary.fx_pnl, 0)}`
                    })
            },
            {
                label: tr('sumTotalRet'),
                value: `${retSign}${fmtNum(summary.total_return_pct)}%`,
                cls: pnlClass(summary.total_return_pct),
                note: tr('sumTwrNote', { twr: `${twrSign}${fmtNum(summary.twr_return_pct)}` })
            },
            {
                label: tr('sumXirr'),
                value: xirrText,
                cls: xirrCls,
                note: tr('sumXirrNote')
            },
            {
                label: tr('sumMaxDd'),
                value: `${fmtNum(summary.max_drawdown_pct)}%`,
                cls: summary.max_drawdown_pct < 0 ? 'bt-val-negative' : '',
                note: tr('sumMaxDdNote')
            }
        ];

        if (summary.benchmark_symbol && summary.alpha_pct != null) {
            const aSign = summary.alpha_pct > 0 ? '+' : '';
            const bSign = summary.benchmark_return_pct > 0 ? '+' : '';
            cards.push({
                label: tr('sumAlpha', { sym: summary.benchmark_symbol }),
                value: `${aSign}${fmtNum(summary.alpha_pct)}%`,
                cls: pnlClass(summary.alpha_pct),
                note: tr('sumBenchNote', {
                    label: summary.benchmark_symbol,
                    ret: `${bSign}${fmtNum(summary.benchmark_return_pct)}`
                })
            });
        }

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

        const fullChart = result.chart;
        const startIdx = computeRangeStartIdx(fullChart.dates);
        const dates = fullChart.dates.slice(startIdx);
        const portVals = fullChart.portfolio_values.slice(startIdx);
        const netInv = fullChart.net_invested_series.slice(startIdx);
        const pnlVals = fullChart.pnl_series.slice(startIdx);
        const retVals = fullChart.return_pct_series.slice(startIdx);

        const rawTwr = (fullChart.twr_pct_series || []).slice(startIdx);
        const twrBase = rawTwr.length ? (1 + rawTwr[0] / 100) : 1;
        const twrVals = rawTwr.map((v) => Number((((1 + v / 100) / (twrBase || 1) - 1) * 100).toFixed(2)));

        let benchVals = null;
        if (fullChart.benchmark_pct_series && fullChart.benchmark_pct_series.length === fullChart.dates.length) {
            const rawB = fullChart.benchmark_pct_series.slice(startIdx);
            const bBase = rawB.length ? (1 + rawB[0] / 100) : 1;
            benchVals = rawB.map((v) => Number((((1 + v / 100) / (bBase || 1) - 1) * 100).toFixed(2)));
        }

        const baseCurrency = result.summary.base_currency;
        const n = dates.length;
        if (!n) return;

        let primarySeries = portVals;
        let secondarySeries = netInv;
        let tertiarySeries = null;
        let primaryLabel = tr('legendAssets', { cur: baseCurrency });
        let secondaryLabel = tr('legendNetInv', { cur: baseCurrency });
        let tertiaryLabel = '';
        let primaryColor = 'var(--apple-blue, #0071e3)';

        if (_chartMode === 'pnl') {
            primarySeries = pnlVals;
            secondarySeries = null;
            primaryLabel = tr('legendPnl', { cur: baseCurrency });
            primaryColor = pnlVals[n - 1] >= 0 ? 'var(--data-positive, #30d158)' : 'var(--data-negative, #ff453a)';
        } else if (_chartMode === 'return') {
            primarySeries = twrVals;
            secondarySeries = retVals;
            tertiarySeries = benchVals;
            primaryLabel = tr('legendTwr');
            secondaryLabel = tr('legendNetRet');
            tertiaryLabel = result.summary.benchmark_symbol || tr('benchmark');
            primaryColor = 'var(--apple-accent-teal, #5ac8fa)';
        }

        if (legend) {
            let html = `<span class="pe-legend-item"><span class="pe-legend-dot" style="background:${primaryColor};"></span>${escHtml(primaryLabel)}</span>`;
            if (secondarySeries) {
                html += `<span class="pe-legend-item"><span class="pe-legend-dot is-dashed"></span>${escHtml(secondaryLabel)}</span>`;
            }
            if (tertiarySeries) {
                const sliceAlpha = Number((twrVals[n - 1] - tertiarySeries[n - 1]).toFixed(2));
                const alphaTag = tr('legendAlpha', { val: `${sliceAlpha >= 0 ? '+' : ''}${fmtNum(sliceAlpha)}` });
                html += `<span class="pe-legend-item"><span class="pe-legend-dot" style="background:var(--apple-accent-warm, #ff9f0a);"></span>${escHtml(tertiaryLabel + alphaTag)}</span>`;
            }
            html += `<span class="pe-legend-item"><span style="color:var(--data-positive);">●</span>${escHtml(tr('sideBuy'))}</span>`;
            html += `<span class="pe-legend-item"><span style="color:var(--data-negative);">●</span>${escHtml(tr('sideSell'))}</span>`;
            legend.innerHTML = html;
        }

        const w = 960;
        const h = 320;
        const pad = { top: 22, right: 24, bottom: 34, left: 76 };
        const innerW = w - pad.left - pad.right;
        const innerH = h - pad.top - pad.bottom;

        let combined = primarySeries.slice();
        if (secondarySeries) combined = combined.concat(secondarySeries);
        if (tertiarySeries) combined = combined.concat(tertiarySeries);
        if (_chartMode !== 'value') combined.push(0);

        let minV = Math.min(...combined);
        let maxV = Math.max(...combined);
        if (minV === maxV) {
            minV -= 1;
            maxV += 1;
        } else {
            const margin = (maxV - minV) * 0.08;
            minV -= margin;
            maxV += margin;
        }
        const range = maxV - minV;

        const xFor = (i) => pad.left + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
        const yFor = (v) => pad.top + innerH - ((v - minV) / range) * innerH;

        const toPath = (arr) => arr.map((v, i) => `${i === 0 ? 'M' : 'L'}${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`).join(' ');
        const primaryPath = toPath(primarySeries);
        const secondaryPath = secondarySeries ? toPath(secondarySeries) : '';
        const tertiaryPath = tertiarySeries ? toPath(tertiarySeries) : '';

        const zeroLine = (_chartMode !== 'value' && minV < 0 && maxV > 0)
            ? `<line x1="${pad.left}" y1="${yFor(0).toFixed(1)}" x2="${w - pad.right}" y2="${yFor(0).toFixed(1)}" stroke="var(--apple-chart-guide)" stroke-width="1.2"/>`
            : '';

        const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => {
            const val = minV + r * range;
            const y = yFor(val);
            const label = _chartMode === 'return'
                ? `${fmtNum(val, 1)}%`
                : (_privacyMode ? '****' : fmtNum(val, 0));
            return `
                <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${w - pad.right}" y2="${y.toFixed(1)}" stroke="var(--apple-chart-grid)" stroke-dasharray="3,3"/>
                <text x="${pad.left - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--apple-chart-text-dim)">${escHtml(label)}</text>
            `;
        }).join('');

        const tradesByDate = {};
        (result.trades || []).forEach((trItem) => {
            if (!tradesByDate[trItem.date]) tradesByDate[trItem.date] = [];
            tradesByDate[trItem.date].push(trItem);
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
                ${secondaryPath ? `<path d="${secondaryPath}" fill="none" stroke="var(--apple-chart-invested)" stroke-width="1.6" stroke-dasharray="5,4"/>` : ''}
                ${tertiaryPath ? `<path d="${tertiaryPath}" fill="none" stroke="var(--apple-accent-warm, #ff9f0a)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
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
            const val = portVals[idx];
            const inv = netInv[idx];
            const pnl = pnlVals[idx];
            const ret = retVals[idx];
            const twr = twrVals[idx];
            const bVal = benchVals ? benchVals[idx] : null;
            const dayTrades = tradesByDate[d] || [];

            const tradesHtml = dayTrades.length
                ? `<div class="pe-tt-trades">${dayTrades.map((t) =>
                    `<div style="color:${t.side === 'buy' ? 'var(--data-positive)' : 'var(--data-negative)'};">${escHtml(t.side === 'buy' ? tr('sideBuy') : (t.price_source === 'auto_close' ? tr('sideAutoClose') : tr('sideSell')))} ${escHtml(t.symbol)} × ${_privacyMode ? '***' : fmtNum(t.quantity, 4)} @ ${fmtNum(t.price, 2)} ${escHtml(t.currency)}</div>`
                ).join('')}</div>`
                : '';

            tooltip.innerHTML = `
                <div class="pe-tt-date">${escHtml(d)}</div>
                <div class="pe-tt-row"><span class="pe-tt-label">${escHtml(tr('ttAssets'))}</span><strong>${escHtml(fmtMoney(val, baseCurrency, false, 2))}</strong></div>
                <div class="pe-tt-row"><span class="pe-tt-label">${escHtml(tr('ttNetInv'))}</span><span>${escHtml(fmtMoney(inv, baseCurrency, false, 2))}</span></div>
                <div class="pe-tt-row"><span class="pe-tt-label">${escHtml(tr('ttCumPnl'))}</span><span class="${pnlClass(pnl)}">${escHtml(fmtMoney(pnl, baseCurrency, true, 2))}</span></div>
                <div class="pe-tt-row"><span class="pe-tt-label">${escHtml(tr('ttNetRet'))}</span><span class="${pnlClass(ret)}">${ret > 0 ? '+' : ''}${fmtNum(ret)}%</span></div>
                <div class="pe-tt-row"><span class="pe-tt-label">${escHtml(tr('ttTwr'))}</span><span class="${pnlClass(twr)}">${twr > 0 ? '+' : ''}${fmtNum(twr)}%</span></div>
                ${bVal != null ? `<div class="pe-tt-row"><span class="pe-tt-label">${escHtml(result.summary.benchmark_symbol || tr('benchmark'))}</span><span style="color:var(--apple-accent-warm);">${bVal > 0 ? '+' : ''}${fmtNum(bVal)}%</span></div>` : ''}
                ${tradesHtml}
            `;
            tooltip.style.display = 'block';

            const pxLeft = (cx / w) * rect.width;
            const ttW = tooltip.offsetWidth || 205;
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

    function renderPeriodicChart(result) {
        const container = document.getElementById('pePeriodicChart');
        if (!container || !result || !result.periodic) return;
        const rows = result.periodic[_periodicGran] || [];
        if (!rows.length) {
            container.innerHTML = `<div style="font-size:12px;color:var(--apple-text-tertiary);padding:24px 0;text-align:center;">${escHtml(tr('noPeriodicData'))}</div>`;
            return;
        }

        const isPct = _periodicMetric === 'return_pct';
        const cur = result.summary.base_currency;
        const vals = rows.map((r) => (isPct ? r.return_pct : r.pnl));
        const maxAbs = Math.max(1, ...vals.map((v) => Math.abs(v)));

        const w = 520;
        const h = 210;
        const pad = { top: 18, right: 14, bottom: 32, left: 56 };
        const innerW = w - pad.left - pad.right;
        const innerH = h - pad.top - pad.bottom;

        const hasPos = vals.some((v) => v > 0);
        const hasNeg = vals.some((v) => v < 0);
        const minV = hasNeg ? -maxAbs * 1.15 : 0;
        const maxV = hasPos ? maxAbs * 1.15 : 0;
        const span = (maxV - minV) || 1;
        const yFor = (v) => pad.top + innerH - ((v - minV) / span) * innerH;
        const zeroY = yFor(0);

        const step = innerW / rows.length;
        const barW = Math.max(4, Math.min(34, step * 0.65));

        const yTicks = Array.from(new Set([minV, 0, maxV])).map((v) => {
            const y = yFor(v);
            const label = isPct ? `${fmtNum(v, 0)}%` : (_privacyMode ? '****' : fmtNum(v, 0));
            return `
                <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${w - pad.right}" y2="${y.toFixed(1)}" stroke="${v === 0 ? 'var(--apple-chart-guide)' : 'var(--apple-chart-grid)'}" ${v === 0 ? '' : 'stroke-dasharray="3,3"'}/>
                <text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--apple-chart-text-dim)">${escHtml(label)}</text>
            `;
        }).join('');

        const labelEvery = rows.length > 14 ? Math.ceil(rows.length / 7) : (rows.length > 8 ? 2 : 1);
        const bars = rows.map((r, i) => {
            const v = vals[i];
            const x = pad.left + i * step + (step - barW) / 2;
            const y = v >= 0 ? yFor(v) : zeroY;
            const bh = Math.max(2, Math.abs(yFor(v) - zeroY));
            const fill = v >= 0 ? 'var(--data-positive, #30d158)' : 'var(--data-negative, #ff453a)';
            const showLabel = i === 0 || i === rows.length - 1 || i % labelEvery === 0;
            const shortLbl = _periodicGran === 'monthly' && rows.length > 10 ? r.period.slice(2) : r.period;
            return `
                <rect class="pe-pbar" data-idx="${i}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${fill}" opacity="0.88" style="cursor:pointer;"/>
                ${showLabel ? `<text x="${(x + barW / 2).toFixed(1)}" y="${h - 10}" text-anchor="middle" font-size="10" fill="var(--apple-chart-text-dim)">${escHtml(shortLbl)}</text>` : ''}
            `;
        }).join('');

        container.innerHTML = `
            <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;">
                ${yTicks}
                ${bars}
            </svg>
            <div class="pe-chart-tooltip" id="pePeriodicTooltip"></div>
        `;

        const tt = container.querySelector('#pePeriodicTooltip');
        container.querySelectorAll('.pe-pbar').forEach((bar) => {
            bar.addEventListener('mouseenter', () => {
                const r = rows[Number(bar.dataset.idx)];
                if (!r || !tt) return;
                bar.setAttribute('opacity', '1');
                tt.innerHTML = `
                    <div class="pe-tt-date">${escHtml(r.period)}</div>
                    <div class="pe-tt-row"><span class="pe-tt-label">${escHtml(tr('ttPeriodRet'))}</span><span class="${pnlClass(r.return_pct)}">${r.return_pct > 0 ? '+' : ''}${fmtNum(r.return_pct)}%</span></div>
                    <div class="pe-tt-row"><span class="pe-tt-label">${escHtml(tr('ttPeriodPnl'))}</span><span class="${pnlClass(r.pnl)}">${escHtml(fmtMoney(r.pnl, cur, true, 2))}</span></div>
                `;
                tt.style.display = 'block';
                tt.style.right = '10px';
                tt.style.top = '8px';
            });
            bar.addEventListener('mouseleave', () => {
                bar.setAttribute('opacity', '0.88');
                if (tt) tt.style.display = 'none';
            });
        });
    }

    function renderAllocationAndContrib(result) {
        const allocWrap = document.getElementById('peAllocationWrap');
        const contribWrap = document.getElementById('peContribWrap');
        const fxPill = document.getElementById('peFxSummaryPill');
        const cur = result.summary.base_currency;

        if (allocWrap) {
            const items = (result.allocation && result.allocation[_allocDim]) || [];
            if (!items.length) {
                allocWrap.innerHTML = `<div style="font-size:12px;color:var(--apple-text-tertiary);">${escHtml(tr('allClosedEmpty'))}</div>`;
            } else {
                const segs = items.map((it, i) => {
                    const label = _allocDim === 'by_market' ? typeLabel(it.key) : it.key;
                    return `<div class="pe-alloc-seg" style="width:${it.weight_pct}%;background:${ALLOC_COLORS[i % ALLOC_COLORS.length]};" title="${escHtml(label)} ${fmtNum(it.weight_pct, 1)}%"></div>`;
                }).join('');
                const legends = items.map((it, i) => {
                    const label = _allocDim === 'by_market' ? typeLabel(it.key) : it.key;
                    return `<span class="pe-alloc-item"><span class="pe-alloc-swatch" style="background:${ALLOC_COLORS[i % ALLOC_COLORS.length]};"></span><strong>${escHtml(label)}</strong> ${fmtNum(it.weight_pct, 1)}%${_privacyMode ? '' : ` (${fmtNum(it.value, 0)} ${escHtml(cur)})`}</span>`;
                }).join('');
                allocWrap.innerHTML = `<div class="pe-alloc-bar">${segs}</div><div class="pe-alloc-legend">${legends}</div>`;
            }
        }

        if (fxPill) {
            const p = result.summary.price_pnl || 0;
            const f = result.summary.fx_pnl || 0;
            fxPill.innerHTML = _privacyMode
                ? escHtml(tr('privacyMasked'))
                : `${escHtml(tr('colPricePnl'))} <span class="${pnlClass(p)}">${p >= 0 ? '+' : ''}${fmtNum(p, 0)}</span> · ${escHtml(tr('colFxPnl'))} <span class="${pnlClass(f)}">${f >= 0 ? '+' : ''}${fmtNum(f, 0)}</span> ${escHtml(cur)}`;
        }

        if (contribWrap) {
            const sorted = (result.holdings || []).slice().sort((a, b) => b.total_pnl_base - a.total_pnl_base);
            const maxAbs = Math.max(1, ...sorted.map((h) => Math.abs(h.total_pnl_base)));
            contribWrap.innerHTML = sorted.map((h) => {
                const pctW = Math.max(4, Math.min(100, (Math.abs(h.total_pnl_base) / maxAbs) * 100));
                const color = h.total_pnl_base >= 0 ? 'var(--data-positive, #30d158)' : 'var(--data-negative, #ff453a)';
                const valTxt = _privacyMode
                    ? `${h.return_pct > 0 ? '+' : ''}${fmtNum(h.return_pct, 1)}%`
                    : `${h.total_pnl_base > 0 ? '+' : ''}${fmtNum(h.total_pnl_base, 0)} ${cur}`;
                return `
                    <div class="pe-contrib-row">
                        <span class="pe-contrib-sym" title="${escHtml(h.name || h.symbol)}">${escHtml(h.symbol)}</span>
                        <div class="pe-contrib-track"><div class="pe-contrib-fill" style="width:${pctW.toFixed(1)}%;background:${color};"></div></div>
                        <span class="pe-contrib-val ${pnlClass(h.total_pnl_base)}">${escHtml(valTxt)}</span>
                    </div>
                `;
            }).join('');
        }
    }

    function renderHoldings(holdings, baseCurrency) {
        const tbody = document.getElementById('peHoldingsBody');
        const countEl = document.getElementById('peHoldingsCount');
        if (!tbody) return;
        const activeCount = holdings.filter((h) => !h.is_closed).length;
        const closedCount = holdings.length - activeCount;
        if (countEl) {
            countEl.textContent = closedCount > 0
                ? tr('holdingsCountMixed', { active: activeCount, closed: closedCount })
                : tr('holdingsCountActive', { n: holdings.length });
        }

        tbody.innerHTML = holdings.map((h) => {
            const totalCls = pnlClass(h.total_pnl_base);
            const priceCls = pnlClass(h.price_pnl_base);
            const fxCls = pnlClass(h.fx_pnl_base);
            const realCls = pnlClass(h.realized_pnl_base);
            const sign = h.total_pnl_base > 0 ? '+' : '';
            const nameSub = h.name && h.name !== h.symbol
                ? `<div style="font-size:11px;color:var(--apple-text-tertiary);">${escHtml(h.name)}</div>`
                : '';
            const closedBadge = h.is_closed ? `<span class="pe-badge-closed">${escHtml(tr('closedBadge'))}</span>` : '';

            return `
                <tr>
                    <td><strong>${escHtml(h.symbol)}</strong>${closedBadge}${nameSub}</td>
                    <td>${escHtml(typeLabel(h.asset_type))}</td>
                    <td>
                        <div class="pe-weight-cell">
                            <div class="pe-weight-track"><div class="pe-weight-fill" style="width:${Math.min(100, Math.max(0, h.weight_pct || 0))}%;"></div></div>
                            <span>${fmtNum(h.weight_pct || 0, 1)}%</span>
                        </div>
                    </td>
                    <td>${h.is_closed ? '0' : (_privacyMode ? '***' : fmtNum(h.quantity, 4))}</td>
                    <td>${fmtNum(h.current_price, 2)} ${escHtml(h.currency)}</td>
                    <td>${escHtml(fmtMoney(h.current_value_base, baseCurrency, false, 2))}</td>
                    <td class="${priceCls}">${escHtml(fmtMoney(h.price_pnl_base, '', true, 2))}</td>
                    <td class="${fxCls}">${escHtml(fmtMoney(h.fx_pnl_base, '', true, 2))}</td>
                    <td class="${realCls}">${escHtml(fmtMoney(h.realized_pnl_base, '', true, 2))}</td>
                    <td class="${totalCls}" style="font-weight:600;">${escHtml(fmtMoney(h.total_pnl_base, '', true, 2))}</td>
                    <td class="${totalCls}" style="font-weight:600;">${sign}${fmtNum(h.return_pct, 2)}%</td>
                </tr>
            `;
        }).join('');
    }

    function renderLedger(trades, baseCurrency) {
        const tbody = document.getElementById('peLedgerBody');
        const countEl = document.getElementById('peTradesCount');
        if (!tbody) return;
        if (countEl) countEl.textContent = tr('ledgerCount', { n: trades.length });

        const srcLabel = (src) => {
            if (src === 'custom') return tr('srcCustom');
            if (src === 'auto_close') return tr('srcAutoClose');
            return tr('srcClose');
        };

        tbody.innerHTML = trades.map((t) => `
            <tr>
                <td>${escHtml(t.date)}</td>
                <td><strong>${escHtml(t.symbol)}</strong>${t.name && t.name !== t.symbol ? ` <span style="color:var(--apple-text-tertiary);font-size:11px;">${escHtml(t.name)}</span>` : ''}</td>
                <td><span class="pe-badge-side ${t.side === 'buy' ? 'is-buy' : 'is-sell'}">${escHtml(t.side === 'buy' ? tr('sideBuy') : (t.price_source === 'auto_close' ? tr('sideAutoClose') : tr('sideSell')))}</span></td>
                <td>${_privacyMode ? '***' : fmtNum(t.quantity, 4)}</td>
                <td>${fmtNum(t.price, 2)} ${escHtml(t.currency)}</td>
                <td>${escHtml(srcLabel(t.price_source))}</td>
                <td>${fmtNum(t.fx_rate, 4)}</td>
                <td>${escHtml(fmtMoney(t.amount_base, baseCurrency, false, 2))}</td>
            </tr>
        `).join('');
    }

    function renderAllResults(data) {
        if (!data) return;
        renderWarnings(data.warnings || []);
        renderSummary(data.summary);
        renderChart(data);
        renderPeriodicChart(data);
        renderAllocationAndContrib(data);
        renderHoldings(data.holdings, data.summary.base_currency);
        renderLedger(data.trades || [], data.summary.base_currency);
    }

    function exportShareCardPng() {
        if (!_lastResult) {
            showError(tr('errNeedEvalForCard'));
            return;
        }
        const s = _lastResult.summary;
        const chart = _lastResult.chart;
        const holdings = _lastResult.holdings || [];
        const customName = (document.getElementById('pePortfolioName')?.value || '').trim();
        const title = customName || buildDefaultPortfolioName(readRawRows());

        const W = 1200;
        const H = 720;
        const canvas = document.createElement('canvas');
        canvas.width = W * 2;
        canvas.height = H * 2;
        const ctx = canvas.getContext('2d');
        ctx.scale(2, 2);

        const bg = ctx.createLinearGradient(0, 0, W, H);
        bg.addColorStop(0, '#0b0c10');
        bg.addColorStop(1, '#16181f');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, W, H);

        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(28, 28, W - 56, H - 56, 22);
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 28px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(title, 60, 86);

        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.font = '400 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(
            tr('cardSub', {
                start: s.start_date,
                end: s.end_date,
                cur: s.base_currency,
                privacy: _privacyMode ? tr('cardPrivacyTag') : ''
            }),
            60,
            114
        );

        ctx.fillStyle = '#2997ff';
        ctx.font = '700 18px Georgia, serif';
        ctx.textAlign = 'right';
        ctx.fillText('GlobalAssetHistory', W - 60, 84);
        ctx.textAlign = 'left';

        const retPositive = s.total_return_pct >= 0;
        const metrics = [
            { label: tr('sumTotalRet'), val: `${s.total_return_pct > 0 ? '+' : ''}${fmtNum(s.total_return_pct)}%`, color: retPositive ? '#30d158' : '#ff453a' },
            { label: tr('ttTwr'), val: `${s.twr_return_pct > 0 ? '+' : ''}${fmtNum(s.twr_return_pct)}%`, color: s.twr_return_pct >= 0 ? '#5ac8fa' : '#ff453a' },
            { label: tr('sumXirr'), val: s.xirr_pct == null ? '--' : `${s.xirr_pct > 0 ? '+' : ''}${fmtNum(s.xirr_pct)}%`, color: (s.xirr_pct || 0) >= 0 ? '#30d158' : '#ff453a' },
            { label: tr('sumMaxDd'), val: `${fmtNum(s.max_drawdown_pct)}%`, color: '#ff453a' },
            s.benchmark_symbol && s.alpha_pct != null
                ? { label: tr('sumAlpha', { sym: s.benchmark_symbol }), val: `${s.alpha_pct > 0 ? '+' : ''}${fmtNum(s.alpha_pct)}%`, color: s.alpha_pct >= 0 ? '#ff9f0a' : '#ff453a' }
                : { label: tr('sumTotalPnl'), val: fmtMoney(s.total_pnl, s.base_currency, true, 0), color: s.total_pnl >= 0 ? '#30d158' : '#ff453a' }
        ];

        const boxW = (W - 120 - (metrics.length - 1) * 14) / metrics.length;
        metrics.forEach((m, i) => {
            const x = 60 + i * (boxW + 14);
            ctx.fillStyle = 'rgba(255,255,255,0.045)';
            ctx.beginPath();
            ctx.roundRect(x, 140, boxW, 92, 14);
            ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,0.55)';
            ctx.font = '500 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
            ctx.fillText(m.label, x + 16, 168);
            ctx.fillStyle = m.color;
            ctx.font = '700 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
            ctx.fillText(m.val, x + 16, 208);
        });

        const cx = 60, cy = 260, cw = W - 120, ch = 270;
        ctx.fillStyle = 'rgba(255,255,255,0.03)';
        ctx.beginPath();
        ctx.roundRect(cx, cy, cw, ch, 16);
        ctx.fill();

        const twrArr = chart.twr_pct_series || chart.return_pct_series || [];
        const benchArr = chart.benchmark_pct_series || null;
        if (twrArr.length > 1) {
            let vals = twrArr.concat([0]);
            if (benchArr) vals = vals.concat(benchArr);
            const minV = Math.min(...vals);
            const maxV = Math.max(...vals);
            const span = (maxV - minV) || 1;
            const padX = 28, padY = 28;
            const xAt = (i) => cx + padX + (i / (twrArr.length - 1)) * (cw - padX * 2);
            const yAt = (v) => cy + ch - padY - ((v - minV) / span) * (ch - padY * 2);

            ctx.strokeStyle = 'rgba(255,255,255,0.14)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(cx + padX, yAt(0));
            ctx.lineTo(cx + cw - padX, yAt(0));
            ctx.stroke();
            ctx.setLineDash([]);

            if (benchArr) {
                ctx.strokeStyle = '#ff9f0a';
                ctx.lineWidth = 2;
                ctx.beginPath();
                benchArr.forEach((v, i) => {
                    if (i === 0) ctx.moveTo(xAt(i), yAt(v));
                    else ctx.lineTo(xAt(i), yAt(v));
                });
                ctx.stroke();
            }

            ctx.strokeStyle = '#5ac8fa';
            ctx.lineWidth = 3;
            ctx.beginPath();
            twrArr.forEach((v, i) => {
                if (i === 0) ctx.moveTo(xAt(i), yAt(v));
                else ctx.lineTo(xAt(i), yAt(v));
            });
            ctx.stroke();
        }

        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(tr('cardCoreHoldings'), 60, 566);

        let hx = 60;
        holdings.slice(0, 6).forEach((h) => {
            const suffix = h.is_closed
                ? ` (${tr('closedBadge')})`
                : ` · ${tr('cardWeight', { pct: fmtNum(h.weight_pct, 0) })}`;
            const label = `${h.symbol}  ${h.return_pct > 0 ? '+' : ''}${fmtNum(h.return_pct, 1)}%${suffix}`;
            ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
            const tw = ctx.measureText(label).width + 26;
            if (hx + tw > W - 60) return;
            ctx.fillStyle = 'rgba(255,255,255,0.06)';
            ctx.beginPath();
            ctx.roundRect(hx, 582, tw, 34, 17);
            ctx.fill();
            ctx.fillStyle = h.return_pct >= 0 ? '#30d158' : '#ff453a';
            ctx.fillText(label, hx + 13, 604);
            hx += tw + 10;
        });

        ctx.fillStyle = 'rgba(255,255,255,0.38)';
        ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(tr('cardFooter'), 60, H - 50);

        const a = document.createElement('a');
        a.href = canvas.toDataURL('image/png');
        a.download = `portfolio-card-${s.end_date || 'eval'}.png`;
        a.click();
        flashStatus(_privacyMode ? tr('statusCardMasked') : tr('statusCardExported'));
    }

    async function runEvaluation() {
        const statusEl = document.getElementById('peStatusMsg');
        const resultsEl = document.getElementById('peResultsSection');
        const evalBtn = document.getElementById('peEvaluateBtn');
        const baseCurrency = document.getElementById('peBaseCurrency')?.value || 'CNY';
        const benchmark = document.getElementById('peBenchmark')?.value || '';
        const trades = collectTrades();

        showError('');
        if (!trades.length) {
            showError(tr('errEmptyTrades'));
            return;
        }

        saveLocalState();
        if (statusEl) statusEl.textContent = tr('statusEvaluating');
        if (evalBtn) evalBtn.disabled = true;

        try {
            const payload = { base_currency: baseCurrency, trades };
            if (benchmark) payload.benchmark = benchmark;

            const resp = await fetch('/api/price-change/portfolio-evaluate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await resp.json();
            if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);

            _lastResult = data;
            if (statusEl) statusEl.textContent = '';
            if (resultsEl) resultsEl.style.display = 'flex';
            renderAllResults(data);
            upsertSavedPortfolio(data.summary);
        } catch (err) {
            if (statusEl) statusEl.textContent = '';
            showError(tr('errEvalFailed', { msg: err.message }));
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

        const urlParams = new URLSearchParams(window.location.search);
        const shared = decodeShareState(urlParams.get('pe'));
        const saved = shared || loadLocalState();

        if (saved) {
            const curSel = document.getElementById('peBaseCurrency');
            const benchSel = document.getElementById('peBenchmark');
            const nameInput = document.getElementById('pePortfolioName');
            if (curSel && saved.base_currency) curSel.value = saved.base_currency;
            if (benchSel && saved.benchmark != null) benchSel.value = saved.benchmark;
            if (nameInput && saved.name != null) nameInput.value = saved.name;
            populateRows(saved.rows);
        } else {
            populateRows(SAMPLE_TRADES);
        }
        renderSavedPortfolios();

        document.getElementById('peBaseCurrency')?.addEventListener('change', saveLocalState);
        document.getElementById('peBenchmark')?.addEventListener('change', () => {
            saveLocalState();
            if (_lastResult) runEvaluation();
        });
        document.getElementById('pePortfolioName')?.addEventListener('input', saveLocalState);

        document.getElementById('pePrivacyMode')?.addEventListener('change', (e) => {
            _privacyMode = Boolean(e.target.checked);
            if (_lastResult) renderAllResults(_lastResult);
        });

        document.getElementById('peSavePresetBtn')?.addEventListener('click', () => {
            const rows = readRawRows().filter((r) => r.symbol);
            if (!rows.length) {
                showError(tr('errNeedTradesToSave'));
                return;
            }
            showError('');
            upsertSavedPortfolio(_lastResult ? _lastResult.summary : null);
            flashStatus(tr('statusSaved'));
        });

        document.getElementById('peShareLinkBtn')?.addEventListener('click', async () => {
            const rows = readRawRows().filter((r) => r.symbol);
            if (!rows.length) {
                showError(tr('errNeedTradesToShare'));
                return;
            }
            const encoded = encodeShareState();
            const url = new URL(window.location.href);
            url.searchParams.set('pe', encoded);
            window.history.replaceState(null, '', url.toString());
            try {
                await navigator.clipboard.writeText(url.toString());
                flashStatus(tr('statusLinkCopied'));
            } catch (_) {
                flashStatus(tr('statusLinkUpdated'));
            }
        });

        document.getElementById('peExportCardBtn')?.addEventListener('click', exportShareCardPng);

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
                benchmark: document.getElementById('peBenchmark')?.value || '',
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
                if (!rows.length) throw new Error(tr('errNoTradesInFile'));
                if (parsed.base_currency) {
                    const curSel = document.getElementById('peBaseCurrency');
                    if (curSel) curSel.value = parsed.base_currency;
                }
                if (parsed.benchmark != null) {
                    const benchSel = document.getElementById('peBenchmark');
                    if (benchSel) benchSel.value = parsed.benchmark;
                }
                if (parsed.name != null) {
                    const nameInput = document.getElementById('pePortfolioName');
                    if (nameInput) nameInput.value = parsed.name;
                }
                populateRows(rows);
                saveLocalState();
                showError('');
            } catch (err) {
                showError(tr('errImportFailed', { msg: err.message }));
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

        document.getElementById('peRangeTabs')?.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-pe-range]');
            if (!btn) return;
            _chartRange = btn.dataset.peRange || 'all';
            document.querySelectorAll('#peRangeTabs .pe-range-btn').forEach((b) => {
                b.classList.toggle('active', b === btn);
            });
            if (_lastResult) renderChart(_lastResult);
        });

        document.getElementById('pePeriodicGranTabs')?.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-pe-gran]');
            if (!btn) return;
            _periodicGran = btn.dataset.peGran || 'monthly';
            document.querySelectorAll('#pePeriodicGranTabs .pe-mini-tab').forEach((b) => b.classList.toggle('active', b === btn));
            if (_lastResult) renderPeriodicChart(_lastResult);
        });

        document.getElementById('pePeriodicMetricTabs')?.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-pe-pmetric]');
            if (!btn) return;
            _periodicMetric = btn.dataset.pePmetric || 'return_pct';
            document.querySelectorAll('#pePeriodicMetricTabs .pe-mini-tab').forEach((b) => b.classList.toggle('active', b === btn));
            if (_lastResult) renderPeriodicChart(_lastResult);
        });

        document.getElementById('peAllocDimTabs')?.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-pe-alloc]');
            if (!btn) return;
            _allocDim = btn.dataset.peAlloc || 'by_market';
            document.querySelectorAll('#peAllocDimTabs .pe-mini-tab').forEach((b) => b.classList.toggle('active', b === btn));
            if (_lastResult) renderAllocationAndContrib(_lastResult);
        });

        document.getElementById('peEvaluateBtn')?.addEventListener('click', runEvaluation);

        window.addEventListener('langchange', () => {
            populateRows(readRawRows());
            renderSavedPortfolios();
            if (_lastResult) renderAllResults(_lastResult);
        });

        if (shared) {
            runEvaluation();
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initPortfolioEval);
    } else {
        initPortfolioEval();
    }
})();
