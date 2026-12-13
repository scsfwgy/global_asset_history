/** Run against ./start.sh debug with Playwright and Chrome installed. */
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.OVERVIEW_URL || 'http://127.0.0.1:8730';

async function check(browser, lang, width, theme) {
  const page = await browser.newPage({
    viewport: {width, height: 850}, isMobile: width < 500, hasTouch: width < 500,
  });
  const errors = [], votes = [];
  const trends = theme === 'dark' ? ['SUI','BTC','SOL'] : [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.addInitScript(theme => {
    localStorage.setItem('global-asset-history-theme', theme);
    localStorage.setItem('gah-feature-update-seen-version', '11');
    localStorage.setItem('gah-knowledge-notice-seen-version', '5');
  }, theme);
  // Keep analytics and external requests out of this UI check.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== base || /^\/api\/(visits|track)/.test(url.pathname)) return route.abort();
    if (url.pathname.endsWith('/crypto-trends')) {
      if (route.request().method() === 'POST') {
        votes.push(route.request().postDataJSON());
        return route.fulfill({json: {ok:true}});
      }
      return route.fulfill({json:{symbols:trends}});
    }
    if (url.pathname.endsWith('/symbol-search')) return route.fulfill({json: {results: []}});
    return route.continue();
  });
  const shot = async name => {
    if (process.env.PICKER_SHOTS) await page.screenshot({path: process.env.PICKER_SHOTS + '/' + lang + width + name + '.png'});
  };
  await page.goto(base + '/' + lang + '/heatmap', {waitUntil:'domcontentloaded'});
  const opener = page.locator('#researchOpen');
  await opener.waitFor();
  assert((await opener.boundingBox()).height >= 44);
  await page.locator('#hmMarketTypeTabs button[aria-pressed=true]').waitFor();
  await shot('start');
  await opener.click();
  const input = page.locator('#pickerQuery');
  const first = page.locator('.picker-result').first();
  const fav = page.locator('#pickerWatch');
  const code = first.locator('strong');
  await page.locator('[data-watch="stock:VOO"]').waitFor({state:'attached'});
  const expected = trends.length ? trends : ['BTC','ETH','SOL','BNB','XRP'];
  await page.locator('.picker-coins a').getByText(expected[0], {exact:true}).waitFor();
  assert.deepEqual(await page.locator('.picker-coins a').allTextContents(), expected);
  await shot('picker');
  assert.equal(await page.locator('#assetPicker select').count(), 1);
  assert.equal(await code.innerText(), 'GOOGL');
  assert(await page.locator('#pickerList').evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.equal(await first.locator('.picker-shortcuts a').count(), 6);
  await fav.click();
  assert(await page.locator('.picker-status').isVisible());
  await fav.press('ArrowLeft');
  for (const q of ['谷歌','google','Alphabet','GOOGL']) {
    await input.fill(q);
    assert.equal(await code.innerText(), 'GOOGL', q);
  }
  await first.locator('.watch-star').click();
  await fav.click();
  assert.equal(await code.innerText(), 'GOOGL');
  assert.equal(await fav.locator('span').innerText(), '1');
  await page.locator('#pickerPopular').click();
  assert((await page.locator('.picker-result').count()) > 10);
  await input.fill('sui');
  assert.match(await first.locator('a').first().getAttribute('href'), /symbol=SUI&type=crypto$/);
  assert.equal(await page.locator('.picker-coins').isVisible(), false);
  await first.locator('.watch-star').click();
  await first.locator('.watch-star').click();
  assert.deepEqual(votes, []);
  for (const q of ['比特币','Bitcoin','BTC/USDT','btc']) {
    await input.fill(q);
    assert.equal(await code.innerText(), 'BTC', q);
    const urls = await first.locator('.picker-shortcuts a').evaluateAll(links => links.map(a => a.getAttribute('href')));
    assert.deepEqual(urls, ['detail','yearly','backtest','crash','download'].map(t => base+'/'+lang+'/'+t+'?symbol=BTC&type=crypto'));
  }
  await page.waitForTimeout(400);
  await shot('btc');
  await first.locator('a[href*="/backtest?"]').click();
  await page.waitForURL(/backtest\?symbol=BTC&type=crypto/);
  assert.equal(await page.locator('#btTypeSelect').inputValue(), 'crypto');
  assert.equal(await page.locator('#btSymbolInput').inputValue(), 'BTC');
  const active = await page.locator(width <= 900 ? '.tool-dock [aria-current]' : '.tab-btn.active').boundingBox();
  assert(active.x >= 0 && active.x + active.width <= width, JSON.stringify(active));
  await page.keyboard.press('Control+k');
  await fav.click();
  assert.equal(await code.innerText(), 'GOOGL');
  await first.locator('.watch-star').click();
  assert.equal(await fav.locator('span').innerText(), '0');
  assert.deepEqual(votes, [{symbol:'BTC'}]);
  await input.fill('BTC');
  await first.locator('a[href*="/crash?"]').click();
  await page.waitForURL(/crash\?symbol=BTC&type=crypto/);
  assert.equal(await page.locator('#crashType').inputValue(), 'crypto');
  assert.equal(await page.locator('#crashSymbol').inputValue(), 'BTC');
  assert.deepEqual(votes, [{symbol:'BTC'}]);
  await opener.click();
  await input.fill('ETH');
  await first.locator('a[href*="/download?"]').click();
  await page.waitForURL(/download\?symbol=ETH&type=crypto/);
  assert.equal(await page.locator('#downloadTypeSelect').inputValue(), 'crypto');
  assert.equal(await page.locator('#downloadSymbolInput').inputValue(), 'ETH');
  assert.deepEqual(votes, [{symbol:'BTC'},{symbol:'ETH'}]);
  assert.deepEqual(errors, []);
  await page.close();
  console.log('PASS',lang,width,theme);
}

(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    for (const args of [['zh',1440,'light'],['zh',375,'light'],['zh-TW',390,'dark'],['en',360,'dark'],['en',1024,'light']]) {
      await check(browser, ...args);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
