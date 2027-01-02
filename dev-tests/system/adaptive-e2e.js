// 第 2 模块不随表现变化时，任何地方都不能说它会变。运行：网站目录 python3 -m http.server 8000，再 node dev-tests/system/adaptive-e2e.js
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '../..'), BASE = 'http://localhost:8000/';
const results = []; const check = (n, ok, x) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  — ' + JSON.stringify(x)}`);
const load = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', f), 'utf8'));
const CLAIM = /自适应|按表现变难|变难或变易|adaptive/i;
(async () => {
  const browser = await chromium.launch(); const errors = [];
  const open = async (url, local = {}, lang = 'en') => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
    await ctx.route(/supabase-config\.js/, (r) => r.fulfill({ contentType: 'application/javascript', body: 'window.SAT_SUPABASE={};window.SAT_FLAGS={showScoreEstimates:false};' }));
    await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr/, (r) => r.abort());
    await require('../fixtures/approve-all').install(ctx); // 当作全部题目都人工审核过
    await ctx.addInitScript(([d, l]) => { if (localStorage.getItem('init')) return; localStorage.setItem('init', '1'); localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: l, explanation_language: l, vocabulary_language: l, onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' })); localStorage.setItem('sat-tour-v1', '{"version":1,"status":"finished"}'); for (const [k, v] of Object.entries(d)) localStorage.setItem(k, JSON.stringify(v)); }, [local, lang]);
    const p = await ctx.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(BASE + url); return p;
  };
  for (const l of ['zh', 'en']) { const p = await open('index.html', {}, l); await p.waitForTimeout(300); const s = await p.evaluate(() => document.body.innerText); check(`首页（${l}）没有自适应的说法`, !CLAIM.test(s), s.match(CLAIM)); await p.context().close(); }
  check('导览没有自适应的说法', !CLAIM.test(fs.readFileSync(path.join(ROOT, 'js/ui/tour.js'), 'utf8')));

  for (const f of ['mock-1.json', 'mock-2026-06.json']) {
    const t = load(f), same = t.sections.every((s) => JSON.stringify(s.modules.m2_easier) === JSON.stringify(s.modules.m2_harder));
    const p = await open('mock.html'); await p.locator('.tcard', { hasText: t.title }).locator('button').click();
    const s = await p.locator('ul.rules').innerText();
    check(`${t.title}：开始前说明第 2 模块固定`, same && /Module 2 is the same set/.test(s) && !/easier or harder/.test(s), s); await p.context().close();
  }
  // 以前做过的模考：存了 route，但题目其实一样
  const q = { id: 'x1', section: 'math', domain: 'algebra', difficulty: 'easy', question: 'Q', answer: 'A', choices: [] };
  const old = { title: 'Practice Test 1', file: 'mock-1.json', at: 1760000000000, scores: { math: 600 }, total: 600, route_math: 'm2_harder', count_math: { c1: 1, n1: 1, c2: 0, n2: 0 }, detail: [{ sec: 'math', mod: 'm1', n: 1, q, ans: 'A', ok: true }] };
  let p = await open('mock.html', { 'sat-mock-attempts-v1': [old] }); await p.click('[data-att]'); let s = await p.locator('.score-hero').innerText();
  check('旧成绩不说 harder / easier', !/harder|easier/.test(s), s); await p.goto(BASE + 'performance.html#report-' + old.at); await p.waitForTimeout(400);
  s = await p.evaluate(() => document.getElementById('report-card').innerText); check('学习表现页的旧报告也不说', /Practice Test 1/.test(s) && !/Module 2: (harder|easier)/.test(s), s.slice(0, 200)); await p.context().close();
  // 演示模考真的分难易：照实说
  p = await open('mock.html'); await p.locator('.tcard', { hasText: 'Demo' }).locator('button').click();
  check('演示模考确实分难易，照实说明', /decides whether Module 2 is easier or harder/.test(await p.locator('ul.rules').innerText()));
  await p.click('#begin');
  for (let i = 0; i < 40 && !(await p.locator('.score-hero').isVisible()); i++) { if (await p.locator('#resume-test').isVisible()) await p.click('#resume-test'); else await p.click('#next'); }
  s = await p.locator('.score-hero').innerText(); check('演示模考成绩标出难易', /Module 2: easier/.test(s), s); await p.context().close();
  check('没有页面报错', !errors.length, errors);
  await browser.close(); console.log(results.join('\n')); process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})();
