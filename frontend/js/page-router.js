        // Settings toggles / dropdown logic lives in /js/site-settings.js (shared
        // with the standalone ETF market page). Page-local routing starts here.

        // ─── Tab Routing (URL-based) ───
        (function() {
            function _pathWithLang(path) {
                var lang = (typeof __lang === 'function') ? __lang() : 'zh-CN';
                return '/' + (lang === 'zh-CN' ? 'zh' : lang) + path;
            }
            function _stripLang(path) {
                var m = path.match(/^\/(en|zh-TW|zh)(\/.*)?$/);
                return m ? (m[2] || '/') : path;
            }

            var PATH_TO_TAB = {
                '/': 'heatmap',
                '/yearly': 'yearly',
                '/detail': 'detail',
                '/stock-compare': 'stock-compare',
                '/download': 'download',
                '/backtest': 'backtest',
                '/tools/qqq-return-calculator': 'backtest',
                '/crash': 'crash',
                '/etf': 'etf',
                '/etf/nasdaq100': 'etf',
                '/etf/sp500': 'etf',
                '/etf/global_others': 'etf',
                '/qdii-funds': 'qdii-funds',
                '/vix': 'vix',
                '/exchange-loss': 'exchange-loss',
                '/knowledge': 'knowledge',
                '/knowledge/how-to-buy': 'knowledge',
                '/knowledge/how-to-buy-us-stocks': 'knowledge',
                '/knowledge/value-investing': 'knowledge',
                '/knowledge/what-is-value-investing': 'knowledge',
                '/knowledge/etf-intro': 'knowledge',
                '/knowledge/core-etf-guide': 'knowledge',
                '/knowledge/nasdaq-etf': 'knowledge',
                '/knowledge/nasdaq-etf-guide': 'knowledge',
                '/knowledge/event-myth': 'knowledge',
                '/knowledge/market-data-myths': 'knowledge',
                '/knowledge/vix-vxn-investing-signal': 'vix',
                '/knowledge/terms': 'knowledge',
                '/knowledge/financial-terms': 'knowledge',
                '/knowledge/svol-volatility-premium-etf': 'knowledge',
                '/knowledge/china-sp-500-equivalent': 'knowledge',
                '/knowledge/spy-volatility-history': 'knowledge',
                '/us-etf/dram': 'knowledge',
                '/us-etf/qqqm': 'knowledge',
                '/us-etf/tqqq/historical-prices': 'knowledge',
                '/wishes': 'wishes',
                '/heatmap': 'heatmap',
                '/settings': 'yearly'
            };
            var TAB_TO_PATH = {
                'heatmap': '/heatmap',
                'yearly': '/yearly',
                'detail': '/detail',
                'stock-compare': '/stock-compare',
                'download': '/download',
                'backtest': '/backtest',
                'crash': '/crash',
                'etf': '/etf',
                'qdii-funds': '/qdii-funds',
                'vix': '/vix',
                'exchange-loss': '/exchange-loss',
                'knowledge': '/knowledge/how-to-buy-us-stocks',
                'wishes': '/wishes'
            };

            // ETF sub-tab path mapping (nasdaq100 / sp500 / global_others)
            var ETF_SUB_PATH = {
                'nasdaq100': '/etf/nasdaq100',
                'sp500': '/etf/sp500',
                'global_others': '/etf/global_others'
            };

            // Knowledge sub-tab path mapping
            var KB_SUB_PATH = {
                'how-to-buy': '/knowledge/how-to-buy-us-stocks',
                'value-investing': '/knowledge/value-investing',
                'etf-intro': '/knowledge/core-etf-guide',
                'nasdaq-etf': '/knowledge/nasdaq-etf-guide',
                'event-myth': '/knowledge/market-data-myths',
                'terms': '/knowledge/financial-terms',
                'svol': '/knowledge/svol-volatility-premium-etf',
                'china-sp500': '/knowledge/china-sp-500-equivalent',
                'spy-volatility': '/knowledge/spy-volatility-history',
                'dram': '/us-etf/dram',
                'qqqm': '/us-etf/qqqm',
                'tqqq-csv': '/us-etf/tqqq/historical-prices'
            };
            var KB_PATH_ALIASES = {
                '/knowledge/how-to-buy': 'how-to-buy',
                '/knowledge/how-to-buy-us-stocks': 'how-to-buy',
                '/knowledge/value-investing': 'value-investing',
                '/knowledge/what-is-value-investing': 'value-investing',
                '/knowledge/etf-intro': 'etf-intro',
                '/knowledge/core-etf-guide': 'etf-intro',
                '/knowledge/nasdaq-etf': 'nasdaq-etf',
                '/knowledge/nasdaq-etf-guide': 'nasdaq-etf',
                '/knowledge/event-myth': 'event-myth',
                '/knowledge/market-data-myths': 'event-myth',
                '/knowledge/terms': 'terms',
                '/knowledge/financial-terms': 'terms',
                '/knowledge/svol-volatility-premium-etf': 'svol',
                '/knowledge/china-sp-500-equivalent': 'china-sp500',
                '/knowledge/spy-volatility-history': 'spy-volatility',
                '/us-etf/dram': 'dram',
                '/us-etf/qqqm': 'qqqm',
                '/us-etf/tqqq/historical-prices': 'tqqq-csv'
            };
            var KB_SEO = {
                'how-to-buy': {
                    titleKey: 'seo.knowledgeHowToBuyTitle',
                    descKey: 'seo.knowledgeHowToBuyDescription',
                    canonical: '/knowledge/how-to-buy-us-stocks'
                },
                'value-investing': {
                    titleKey: 'seo.knowledgeValueInvestingTitle',
                    descKey: 'seo.knowledgeValueInvestingDescription',
                    canonical: '/knowledge/value-investing'
                },
                'etf-intro': {
                    titleKey: 'seo.knowledgeEtfIntroTitle',
                    descKey: 'seo.knowledgeEtfIntroDescription',
                    canonical: '/knowledge/core-etf-guide'
                },
                'nasdaq-etf': {
                    titleKey: 'seo.knowledgeNasdaqEtfTitle',
                    descKey: 'seo.knowledgeNasdaqEtfDescription',
                    canonical: '/knowledge/nasdaq-etf-guide'
                },
                'event-myth': {
                    titleKey: 'seo.knowledgeEventMythTitle',
                    descKey: 'seo.knowledgeEventMythDescription',
                    canonical: '/knowledge/market-data-myths'
                },
                'terms': {
                    titleKey: 'seo.knowledgeTermsTitle',
                    descKey: 'seo.knowledgeTermsDescription',
                    canonical: '/knowledge/financial-terms'
                },
                'svol': {
                    titleKey: 'seo.knowledgeSvolTitle',
                    descKey: 'seo.knowledgeSvolDescription',
                    canonical: '/knowledge/svol-volatility-premium-etf'
                },
                'china-sp500': {
                    titleKey: 'seo.knowledgeChinaSp500Title',
                    descKey: 'seo.knowledgeChinaSp500Description',
                    canonical: '/knowledge/china-sp-500-equivalent'
                },
                'spy-volatility': {
                    titleKey: 'seo.knowledgeSpyVolatilityTitle',
                    descKey: 'seo.knowledgeSpyVolatilityDescription',
                    canonical: '/knowledge/spy-volatility-history'
                },
                'dram': {
                    titleKey: 'seo.knowledgeDramTitle',
                    descKey: 'seo.knowledgeDramDescription',
                    canonical: '/us-etf/dram'
                },
                'qqqm': {
                    titleKey: 'seo.knowledgeQqqmTitle',
                    descKey: 'seo.knowledgeQqqmDescription',
                    canonical: '/us-etf/qqqm'
                },
                'tqqq-csv': {
                    titleKey: 'seo.knowledgeTqqqCsvTitle',
                    descKey: 'seo.knowledgeTqqqCsvDescription',
                    canonical: '/us-etf/tqqq/historical-prices'
                }
            };

            function getKnowledgePanel(sub) {
                var lang = (typeof __lang === 'function') ? __lang() : 'zh-CN';
                if (lang === 'en') {
                    var enPanel = document.getElementById('kb-' + sub + '-en');
                    if (enPanel) return enPanel;
                }
                return document.getElementById('kb-' + sub);
            }

            function showKnowledgeSub(sub) {
                document.querySelectorAll('#kbSubTabs .transfer-tab').forEach(function(b) { b.classList.remove('active'); });
                var btn = document.querySelector('#kbSubTabs .transfer-tab[data-kb-tab="' + sub + '"]');
                if (btn) {
                    btn.classList.add('active');
                    // Keep deep-linked tools visible without scrolling the document vertically.
                    var bar = btn.closest('.tab-bar');
                    if (bar && bar.scrollWidth > bar.clientWidth) {
                        var box = btn.getBoundingClientRect();
                        var bounds = bar.getBoundingClientRect();
                        if (box.left < bounds.left || box.right > bounds.right) {
                            bar.scrollLeft += box.left - bounds.left - (bounds.width - box.width) / 2;
                        }
                    }
                }
                document.querySelectorAll('#tab-knowledge .kb-sub-panel').forEach(function(p) { p.style.display = 'none'; });
                var panel = getKnowledgePanel(sub);
                if (panel) panel.style.display = 'block';
                if (sub === 'tqqq-csv' && typeof window.__GAH_ACTIVATE_TQQQ_TOOL__ === 'function') {
                    window.__GAH_ACTIVATE_TQQQ_TOOL__();
                }
            }
            var TAB_SEO = {
                'heatmap': {
                    titleKey: 'seo.indexTitle',
                    descKey: 'seo.indexDescription',
                    canonical: '/'
                },
                'yearly': {
                    titleKey: 'seo.yearlyTitle',
                    descKey: 'seo.yearlyDescription',
                    canonical: '/yearly'
                },
                'detail': {
                    titleKey: 'seo.detailTitle',
                    descKey: 'seo.detailDescription',
                    canonical: '/detail'
                },
                'stock-compare': {
                    titleKey: 'seo.stockCompareTitle',
                    descKey: 'seo.stockCompareDescription',
                    canonical: '/stock-compare'
                },
                'download': {
                    titleKey: 'seo.downloadTitle',
                    descKey: 'seo.downloadDescription',
                    canonical: '/download'
                },
                'backtest': {
                    titleKey: 'seo.backtestTitle',
                    descKey: 'seo.backtestDescription',
                    canonical: '/backtest'
                },
                'crash': {
                    titleKey: 'seo.crashTitle',
                    descKey: 'seo.crashDescription',
                    canonical: '/crash'
                },
                'etf': {
                    titleKey: 'seo.etfTitle',
                    descKey: 'seo.etfDescription',
                    canonical: '/etf',
                    noindex: true
                },
                'qdii-funds': {
                    titleKey: 'seo.qdiiTitle',
                    descKey: 'seo.qdiiDescription',
                    canonical: '/qdii-funds'
                },
                'vix': {
                    titleKey: 'seo.vixTitle',
                    descKey: 'seo.vixDescription',
                    canonical: '/vix'
                },
                'exchange-loss': {
                    titleKey: 'seo.exchangeLossTitle',
                    descKey: 'seo.exchangeLossDescription',
                    canonical: '/exchange-loss'
                },
                'knowledge': {
                    titleKey: 'seo.knowledgeTitle',
                    descKey: 'seo.knowledgeDescription',
                    canonical: '/knowledge',
                    noindex: true
                },
                'wishes': {
                    titleKey: 'seo.wishesTitle',
                    descKey: 'seo.knowledgeDescription',
                    canonical: '/wishes',
                    noindex: true
                }
            };

            function setMeta(name, value) {
                var el = document.querySelector('meta[name="' + name + '"]');
                if (!el) {
                    el = document.createElement('meta');
                    el.setAttribute('name', name);
                    document.head.appendChild(el);
                }
                el.setAttribute('content', value);
            }

            function setPropertyMeta(property, value) {
                var el = document.querySelector('meta[property="' + property + '"]');
                if (!el) {
                    el = document.createElement('meta');
                    el.setAttribute('property', property);
                    document.head.appendChild(el);
                }
                el.setAttribute('content', value);
            }

            function _langUrlPrefix() {
                var lang = (typeof __lang === 'function') ? __lang() : 'zh-CN';
                if (lang === 'en') return '/en';
                if (lang === 'zh-TW') return '/zh-TW';
                return '/zh';
            }

            function updateSeo(tabName) {
                if (document.documentElement.dataset.routeFocused === 'true') return;
                var seo = TAB_SEO[tabName] || TAB_SEO.yearly;
                var currentPath = _stripLang(location.pathname);
                if (tabName === 'backtest' && currentPath === '/tools/qqq-return-calculator') {
                    seo = {
                        titleKey: 'seo.qqqCalculatorTitle',
                        descKey: 'seo.qqqCalculatorDescription',
                        canonical: '/tools/qqq-return-calculator'
                    };
                }
                if (tabName === 'knowledge') {
                    var kbSub = kbSubFromPath(currentPath);
                    if (kbSub && KB_SEO[kbSub]) seo = KB_SEO[kbSub];
                    if ((typeof __lang === 'function') && __lang() === 'en' && !document.getElementById('kb-' + kbSub + '-en')) {
                        seo = Object.assign({}, seo, { noindex: true });
                    }
                }
                if (tabName === 'vix' && currentPath === '/knowledge/vix-vxn-investing-signal') {
                    seo = {
                        titleKey: 'seo.knowledgeVixVxnStudyTitle',
                        descKey: 'seo.knowledgeVixVxnStudyDescription',
                        canonical: '/knowledge/vix-vxn-investing-signal',
                        article: true
                    };
                }
                var path = seo.canonical || TAB_TO_PATH[tabName] || '/';
                var baseUrl = (window.__GAH_SITE_BASE_URL__ || '').replace(/\/$/, '');
                var prefix = _langUrlPrefix();
                var url = baseUrl + prefix + path;
                var title = (typeof __ === 'function') ? __(seo.titleKey) : '';
                var desc = (typeof __ === 'function') ? __(seo.descKey) : '';
                document.title = title || document.title;
                setMeta('description', desc);
                setMeta('robots', seo.noindex ? 'noindex,follow' : 'index,follow');
                setPropertyMeta('og:title', title);
                setPropertyMeta('og:description', desc);
                setPropertyMeta('og:url', url);
                setPropertyMeta('og:type', (seo.article || (tabName === 'knowledge' && !seo.noindex)) ? 'article' : 'website');
                setPropertyMeta('og:image', baseUrl + '/doc/screenshot/yearly-chart.png');
                setMeta('twitter:title', title);
                setMeta('twitter:description', desc);
                setMeta('twitter:image', baseUrl + '/doc/screenshot/yearly-chart.png');
                var canonical = document.querySelector('link[rel="canonical"]');
                if (!canonical) {
                    canonical = document.createElement('link');
                    canonical.rel = 'canonical';
                    document.head.appendChild(canonical);
                }
                canonical.href = url;
                // Update hreflang links for the current path
                var hreflangs = document.querySelectorAll('link[rel="alternate"][hreflang]');
                for (var i = 0; i < hreflangs.length; i++) {
                    var hl = hreflangs[i];
                    var lang = hl.getAttribute('hreflang');
                    if (lang === 'zh-CN') hl.href = baseUrl + '/zh' + path;
                    else if (lang === 'zh-TW') hl.href = baseUrl + '/zh-TW' + path;
                    else if (lang === 'en') hl.href = baseUrl + '/en' + path;
                    else if (lang === 'x-default') hl.href = baseUrl + '/zh' + path;
                }
            }

            window.__GAH_UPDATE_SEO__ = updateSeo;

            function tabFromPath(path) {
                return PATH_TO_TAB[_stripLang(path)] || null;
            }

            function etfSubFromPath(path) {
                if (path.indexOf('/etf/') === 0) {
                    var sub = path.split('/')[2];
                    if (ETF_SUB_PATH[sub]) return sub;
                }
                return null;
            }

            function kbSubFromPath(path) {
                if (path === '/knowledge') return 'how-to-buy';
                return KB_PATH_ALIASES[path] || null;
            }

            function activateTab(tabName, updateUrl) {
                var currentBtn = document.querySelector('.tab-btn.active');
                var currentTab = currentBtn ? currentBtn.dataset.tab : null;
                var isSameTab = currentTab === tabName;

                document.querySelectorAll('.tab-btn').forEach(function(b) { b.classList.remove('active'); });
                document.querySelectorAll('.tab-panel').forEach(function(p) { p.classList.remove('active'); });

                var btn = document.querySelector('.tab-btn[data-tab="' + tabName + '"]');
                if (btn) {
                    btn.classList.add('active');
                    // Keep deep-linked tools visible without scrolling the document vertically.
                    var bar = btn.closest('.tab-bar');
                    if (bar && bar.scrollWidth > bar.clientWidth) {
                        var box = btn.getBoundingClientRect();
                        var bounds = bar.getBoundingClientRect();
                        if (box.left < bounds.left || box.right > bounds.right) {
                            bar.scrollLeft += box.left - bounds.left - (bounds.width - box.width) / 2;
                        }
                    }
                }

                var panel = document.getElementById('tab-' + tabName);
                if (panel) panel.classList.add('active');
                updateSeo(tabName);

                // ETF tab: re-render current state on activation so the table
                // never shows a stale "加载中..." while quotes load in the background.
                if (tabName === 'etf' && typeof window._etfActivate === 'function') {
                    window._etfActivate();
                }
                if (tabName === 'qdii-funds' && typeof window._qdiiFundsActivate === 'function') {
                    window._qdiiFundsActivate();
                }
                if (tabName === 'stock-compare' && typeof window._stockCompareActivate === 'function') {
                    window._stockCompareActivate();
                }

                if (updateUrl && !isSameTab) {
                    var path = TAB_TO_PATH[tabName] || '/yearly';
                    history.pushState({ tab: tabName }, '', _pathWithLang(path));
                }
            }

            var isRestoringInitialTab = false;

            // Tab button click handlers
            document.querySelectorAll('.tab-btn').forEach(function(btn) {
                btn.addEventListener('click', function(event) {
                    var targetPanel = document.getElementById('tab-' + btn.dataset.tab);
                    // Route-focused responses omit inactive panels. Let the
                    // browser follow the real href when the target is absent.
                    if (!targetPanel || targetPanel.dataset.seoDonor === 'true') return;
                    event.preventDefault();
                    // Close settings menu if open (visual only — tab pushState handles URL)
                    var menu = document.getElementById('headerSettingsMenu');
                    if (menu && menu.style.display === 'block') {
                        menu.style.display = 'none';
                    }
                    var tab = btn.dataset.tab;
                    activateTab(tab, true);
                    // Track tab view
                    if (!isRestoringInitialTab && typeof _track === 'function') {
                        _track('tab_view', { tab: tab });
                    }
                });
            });

            // ETF sub-tab click → update URL (replaceState to avoid flooding history)
            document.querySelectorAll('#etfTabBar .transfer-tab').forEach(function(btn) {
                btn.addEventListener('click', function() {
                    var sub = btn.dataset.etfTab;
                    var path = ETF_SUB_PATH[sub] || '/etf';
                    history.replaceState({ tab: 'etf', etfSub: sub }, '', _pathWithLang(path));
                });
            });

            // Knowledge sub-tab click → show/hide panels + update URL
            document.querySelectorAll('#kbSubTabs .transfer-tab').forEach(function(btn) {
                btn.addEventListener('click', function(event) {
                    if (!getKnowledgePanel(btn.dataset.kbTab)) return;
                    event.preventDefault();
                    var sub = btn.dataset.kbTab;
                    showKnowledgeSub(sub);
                    // Update URL
                    var path = KB_SUB_PATH[sub] || '/knowledge';
                    history.replaceState({ tab: 'knowledge', kbSub: sub }, '', _pathWithLang(path));
                    updateSeo('knowledge');
                });
            });

            // Header learning links → internal knowledge sub-tabs.
            document.querySelectorAll('.header-quick-link[data-kb-link]').forEach(function(link) {
                link.addEventListener('click', function(e) {
                    var sub = link.dataset.kbLink;
                    if (!getKnowledgePanel(sub)) return;
                    e.preventDefault();
                    activateTab('knowledge', false);
                    showKnowledgeSub(sub);
                    var path = KB_SUB_PATH[sub] || '/knowledge';
                    history.pushState({ tab: 'knowledge', kbSub: sub }, '', _pathWithLang(path));
                    updateSeo('knowledge');
                    // Track ad click
                    if (typeof _track === 'function') _track('ad_click', { link: sub });
                });
            });

            // On page load: read URL and restore the correct tab
            function restoreFromUrl() {
                var cleanPath = _stripLang(location.pathname);
                var hasLangPrefix = cleanPath !== location.pathname;

                // If no language prefix, redirect to the language-prefixed URL
                if (!hasLangPrefix) {
                    var targetPath = cleanPath === '/' ? '/' : cleanPath;
                    history.replaceState({ tab: PATH_TO_TAB[targetPath] || 'yearly' }, '', _pathWithLang(targetPath) + location.search + location.hash);
                }

                var tab = PATH_TO_TAB[cleanPath] || null;
                if (!tab) {
                    // Unknown path: silently redirect to yearly with lang prefix
                    history.replaceState({ tab: 'yearly' }, '', _pathWithLang('/yearly'));
                    return;
                }
                // /zh/ or /en/ is an alias for yearly, already the default active panel
                if (tab === 'yearly' && (cleanPath === '/' || cleanPath === '')) return;

                // Set DOM state without pushing history, then fire click for lazy-loads
                activateTab(tab, false);
                var btn = document.querySelector('.tab-btn[data-tab="' + tab + '"]');
                if (btn) {
                    isRestoringInitialTab = true;
                    try { btn.click(); } finally { isRestoringInitialTab = false; }
                }

                // If ETF tab with a sub-tab, activate the sub-tab
                var etfSub = etfSubFromPath(cleanPath);
                if (etfSub && tab === 'etf') {
                    var subBtn = document.querySelector('#etfTabBar .transfer-tab[data-etf-tab="' + etfSub + '"]');
                    if (subBtn) subBtn.click();
                }

                // If Knowledge tab with a sub-tab, activate the sub-tab
                var kbSub = kbSubFromPath(cleanPath);
                if (kbSub && tab === 'knowledge') {
                    showKnowledgeSub(kbSub);
                    updateSeo('knowledge');
                }

                // If URL is /settings or /lang/settings, auto-open the settings menu
                if (cleanPath === '/settings') {
                    var menu = document.getElementById('headerSettingsMenu');
                    if (menu && menu.style.display !== 'block') {
                        menu.style.display = 'block';
                        // Set state so back button works from direct /settings visit
                        history.replaceState({ _settingsOpen: true, _prev: '/yearly' }, '', _pathWithLang('/settings'));
                    }
                }
            }

            // Browser back/forward
            window.addEventListener('popstate', function(e) {
                var cleanPath2 = _stripLang(location.pathname);
                // Sync settings menu visibility with URL
                var menu = document.getElementById('headerSettingsMenu');
                if (menu && cleanPath2 !== '/settings' && menu.style.display === 'block') {
                    menu.style.display = 'none';
                }
                if (menu && cleanPath2 === '/settings' && menu.style.display !== 'block') {
                    menu.style.display = 'block';
                    return; // /settings is not a tab, stop here
                }

                var tab = (e.state && e.state.tab) ? e.state.tab : tabFromPath(location.pathname);
                if (!tab) return;
                activateTab(tab, false);
                var btn = document.querySelector('.tab-btn[data-tab="' + tab + '"]');
                if (btn) btn.click();

                // If ETF tab with a sub-tab, activate the sub-tab
                var etfSub2 = etfSubFromPath(cleanPath2);
                if (etfSub2 && tab === 'etf') {
                    var subBtn2 = document.querySelector('#etfTabBar .transfer-tab[data-etf-tab="' + etfSub2 + '"]');
                    if (subBtn2) subBtn2.click();
                }

                // If Knowledge tab with a sub-tab, activate the sub-tab
                var kbSub2 = kbSubFromPath(cleanPath2);
                if (kbSub2 && tab === 'knowledge') {
                    showKnowledgeSub(kbSub2);
                    updateSeo('knowledge');
                }
            });

            // Run restore after all other scripts have initialized
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', restoreFromUrl);
            } else {
                restoreFromUrl();
            }
        })();

        // ─── TQQQ CSV preview ───
        (function() {
            function isoDate(date) {
                return date.toISOString().slice(0, 10);
            }

            function formatNumber(value, digits) {
                var number = Number(value);
                if (!Number.isFinite(number)) return '—';
                return number.toLocaleString(undefined, {
                    minimumFractionDigits: digits,
                    maximumFractionDigits: digits
                });
            }

            function setText(tool, role, value) {
                var element = tool.querySelector('[data-role="' + role + '"]');
                if (element) element.textContent = value;
            }

            function renderRows(tool, rows) {
                var body = tool.querySelector('[data-role="rows"]');
                if (!body) return;
                body.textContent = '';
                rows.slice(-10).reverse().forEach(function(row) {
                    var tr = document.createElement('tr');
                    [row[0], formatNumber(row[1], 2), formatNumber(row[2], 2), formatNumber(row[3], 2), formatNumber(row[4], 2), formatNumber(row[5], 0)].forEach(function(value) {
                        var td = document.createElement('td');
                        td.textContent = value;
                        tr.appendChild(td);
                    });
                    body.appendChild(tr);
                });
            }

            async function loadPreview(tool) {
                var start = tool.querySelector('[data-role="start"]');
                var end = tool.querySelector('[data-role="end"]');
                var status = tool.querySelector('[data-role="status"]');
                var isEnglish = tool.dataset.locale === 'en';
                if (!start || !end || !status) return;
                if (start.value && end.value && start.value > end.value) {
                    status.classList.add('is-error');
                    status.textContent = isEnglish ? 'Start date must be on or before end date.' : '开始日期不能晚于结束日期。';
                    return;
                }
                status.classList.remove('is-error');
                status.textContent = isEnglish ? 'Loading...' : '加载中...';
                var preview = tool.querySelector('[data-role="preview"]');
                if (preview) preview.disabled = true;
                try {
                    var query = new URLSearchParams({ start: start.value, end: end.value });
                    var response = await fetch('/datasets/tqqq-historical-prices.csv?' + query.toString(), { headers: { Accept: 'text/csv' } });
                    if (!response.ok) {
                        var message = isEnglish ? 'Data is temporarily unavailable.' : '数据暂时不可用，请稍后重试。';
                        try {
                            var error = await response.json();
                            if (error && error.error) message = error.error;
                        } catch (_) {}
                        throw new Error(message);
                    }
                    var csv = await response.text();
                    var lines = csv.trim().split(/\r?\n/);
                    var rows = lines.slice(1).filter(Boolean).map(function(line) { return line.split(','); });
                    if (!rows.length) throw new Error(isEnglish ? 'No trading data in this date range.' : '所选日期范围内没有交易数据。');
                    var first = rows[0];
                    var last = rows[rows.length - 1];
                    var firstClose = Number(first[4]);
                    var lastClose = Number(last[4]);
                    var change = firstClose ? ((lastClose / firstClose) - 1) * 100 : NaN;
                    setText(tool, 'range', first[0] + ' → ' + last[0]);
                    setText(tool, 'count', rows.length.toLocaleString());
                    setText(tool, 'latest', '$' + formatNumber(lastClose, 2));
                    setText(tool, 'return', Number.isFinite(change) ? ((change >= 0 ? '+' : '') + change.toFixed(2) + '%') : '—');
                    var returnElement = tool.querySelector('[data-role="return"]');
                    if (returnElement) returnElement.style.color = Number.isFinite(change) ? (change >= 0 ? 'var(--data-positive)' : 'var(--data-negative)') : '';
                    renderRows(tool, rows);
                    status.textContent = isEnglish ? ('Loaded ' + rows.length + ' trading days. The preview shows the latest 10.') : ('已加载 ' + rows.length + ' 个交易日，表格展示最近 10 条。');
                } catch (error) {
                    status.classList.add('is-error');
                    status.textContent = error.message || (isEnglish ? 'Unable to load data.' : '无法加载数据。');
                    setText(tool, 'range', '—');
                    setText(tool, 'count', '—');
                    setText(tool, 'latest', '—');
                    setText(tool, 'return', '—');
                    var body = tool.querySelector('[data-role="rows"]');
                    if (body) body.innerHTML = '<tr><td colspan="6"><div class="kb-preview-empty">' + (isEnglish ? 'No preview available' : '暂无数据预览') + '</div></td></tr>';
                } finally {
                    if (preview) preview.disabled = false;
                }
            }

            function prepareTqqqTools() {
                var today = new Date();
                var oneYearAgo = new Date(today);
                oneYearAgo.setUTCFullYear(oneYearAgo.getUTCFullYear() - 1);
                var locale = (typeof __lang === 'function' && __lang() === 'en') ? 'en' : 'zh';
                document.querySelectorAll('.tqqq-tool[data-locale="' + locale + '"]').forEach(function(tool) {
                    var start = tool.querySelector('[data-role="start"]');
                    var end = tool.querySelector('[data-role="end"]');
                    if (start && !start.value) start.value = isoDate(oneYearAgo);
                    if (end && !end.value) end.value = isoDate(today);
                    if (end) end.max = isoDate(today);
                    var button = tool.querySelector('[data-role="preview"]');
                    if (button && tool.dataset.previewBound !== '1') {
                        button.addEventListener('click', function() { loadPreview(tool); });
                        tool.dataset.previewBound = '1';
                    }
                });
            }

            window.__GAH_ACTIVATE_TQQQ_TOOL__ = function() {
                prepareTqqqTools();
                var locale = (typeof __lang === 'function' && __lang() === 'en') ? 'en' : 'zh';
                document.querySelectorAll('.tqqq-tool[data-locale="' + locale + '"]').forEach(function(tool) {
                    if (tool.dataset.previewLoaded === '1') return;
                    tool.dataset.previewLoaded = '1';
                    loadPreview(tool);
                });
            };

            // Bind controls and dates up front, but leave the network request to
            // the first activation of the TQQQ knowledge panel.
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', prepareTqqqTools);
            else prepareTqqqTools();
        })();

        /* ── Custom instant tooltip system ──
         * Replaces slow browser-native title tooltips (~0.5-1.5s delay)
         * with an instant custom tooltip on .has-tip elements. */
        (function() {
            var tipEl = null;
            var activeEl = null;
            var savedTitle = null;

            function ensureTip() {
                if (tipEl) return;
                tipEl = document.createElement('div');
                tipEl.className = 'custom-tip';
                document.body.appendChild(tipEl);
            }

            function _getTooltipText(el) {
                // 1) native title attribute (may have been set by i18n.js data-i18n-attr)
                var t = el.getAttribute('title');
                if (t) return t;
                // 2) fallback: look up via data-i18n-attr if not yet applied
                var spec = el.getAttribute('data-i18n-attr');
                if (spec) {
                    var pipe = spec.indexOf('|');
                    if (pipe !== -1) {
                        var attrName = spec.slice(0, pipe);
                        var attrKey = spec.slice(pipe + 1);
                        if (attrName === 'title' && typeof __ === 'function') {
                            var translated = __(attrKey);
                            if (translated && translated[0] !== '[') return translated;
                        }
                    }
                }
                return '';
            }

            function show(e, el) {
                ensureTip();
                if (activeEl === el) return;
                hide();
                var text = _getTooltipText(el);
                if (!text) return;
                activeEl = el;
                savedTitle = text;
                el.removeAttribute('title');  // suppress native tooltip
                tipEl.textContent = text;
                tipEl.style.display = 'block';
                reposition(e);
            }

            function hide() {
                if (activeEl && savedTitle != null) {
                    activeEl.setAttribute('title', savedTitle);
                }
                activeEl = null;
                savedTitle = null;
                if (tipEl) tipEl.style.display = 'none';
            }

            function reposition(e) {
                if (!tipEl || tipEl.style.display === 'none') return;
                var x = e.clientX + 12;
                var y = e.clientY - 36;
                // Keep inside viewport
                var rect = tipEl.getBoundingClientRect();
                if (x + rect.width + 10 > window.innerWidth) {
                    x = e.clientX - rect.width - 12;
                }
                if (y < 10) {
                    y = e.clientY + 16;
                }
                tipEl.style.left = x + 'px';
                tipEl.style.top = y + 'px';
            }

            document.addEventListener('mouseover', function(e) {
                var el = e.target.closest('.has-tip');
                if (el && _getTooltipText(el)) {
                    show(e, el);
                } else if (!e.target.closest('.has-tip')) {
                    hide();
                }
            });

            document.addEventListener('mousemove', function(e) {
                if (!activeEl) return;
                // Only reposition if still over the same .has-tip
                if (e.target.closest('.has-tip') === activeEl) {
                    reposition(e);
                }
            });

            document.addEventListener('mouseout', function(e) {
                if (!activeEl) return;
                // Hide only when cursor leaves the .has-tip element entirely
                if (!activeEl.contains(e.relatedTarget)) {
                    hide();
                }
            });
        })();
