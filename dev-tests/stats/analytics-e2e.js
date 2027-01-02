// 分析的门槛和口径：只算审核过的不同题目、第一次作答；<5 / 5–9 / 10–19 / 20+；任何地方不出现能力分、等级和预测。
// 运行：网站目录 python3 -m http.server 8000，再 node dev-tests/stats/analytics-e2e.js
const { chromium } = require('playwright');
const approve = require('../fixtures/approve-all');
const BASE = 'http://localhost:8000/', DAY = 86400000, T0 = Date.now() - 10 * DAY;
const results = []; const check = (n, ok, x) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  — ' + JSON.stringify(x)}`);
const bank = approve.data().files['questions.json'].questions;
const pool = bank.filter((q) => q.domain === 'craft_and_structure'), ALG = bank.filter((q) => q.domain === 'algebra');
const ans = (q, ok, i, more = {}) => ({ id: q.id, domain: q.domain, skill: q.skill, diff: q.difficulty, ans: ok ? 'A' : 'B', ok, t: T0 + i * 60000, sec: 40, ...more });
const BAD = /能力分|很弱|偏弱|达标|优秀|预测|Ability|Very weak|On track|predicted/i;
(async () => {
  const browser = await chromium.launch(); const errors = [];
  const open = async (url, local, { lang = 'zh', except } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.route(/supabase-config\.js/, (r) => r.fulfill({ contentType: 'application/javascript', body: 'window.SAT_SUPABASE={};window.SAT_FLAGS={showScoreEstimates:false};' }));
    await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr/, (r) => r.abort());
    await approve.install(ctx, except);
    await ctx.addInitScript(([d, l]) => { localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: l, explanation_language: l, vocabulary_language: l, onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' })); localStorage.setItem('sat-tour-v1', '{"version":1,"status":"finished"}'); for (const [k, v] of Object.entries(d)) localStorage.setItem(k, JSON.stringify(v)); }, [local, lang]);
    const p = await ctx.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(BASE + url); await p.waitForTimeout(700); return p;
  };
  const text = (p, sel) => p.evaluate((s) => document.querySelector(s).textContent, sel);
  const many = (n, wrongEvery = 2) => pool.slice(0, n).map((q, i) => ans(q, i % wrongEvery !== 0, i));
  const dom = '#dom-craft_and_structure summary';
  let p;
  for (const [n, tier, re, not] of [[4, '数据不足', /做够 5 道后/, /%/], [5, '只有基本统计', /第一次做对 2\/5（40%）/, /趋势/], [9, '只有基本统计', /4\/9/, /趋势/], [10, '初步趋势', /初步趋势：前 5 道 40%，后 5 道 60%/, /平均/], [19, '初步趋势', /初步趋势：前 9 道/, /平均/], [20, '数据较多', /10\/20（50%）.*前 10 道.*平均/, /初步/]]) {
    p = await open('performance.html', { 'sat-answers-v1': many(n) }); const s = await text(p, dom);
    check(`${n} 道：${tier}`, s.includes(tier) && re.test(s) && !not.test(s.replace(/占.*?%/, '')), s); await p.context().close();
  }
  // 同一道题错 3 次，只算 1 道
  p = await open('performance.html', { 'sat-answers-v1': [0, 1, 2].map((i) => ans(pool[0], false, i)) });
  check('同一道题做 3 次只算 1 道', /做过 1 道合格的题/.test(await text(p, dom)), await text(p, dom)); await p.context().close();
  // 先错后对：看第一次
  p = await open('performance.html', { 'sat-answers-v1': [...many(5, 99), ans(pool[0], true, 50)] });
  check('重做对了不改第一次的结果', /4\/5/.test(await text(p, dom)), await text(p, dom)); await p.context().close();
  // 没审核的题不进分析，但作答记录还在
  p = await open('performance.html', { 'sat-answers-v1': many(20) }, { except: () => true });
  check('没审核的题不进分析，并说明', /做过 0 道合格的题/.test(await text(p, dom)) && /做过 20 道题，其中 0 道/.test(await text(p, '#bench-note')), [await text(p, dom), await text(p, '#bench-note')]);
  check('作答记录没动', (await p.evaluate(() => JSON.parse(localStorage.getItem('sat-answers-v1')).length)) === 20); await p.context().close();

  // 看板：9 道不排先后，10 道才排，写明初步
  p = await open('dashboard.html', { 'sat-answers-v1': many(9) }); let s = await text(p, '#home');
  check('9 道：看板不说哪个题型弱', /数据不足|数据还不够/.test(s) && !(await p.locator('.kp-skill').count()), s.slice(0, 200)); await p.context().close();
  p = await open('dashboard.html', { 'sat-answers-v1': many(10), 'sat-dashboard-v1': { target: 1500 } }); s = await text(p, '#focus');
  check('10 道：列出可以先练的，标初步', /写作手法与结构/.test(s) && /初步趋势/.test(s) && /5\/10/.test(s), s);
  for (const u of ['dashboard.html', 'performance.html', 'index.html']) { await p.goto(BASE + u); await p.waitForTimeout(500); const b = await p.evaluate(() => document.querySelector('main').innerText); check(`${u} 没有能力分、等级、预测`, !BAD.test(b.replace('不是能力标准', '').replace('不是预测', '')), b.match(BAD)); }
  await p.context().close();
  p = await open('performance.html', { 'sat-answers-v1': many(20), 'sat-dashboard-v1': { target: 1500 } }, { lang: 'en' });
  s = await p.evaluate(() => document.querySelector('main').innerText);
  check('英文界面没有漏翻译，也没有能力分', !/[\u4e00-\u9fff]/.test(s) && !BAD.test(s.replace('not a measure of ability', '').replace('not a prediction', '')), (s.match(/.*[\u4e00-\u9fff].*/g) || s.match(BAD) || []).slice(0, 5)); await p.context().close();

  // 模考报告：空白不算错
  const det = (q, i, a, ok) => ({ sec: q.section, mod: 'm1', n: i + 1, q, ans: a, ok, time: 30, at: T0 + i });
  const A = { title: 'T', file: 'mock-1.json', at: T0 + DAY, scores: { math: 500 }, count_math: {}, detail: [...ALG.slice(0, 5).map((q, i) => det(q, i, i ? 'A' : 'B', i > 0)), ...ALG.slice(5, 8).map((q, i) => det(q, i + 5, null, false))] };
  p = await open('performance.html', { 'sat-mock-attempts-v1': [A] }); s = await p.locator('#report tbody tr').first().innerText();
  check('报告：答对 4/5，3 道没作答，正确率 80%', /4\/5\s+3\s+80%/.test(s), s);
  check('报告没有等级和能力分', !BAD.test(await text(p, '#report'))); await p.context().close();
  p = await open('performance.html', { 'sat-mock-attempts-v1': [A] }, { except: (q) => q.id === ALG[1].id }); s = await text(p, '#report');
  check('报告里有没审核的题：只列答对几道，不算正确率', /有 1 道题还没有人工审核/.test(s) && !/80%/.test(s), s.slice(0, 300)); await p.context().close();
  check('没有页面报错', !errors.length, errors);
  await browser.close(); console.log(results.join('\n')); process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})();
