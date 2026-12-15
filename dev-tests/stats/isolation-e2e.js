// 同一台电脑换账号：首页和看板的数字只来自当前登录的账号（stats.js 读的都是 pilot.js 按账号收起和放回的本地数据）。
// 运行（每次都要重新开一个干净的假 Supabase）：
//   node dev-tests/pilot/fake-supabase.js            （终端 1）
//   python3 -m http.server 8000                       （终端 2，在网站目录）
//   node dev-tests/stats/isolation-e2e.js             （终端 3）
const { chromium } = require('playwright');
const BASE = 'http://localhost:8000/';
const FAKE = 'http://localhost:54321';
const CONFIG = `window.SAT_SUPABASE = { url: '${FAKE}', key: 'test-key', pilotEmailDomain: 'pilot.test', requireLogin: false };
window.SAT_FLAGS = { showScoreEstimates: false };`;
const results = [];
const check = (name, cond, extra = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  await ctx.route(/\/supabase-config\.js(\?|$)/, (r) => r.fulfill({ contentType: 'application/javascript', body: CONFIG }));
  await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr|dictionaryapi/, (r) => r.abort());
  await ctx.addInitScript(() => {
    if (!localStorage.getItem('sat-prefs-v1')) localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: 'en', explanation_language: 'en', vocabulary_language: 'en', onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' }));
    localStorage.setItem('sat-tour-v1', JSON.stringify({ version: 1, status: 'finished' }));
    localStorage.setItem('sat-tips-v1', JSON.stringify({ all: true }));
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const login = async (id, pass) => {
    await page.goto(BASE + 'login.html?next=practice.html');
    await page.fill('#l-id', id); await page.fill('#l-pass', pass); await page.click('#l-go');
    await page.waitForURL((u) => u.pathname.endsWith('/practice.html'));
  };
  const answer = async (nth) => {
    await page.waitForSelector('.choice:not([disabled])', { timeout: 10000 });
    await page.click(`.choice >> nth=${nth}`); await page.click('#submit'); await page.waitForSelector('.result');
    await page.click('#next').catch(() => {});
  };
  const home = async () => { await page.goto(BASE + 'index.html'); await page.waitForTimeout(800); return page.evaluate(() => ({ s: Stats.summary(), returning: document.body.classList.contains('returning') })); };

  await login('P01', 'pass-p01');
  await answer(0); await answer(1); await answer(2);
  const p01 = await home();
  check('P01: home counts P01 answers', p01.s.answered === 3 && p01.returning, JSON.stringify(p01.s));

  await page.evaluate(() => Pilot.signOut()); await page.waitForURL(/login\.html/);
  await login('P02', 'pass-p02');
  const p02 = await home();
  check('P02 on the same browser: no P01 numbers', p02.s.answered === 0 && p02.s.toReview === 0 && !p02.returning, JSON.stringify(p02.s));
  await page.goto(BASE + 'dashboard.html'); await page.waitForTimeout(1200);
  const dashText = await page.textContent('main');
  check('P02 dashboard: no P01 mistakes task', !/Review \d+ mistake/i.test(dashText));

  await page.evaluate(() => Pilot.signOut()); await page.waitForURL(/login\.html/);
  await login('P01', 'pass-p01');
  const back = await home();
  if (process.env.DEBUG) console.log(await page.evaluate(() => Object.keys(localStorage).map((k) => k + ':' + (localStorage.getItem(k) || '').length).join('\n')));
  check('P01 again: same numbers as before', JSON.stringify(back.s) === JSON.stringify(p01.s), JSON.stringify(back.s));
  check('no page errors', !errors.length, errors.join(' | '));

  await browser.close();
  console.log(results.join('\n'));
  const fails = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})();
