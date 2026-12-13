/** Run after ./start.sh debug. Uses isolated fixtures for quotes, history and tracking. */
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.OVERVIEW_URL || 'http://127.0.0.1:8730';
const assets = [{symbol:'QQQ',type:'stock'}, {symbol:'BTC',type:'crypto'}, {symbol:'0700.HK',type:'hk_stock'}];
const stocks = Array.from({length:60}, (_,i) => ({type:'stock',symbol:i ? 'A'+i : 'QQQ'}));

async function run(browser,lang,width) {
  const mobile = width < 500;
  const page = await browser.newPage({viewport:{width,height:860},isMobile:mobile,hasTouch:mobile});
  page.setDefaultTimeout(6000);
  const errors = [];
  const requests = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(({assets,theme}) => {
    localStorage.setItem('gah_favorites_v1',JSON.stringify(assets));
    localStorage.setItem('global-asset-history-theme',theme);
    localStorage.setItem('gah-feature-update-seen-version','11');
    localStorage.setItem('gah-knowledge-notice-seen-version','5');
  }, {assets,theme:lang === 'zh' ? 'light':'dark'});
  await page.route('**/*', route => {
    const req = route.request();
    const {origin,pathname} = new URL(req.url());
    if (origin !== base) return route.abort();
    if (!pathname.startsWith('/api/') || pathname.endsWith('/config')) return route.continue();
    let json = {};
    if (pathname.endsWith('/heatmap')) {
      const body = req.postDataJSON();
      requests.push(body);
      const rows = body.market_type ? stocks : body.symbols;
      json = {period:body.period, market_type:body.market_type || null,
        data:rows.map((asset,i) => ({...asset, return_pct: i === 0 ? 5 : i === 1 ? -4 : 0,
          annualized_pct:i === 0 ? 1.64 : i === 1 ? -1.35 : 0,
          price: 12.00, turnover:100-i, turnover_currency:'USD',
          year_high:body.period === 'today' ? undefined : i===0,
          deep_loss:body.period === 'today' ? undefined : i===1}))};
    }
    if (pathname.endsWith('/heatmap-preview')) json={line:[10,12,14,11],month:10,year:8,'1y':15,peak:-4,as_of:'2026-12-01'};
    if (pathname.endsWith('/market-pulse')) json={markets:[]};
    if (pathname.includes('site-config')) json=[];
    if (pathname.endsWith('/crypto-trends')) json={symbols:[]};
    return route.fulfill({json});
  });
  const loc = s => page.locator(s);
  const select = (id,v) => loc('#hm'+id+'Tabs [data-value="'+v+'"]').click();
  const ready = () => loc('.hm-cell').first().waitFor();
  await page.goto(base+'/'+lang+'/heatmap',{waitUntil:'domcontentloaded'});
  await ready();
  assert.equal(await loc('.hm-cell').count(),mobile ? 30 : 60);
  assert.equal(await loc('.tool-sheet a').count(),13);
  assert(!await page.evaluate(()=>document.body.scrollWidth>innerWidth || document.body.textContent.includes('[overview.')));
  if (mobile) {
    await loc('.tool-dock button').last().click();
    await loc('.tool-sheet[open]').waitFor();
    await page.keyboard.press('Escape');
    await loc('.tool-dock button').first().click();
    await loc('#assetPicker[open]').waitFor();
    await page.keyboard.press('Escape');
  } else {
    assert(await loc('.tool-nav').evaluate(n=>n.scrollWidth<=n.clientWidth));
    await loc('.tool-nav summary').first().click();
    await loc('.tool-nav [data-tab=etf]').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await loc('.tool-nav details[open]').count(),0);
  }
  await loc('#hmLimit').selectOption('50');
  assert.equal(await loc('.hm-cell').count(),50);
  await select('View','list');
  assert.equal(await loc('.hm-line').count(),50);
  await select('MarketType','watch');
  await loc('#hmList .hm-line').nth(2).waitFor();
  assert.deepEqual(requests.at(-1).symbols,assets);
  assert(!requests.at(-1).market_type);
  assert.equal(await loc('#hmSizeBy').inputValue(),'equal');
  assert.equal(await loc('.hm-line').count(),3);
  assert.match(await loc('.hm-breadth').innerText(),/0\.00%/);
  await loc('.hm-extra summary').click();
  await loc('.hm-extremes button').click();
  await loc('.hm-extremes').getByText(/1\/3/).waitFor();
  await select('Period','3y');
  await loc('.hm-line').first().waitFor();
  await loc('#hmMeasure').selectOption('annual');
  assert.match(await loc('.hm-line').first().innerText(), /1\.64%/);
  await select('View','map');
  await page.reload({waitUntil:'domcontentloaded'});
  await ready();
  assert.equal(await loc('.hm-cell').count(),3);
  assert.equal(await loc('#hmMeasure').inputValue(),'annual');
  assert.equal(await loc('#hmPeriod').inputValue(),'3y');
  const btc = loc('g[data-symbol="BTC"]');
  if (mobile) await btc.tap(); else await btc.hover();
  await loc('#hmPreview .hm-mini svg').waitFor();
  assert.match(await loc('#hmPreview').innerText(),/-1\.35%/);
  assert.equal(await loc('#hmPreview a[href*="stock-compare"]').count(),0);
  assert.match(await loc('#hmPreview a[href*="backtest"]').getAttribute('href'),/symbol=BTC&type=crypto/);
  await loc('#hmPreview .watch-star').click();
  await ready();
  assert.equal(await loc('.hm-cell').count(),2);
  await page.evaluate(()=>{localStorage.removeItem('gah_favorites_v1');window.dispatchEvent(new StorageEvent('storage',{key:'gah_favorites_v1'}))});
  await loc('#hmEmpty button').click();
  await loc('#assetPicker[open]').waitFor();
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS', lang, width);
}

(async()=>{
  const browser = await chromium.launch({channel:'chrome'});
  try {
    for (const [lang,width] of [['zh',1280],['zh',390],['en',920],['en',360],['zh-TW',375]]) await run(browser,lang,width);
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });
