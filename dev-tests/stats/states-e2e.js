// 错题的四种状态：待复盘 → 已复盘 → 待验证 → 已掌握，各个页面一致；以前存的「需要再练」照常能读。本地浏览器，不联网：
//   python3 -m http.server 8000 &   node dev-tests/stats/states-e2e.js [截图文件夹]
const { chromium } = require('playwright');
const fixture = require('../fixtures/approve-all');
const BASE = 'http://localhost:8000/', SHOTS = process.argv[2];
const bank = fixture.data().files['questions.json'].questions;
const results = [], errors = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  — ' + JSON.stringify(extra)}`);
const DAY = 86400000, now = Date.now(), ago = (d) => now - d * DAY;
const of = (k) => bank.filter((q) => q.skill === k);
const ans = (q, ok, d) => ({ id: q.id, domain: q.domain, skill: q.skill, diff: q.difficulty, ans: ok ? q.answer : 'Z', ok, t: ago(d) });
const [W1, W2, W3, W4] = of('words_in_context'), [B1, B2] = of('boundaries'), [T1] = of('transitions');
const reviewed = (status = 'reviewed') => ({ status, at: ago(8) });
const upload = (status, i) => ({ id: 'u' + i, title: 'Upload ' + i, section: 'math', text: 'Solve for x.', created: ago(5), ...(status ? { status, reviewedAt: ago(4) } : {}) });
const DATA = {
  'sat-answers-v1': [
    ans(W1, false, 9),                                        // 待复盘
    ans(W2, false, 9),                                        // 已复盘
    ans(W3, false, 9),                                        // 已复盘，以前标了「需要再练」（旧记录）
    ans(W4, false, 9), ans(W4, false, 2),                     // 复盘后又做错：退回待复盘
    ans(T1, false, 9), ans(T1, true, 3),                      // 待验证
    ans(B1, false, 9), ans(B1, true, 4), ans(B2, true, 3),    // 已掌握
  ],
  'sat-review-v1': { [W2.id]: reviewed(), [W3.id]: reviewed('needs'), [W4.id]: reviewed(), [T1.id]: reviewed(), [B1.id]: reviewed() },
  'sat-mymistakes-v1': ['', 'reviewed', 'needs', 'mastered'].map(upload),
  'sat-dashboard-v1': { hideOnboard: true, scores: [] },
};
const PREFS = (l) => ({ ui_language: l, explanation_language: l, vocabulary_language: l, onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' });

(async () => {
  const browser = await chromium.launch();
  async function open(file, lang, size) {
    const ctx = await browser.newContext({ viewport: size || { width: 1280, height: 900 } });
    await fixture.install(ctx);
    await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
    await ctx.addInitScript(([d, l]) => {
      if (localStorage.getItem('init')) return;
      localStorage.setItem('init', '1');
      localStorage.setItem('sat-ui-lang', l);
      for (const [k, v] of Object.entries(d)) localStorage.setItem(k, JSON.stringify(v));
    }, [{ ...DATA, 'sat-prefs-v1': PREFS(lang), 'sat-tips-v1': { all: true } }, lang]);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(BASE + file);
    await p.waitForTimeout(900);
    return p;
  }
  const counts = (p) => p.$$eval('.mr-stat', (l) => l.map((x) => x.querySelector('b').textContent).join());
  const tags = (p) => p.$$eval('.mr-row', (l) => Object.fromEntries(l.map((x) => [x.dataset.id, x.querySelector('.mr-tag').textContent])));
  const row = (p, q) => p.locator(`.mr-row[data-id="${q.id}"]`);
  const stored = (p, q) => p.evaluate((i) => JSON.parse(localStorage.getItem('sat-review-v1'))[i].status, q.id);

  let p = await open('mistakes.html', 'zh');
  let g = await tags(p);
  check('四种状态各归各位', g[W1.id] === '待复盘' && g[W2.id] === '已复盘' && g[T1.id] === '待验证' && g[B1.id] === '已掌握', g);
  check('以前标的「需要再练」：算已复盘，原因写在下面', g[W3.id] === '已复盘' && /需要再练/.test(await row(p, W3).innerText()), g);
  check('复盘后又做错：退回待复盘，写明原因', g[W4.id] === '待复盘' && /又做错/.test(await row(p, W4).innerText()), g);
  check('概览四个数加起来等于全部错题', (await counts(p)) === '2,2,1,1', await counts(p));
  const names = await p.$$eval('#mr-chips button', (l) => l.map((x) => x.firstChild.textContent).join());
  check('筛选和概览用同一组名字', names === '全部,待复盘,已复盘,待验证,已掌握', names);
  await p.click('.mr-stat[data-goto=pending]');
  check('点概览里的数字就只看那一种', (await p.$$('.mr-row')).length === 1);
  await p.click('.mr-stat[data-goto=pending]');
  await row(p, W1).click();
  await p.click('[data-act=needs]');
  await p.waitForTimeout(200);
  g = await tags(p);
  check('标为需要再练：状态是已复盘，存的值不变', g[W1.id] === '已复盘' && (await stored(p, W1)) === 'needs', g[W1.id]);
  await p.click('#tab-uploads');
  await p.waitForTimeout(200);
  check('上传的题也用这四种（旧记录照常能读）', (await counts(p)) === '1,2,1,0', await counts(p));
  check('旧的复盘记录没有被改写', (await stored(p, W3)) === 'needs');
  await p.goto(BASE + 'index.html');
  await p.waitForTimeout(700);
  const hero = await p.innerText('#hero-stats');
  check('首页的待复盘数和错题本一致', /1\s*待复盘错题/.test(hero), hero);
  await p.context().close();

  p = await open('mistakes.html', 'en');
  const ov = await p.innerText('.mr-ov');
  check('英文：Unreviewed / Reviewed / Verification pending / Mastered', ['Unreviewed', 'Reviewed', 'Verification pending', 'Mastered'].every((x) => ov.includes(x)) && !/[\u4e00-\u9fff]/.test(ov), ov);
  if (SHOTS) await p.screenshot({ path: SHOTS + '/states-en.png' });
  await p.context().close();
  p = await open('mistakes.html', 'zh', { width: 375, height: 760 });
  check('手机上不横向滚动', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (SHOTS) await p.screenshot({ path: SHOTS + '/states-m.png' });
  await p.context().close();

  check('页面没有报错', !errors.length, errors);
  await browser.close();
  console.log(results.join('\n'));
  const fails = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})();
