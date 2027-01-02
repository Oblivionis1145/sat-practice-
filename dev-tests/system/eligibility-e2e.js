// 没审核的题不能进诊断和模考：关着、开始前说明原因；审核完就打开。运行：网站目录 python3 -m http.server 8000，再 node dev-tests/system/eligibility-e2e.js
const { chromium } = require('playwright');
const approve = require('../fixtures/approve-all');
const BASE = 'http://localhost:8000/';
const results = []; const check = (n, ok, x) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  — ' + JSON.stringify(x)}`);
(async () => {
  const browser = await chromium.launch(); const errors = [];
  const open = async (url, { local = {}, lang = 'zh', fixture = null, gate = true } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
    await ctx.route(/supabase-config\.js/, (r) => r.fulfill({ contentType: 'application/javascript', body: 'window.SAT_SUPABASE={};window.SAT_FLAGS={showScoreEstimates:false,reviewedTestsOnly:' + gate + '};' }));
    await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr/, (r) => r.abort());
    if (fixture) await approve.install(ctx, fixture);
    await ctx.addInitScript(([d, l]) => { if (localStorage.getItem('init')) return; localStorage.setItem('init', '1'); localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: l, explanation_language: l, vocabulary_language: l, onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' })); localStorage.setItem('sat-tour-v1', '{"version":1,"status":"finished"}'); for (const [k, v] of Object.entries(d)) localStorage.setItem(k, JSON.stringify(v)); }, [local, lang]);
    const p = await ctx.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(BASE + url); await p.waitForTimeout(500); return p;
  };
  const all = () => false;

  // 一道都没审核（none）：和现在线上的题库一样
  const none = () => true;
  let p = await open('mock.html', { fixture: none });
  let b = p.locator('[data-start]');
  check('列表：全部关着，按钮不能点', (await b.count()) === 5 && (await p.locator('[data-start]:disabled').count()) === 5);
  check('列表：说明原因和现在能做什么', /checked by a person/.test(await p.locator('#closed-note').innerText()) && /0 of 98 questions have passed review/.test(await p.locator('.tlist').innerText()) && (await p.locator('#closed-note a').getAttribute('href')) === 'section.html');
  await p.goto(BASE + 'index.html'); await p.goto(BASE + 'mock.html#diagnostic-math'); await p.waitForSelector('#begin');
  check('直接打开诊断链接：开始前说明，不能开始', (await p.locator('#begin').isDisabled()) && /not open yet/.test(await p.locator('#blocked').innerText()));
  await p.goto(BASE + 'index.html'); await p.waitForTimeout(300);
  check('首页不推荐诊断和模考', !/诊断/.test(await p.locator('main').innerText()) && (await p.locator('#mock-closed').isVisible()), await p.locator('#cta-second').innerText());
  await p.goto(BASE + 'dashboard.html'); await p.waitForTimeout(600);
  check('看板任务不推荐诊断', !(await p.locator('a[href*="#diagnostic"]').count()));
  await p.context().close();

  // 差一道也不开
  p = await open('mock.html', { fixture: (q) => q.id === 'demo-rw-5' });
  const demo = p.locator('.tcard', { hasText: 'Demo' });
  check('差一道没审核：那一套关着，别的开着', (await demo.locator('button').isDisabled()) && /17 of 18/.test(await demo.innerText()) && (await p.locator('.tcard', { hasText: 'Practice Test 1' }).locator('button').isEnabled()));
  await p.context().close();

  // 全部审核过：诊断只用审核过的题，刷新以后还是同一套
  p = await open('mock.html#diagnostic-math', { fixture: all });
  await p.click('#begin'); await p.waitForSelector('#card .qnum');
  const picks = await p.evaluate(() => JSON.parse(localStorage.getItem('sat-mock-state-v1')).picks);
  check('诊断：22 道题都选好并存下来', picks.length === 22 && picks.every(Boolean) && new Set(picks).size === 22, picks);
  // 接着做的时候，选中的题不能变（哪怕这时多了做题记录）
  const q1 = await p.locator('#card .question').innerText();
  await p.evaluate((id) => localStorage.setItem('sat-answers-v1', JSON.stringify([{ id, ok: true, ans: 'A', t: 1 }])), picks[0]);
  await p.goto(BASE + 'index.html'); await p.goto(BASE + 'mock.html#resume'); await p.waitForSelector('#card .qnum');
  check('刷新后接着做：还是同一道题', (await p.locator('#card .question').innerText()) === q1);
  await p.context().close();

  // 以前开始、没做完的（题没审核、没记选了哪些题）：能做完，不丢进度
  p = await open('mock.html', { fixture: none, local: { 'sat-mock-state-v1': { testFile: 'mock-1.json', title: 'Practice Test 1', phase: 'module', sec: 0, mod: 'm1', q: 0, answers: {}, flags: {}, routes: {}, startedAt: Date.now(), deadline: Date.now() + 9e5 } } });
  await p.click('#resume'); await p.waitForSelector('#card .qnum');
  check('以前没做完的模考可以做完', /Question 1 of 27/.test(await p.locator('#pos').innerText())); await p.context().close();

  // 错题本：上传的题不能自己标成已掌握；旧记录里的 mastered 显示待验证，数据不改
  const up = [{ id: 'u1', title: 'old', text: 'x', created: 1, status: 'mastered', reviewedAt: 1 }];
  p = await open('mistakes.html#uploads', { fixture: all, local: { 'sat-mymistakes-v1': up } });
  check('上传的题自己说会了：待验证，不是已掌握', (await p.locator('.mr-row .mr-tag').innerText()) === '待验证' && /没有技能标签/.test(await p.locator('.mr-save').innerText()), await p.locator('.mr-list, #mr-list').first().innerText());
  check('旧记录没被改', JSON.stringify(await p.evaluate(() => JSON.parse(localStorage.getItem('sat-mymistakes-v1')))) === JSON.stringify(up)); await p.context().close();

  // 开关关掉（reviewedTestsOnly: false）：没审核也能做，写明原因；分析和掌握仍然不算
  p = await open('mock.html', { fixture: none, gate: false });
  check('开关关掉：5 套都能开始，写明有题没审核', (await p.locator('[data-start]:enabled').count()) === 5 && (await p.locator('#unreviewed-note').isVisible()) && !(await p.locator('#closed-note').count()) && /0 of 98/.test(await p.locator('.tlist').innerText()));
  await p.goto(BASE + 'index.html'); await p.goto(BASE + 'mock.html#diagnostic-math'); await p.click('#begin'); await p.waitForSelector('#card .qnum');
  const loose = await p.evaluate(() => JSON.parse(localStorage.getItem('sat-mock-state-v1')).picks);
  check('开关关掉：诊断 22 个题位都有题', loose.length === 22 && loose.every(Boolean), loose);
  await p.goto(BASE + 'practice.html'); await p.waitForTimeout(400);
  const el = await p.evaluate((id) => { localStorage.setItem('sat-answers-v1', JSON.stringify([{ id, ok: true, ans: 'A', t: Date.now() }])); return [Eligibility.counts(id, Date.now()), Stats.history().get(id)[0].elig]; }, loose[0]);
  check('开关关掉：没审核的题仍不算进分析和掌握', el.every((x) => x === false), el); await p.context().close();

  // 仓库现在的名单：只要 reviews.json 里没有批准，就全关着
  p = await open('mock.html'); const real = Object.keys(require('../../question-bank/reviews.json').approvals).length;
  check('仓库现在的审核名单生效', real > 0 || (await p.locator('[data-start]:disabled').count()) === 5); await p.context().close();
  check('没有页面报错', !errors.length, errors);
  await browser.close(); console.log(results.join('\n')); process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})();
