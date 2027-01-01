// 学习数据口径测试（stats.js）：空白作答、首次正确率、待复习、老记录、演示模考、样本量门槛，
// 以及真实流程：全空白交一套 Practice Test 1、部分作答的诊断、做题页答错再重做对。
// 运行：在网站目录 python3 -m http.server 8000，然后 node dev-tests/stats/stats-e2e.js
// 不需要假 Supabase（账号隔离见 dev-tests/pilot/integrity-e2e.js 和 dev-tests/stats/isolation-e2e.js）。
const { chromium } = require('playwright');
const BASE = 'http://localhost:8000/';
const results = [];
const check = (name, cond, extra = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
const PREFS = { ui_language: 'en', explanation_language: 'en', vocabulary_language: 'en', onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' };

async function ctxWith(browser, seed = {}) {
  const ctx = await browser.newContext();
  await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr|dictionaryapi|supabase\.co/, (r) => r.abort());
  await require('../fixtures/approve-all').install(ctx, undefined, IDS); // 当作全部题目都人工审核过
  await ctx.addInitScript(([prefs, seed]) => {
    if (localStorage.getItem('_seeded')) return;
    localStorage.setItem('_seeded', '1');
    localStorage.setItem('sat-prefs-v1', JSON.stringify(prefs));
    localStorage.setItem('sat-lang', 'en');
    localStorage.setItem('sat-tour-v1', JSON.stringify({ version: 1, status: 'finished' }));
    localStorage.setItem('sat-tips-v1', JSON.stringify({ all: true }));
    for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, JSON.stringify(v));
  }, [PREFS, seed]);
  return ctx;
}
async function summaryOf(browser, seed) {
  const ctx = await ctxWith(browser, seed);
  const p = await ctx.newPage();
  await p.goto(BASE + 'index.html');
  const s = await p.evaluate(() => Stats.summary());
  await ctx.close();
  return s;
}
const T = Date.UTC(2026, 11, 1);
const IDS = ['p1', 'p2', 'm1', 'm2', 'm3', 'x1', 'old3', ...Array.from({ length: 12 }, (_, i) => 'n' + i), ...Array.from({ length: 12 }, (_, i) => 'w' + i)]; // 当作审核过的题
const mc = (id, extra = {}) => ({ id, section: 'math', domain: 'algebra', skill: 'linear_equations_one', difficulty: 'easy', type: 'multiple_choice', answer: 'A', ...extra });
const mockAttempt = (file, items, at = T) => ({ title: file, file, at, scores: {}, total: 0, detail: items.map(([id, ans, ok], i) => ({ sec: 'math', mod: 'm1', n: i + 1, q: mc(id), ans, ok, time: 30, at: at + i })) });

(async () => {
  const browser = await chromium.launch();

  // 1. 空账号
  let s = await summaryOf(browser, {});
  check('empty: 0 answered, accuracy hidden, 0 to review', s.answered === 0 && s.firstTry.pct === null && s.toReview === 0, JSON.stringify(s));

  // 2. 全空白的 Practice Test 1（98 题），旧版本还在 sat-progress-v1 里写了 98 条 lastCorrect:false
  const blank98 = mockAttempt('mock-1.json', Array.from({ length: 98 }, (_, i) => [`mock1-x-${i}`, null, false]));
  const legacy98 = Object.fromEntries(blank98.detail.map((d) => [d.q.id, { tries: 1, lastCorrect: false }]));
  s = await summaryOf(browser, { 'sat-mock-attempts-v1': [blank98], 'sat-progress-v1': legacy98 });
  check('blank 98-question test: 0 answered', s.answered === 0, JSON.stringify(s));
  check('blank 98-question test: 0 to review', s.toReview === 0);
  check('blank 98-question test: accuracy hidden', s.firstTry.pct === null && s.firstTry.n === 0);
  check('blank 98-question test: reported as a blank test', s.blankTests.length === 1 && s.blankTests[0].n === 98);

  // 3. 首次正确率看第一次非空白作答；待复习看最近一次非空白作答
  const answers = [
    { id: 'p1', ans: 'B', ok: false, t: T + 1 }, { id: 'p1', ans: 'A', ok: true, t: T + 2 },   // 错 → 对
    { id: 'p2', ans: 'A', ok: true, t: T + 3 }, { id: 'p2', ans: 'C', ok: false, t: T + 4 },   // 对 → 错
  ];
  s = await summaryOf(browser, { 'sat-answers-v1': answers });
  check('retry: 2 answered, 4 answers', s.answered === 2 && s.answers === 4, JSON.stringify(s));
  check('retry: first-try 1 of 2 (redo does not change it)', s.firstTry.ok === 1 && s.firstTry.n === 2);
  check('retry: review follows the latest answer (p2 only)', s.toReview === 1 && s.review[0] === 'p2');

  // 4. 同一套模考里有答的也有空白的；空白之后在做题页答对
  const mixed = mockAttempt('mock-1.json', [['m1', 'A', true], ['m2', 'B', false], ['m3', null, false]], T + 10);
  s = await summaryOf(browser, { 'sat-mock-attempts-v1': [mixed], 'sat-answers-v1': [{ id: 'm3', ans: 'A', ok: true, t: T + 100 }] });
  check('mixed test: blank item only counts once it is really answered', s.answered === 3 && s.firstTry.n === 3 && s.firstTry.ok === 2, JSON.stringify(s));
  check('mixed test: the wrong answered item is to review', s.toReview === 1 && s.review[0] === 'm2');
  check('mixed test: not reported as a blank test', s.blankTests.length === 0);

  // 5. 第一次是在模考（答错），之后在做题页答对：首次结果按时间，不按来源
  s = await summaryOf(browser, { 'sat-mock-attempts-v1': [mockAttempt('mock-1.json', [['x1', 'B', false]], T + 50)], 'sat-answers-v1': [{ id: 'x1', ans: 'A', ok: true, t: T + 60 }] });
  check('first try is chronological across practice and tests', s.firstTry.ok === 0 && s.firstTry.n === 1 && s.toReview === 0, JSON.stringify(s));

  // 6. 老记录：只有 sat-progress-v1、没有明细；很早的练习记录没有 ans 字段
  s = await summaryOf(browser, { 'sat-progress-v1': { old1: { tries: 2, lastCorrect: false }, old2: { tries: 1, lastCorrect: true } }, 'sat-answers-v1': [{ id: 'old3', ok: true, t: T }] });
  check('legacy progress-only records are kept as answered', s.answered === 3, JSON.stringify(s));
  check('legacy wrong record stays to review', s.toReview === 1 && s.review[0] === 'old1');
  check('legacy records without a first answer stay out of accuracy', s.firstTry.n === 1 && s.firstTry.ok === 1);

  // 7. 演示模考不算
  s = await summaryOf(browser, { 'sat-mock-attempts-v1': [mockAttempt('demo.json', [['demo-1', 'A', true], ['demo-2', 'B', false]])] });
  check('demo test is excluded', s.answered === 0 && s.toReview === 0, JSON.stringify(s));

  // 8. 样本量门槛（2027-01-01 起）：4 道审核过的题不显示百分比，5 道显示
  const n9 = Array.from({ length: 4 }, (_, i) => ({ id: 'n' + i, ans: 'A', ok: i % 3 !== 0, t: T + i }));
  s = await summaryOf(browser, { 'sat-answers-v1': n9 });
  check('4 questions: accuracy hidden', s.firstTry.pct === null && s.firstTry.n === 4, JSON.stringify(s.firstTry));
  s = await summaryOf(browser, { 'sat-answers-v1': n9.concat({ id: 'n9', ans: 'A', ok: true, t: T + 9 }) });
  check('5 questions: accuracy shown (3/5 = 60%)', s.firstTry.pct === 60, JSON.stringify(s.firstTry));

  // 9. 下一步：有错题时一次最多复习 5 道
  {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: 'w' + i, domain: 'algebra', ans: 'B', ok: false, t: T + i }));
    const ctx = await ctxWith(browser, { 'sat-answers-v1': many, 'sat-dashboard-v1': { hideOnboard: true, scores: [] } });
    const p = await ctx.newPage(); await p.goto(BASE + 'index.html');
    const a = await p.evaluate(() => Plan.next());
    check('next step: 12 mistakes → review a batch of 5', a.kind === 'review' && /5/.test(a.title) && /12/.test(a.why) && a.href === 'mistakes.html#untagged', JSON.stringify(a));
    const hero = await p.evaluate(() => ({ title: document.getElementById('hero-title').textContent, nums: [...document.querySelectorAll('#hero-stats b')].map((x) => x.textContent), main: document.getElementById('cta-main').textContent, note: document.getElementById('hero-note').textContent, sub: document.getElementById('hero-sub').hidden }));
    check('home hero: centered welcome back with stats.js numbers 12 / 0% / 12', hero.nums.join() === '12,0%,12' && hero.sub, JSON.stringify(hero));
    check('home hero: main button is the next step, with its reason', hero.main === a.title && hero.note === a.why, JSON.stringify(hero));
    await ctx.close();
  }
  {
    const ctx = await ctxWith(browser, {});
    const p = await ctx.newPage(); await p.goto(BASE + 'index.html');
    const a = await p.evaluate(() => Plan.next());
    check('next step: no data → practice, the diagnostic is optional', a.kind === 'practice' && a.href === 'practice.html#algebra', JSON.stringify(a));
    await ctx.close();
  }

  // ---------- 真实流程 ----------
  // A. 在模考页把 Practice Test 1 四个模块都空着交卷
  {
    const ctx = await ctxWith(browser, {});
    const p = await ctx.newPage();
    await p.goto(BASE + 'mock.html');
    const idx = await p.evaluate(async () => (await (await fetch('tests/index.json')).json()).tests.findIndex((x) => x.file === 'mock-1.json'));
    await p.click(`[data-start="${idx}"]`);
    await p.click('#begin');
    for (let i = 0; i < 400; i++) {
      const done = await p.evaluate(() => !localStorage.getItem('sat-mock-state-v1') && JSON.parse(localStorage.getItem('sat-mock-attempts-v1') || '[]').length > 0);
      if (done) break;
      for (const sel of ['.ui-modal .ui-primary:visible', '#go:visible', '#resume-test:visible', '#next:visible']) {
        if (await p.locator(sel).count()) { await p.click(sel); break; }
      }
    }
    await p.goto(BASE + 'index.html');
    const st = await p.evaluate(() => ({ prog: Object.keys(JSON.parse(localStorage.getItem('sat-progress-v1') || '{}')).length, s: Stats.summary(), goals: JSON.parse(localStorage.getItem('sat-activity-v1') || '{}') }));
    check('UI blank test: nothing written to the mistake list (sat-progress-v1)', st.prog === 0, `progress keys ${st.prog}`);
    check('UI blank test: summary 0 / — / 0', st.s.answered === 0 && st.s.firstTry.pct === null && st.s.toReview === 0);
    const q = Object.values(st.goals).reduce((a, d) => a + (d.questions || 0), 0);
    check('UI blank test: daily Questions goal not increased', q === 0, `questions ${q}`);
    const home = await p.evaluate(() => ({ statsHidden: document.getElementById('hero-stats').hidden, text: document.getElementById('hero').innerText }));
    check('UI blank test: home does not show 98 / 0% / 98 (first-visit hero stays)', home.statsHidden && !/98/.test(home.text), home.text.slice(0, 120));
    await p.goto(BASE + 'mistakes.html');
    await p.waitForTimeout(1500);
    const mis = await p.evaluate(() => document.body.innerText.match(/98/g)?.length || 0);
    check('UI blank test: Mistakes page does not list the 98 blanks', mis === 0);
    await ctx.close();
  }
  // B. 数学诊断：答 3 道（第一题选 A、第二题选 B……），其余空着
  {
    const ctx = await ctxWith(browser, {});
    const p = await ctx.newPage();
    await p.goto(BASE + 'mock.html');
    const idx = await p.evaluate(async () => (await (await fetch('tests/index.json')).json()).tests.findIndex((x) => x.file === 'diagnostic-math.json'));
    await p.click(`[data-start="${idx}"]`);
    await p.click('#begin');
    for (let k = 0; k < 3; k++) {
      await p.waitForSelector('#next:visible');
      if (await p.locator('.choices button, .choices .choice').count()) await p.locator('.choices button, .choices .choice').first().click();
      else await p.locator('input[type=text], input:not([type])').first().fill('1');
      await p.click('#next');
    }
    for (let i = 0; i < 100; i++) {
      const done = await p.evaluate(() => !localStorage.getItem('sat-mock-state-v1') && JSON.parse(localStorage.getItem('sat-mock-attempts-v1') || '[]').length > 0);
      if (done) break;
      for (const sel of ['.ui-modal .ui-primary:visible', '#go:visible', '#next:visible']) { if (await p.locator(sel).count()) { await p.click(sel); break; } }
    }
    await p.goto(BASE + 'index.html');
    const st = await p.evaluate(() => {
      const a = JSON.parse(localStorage.getItem('sat-mock-attempts-v1'))[0];
      const real = a.detail.filter((d) => !Stats.isBlank(d.ans));
      // 题库小的时候诊断可能用同一道题填两个题位：按不同题目算
      // 诊断题位在题库不够时会用演示题（demo- 开头）补上，演示题不算
      const last = new Map(); for (const d of real) if (!Stats.isDemo(d.q.id)) last.set(d.q.id, d.ok);
      return { real: real.length, ids: last.size, wrongIds: [...last.values()].filter((ok) => !ok).length, ok: real.filter((d) => d.ok).length, prog: Object.keys(JSON.parse(localStorage.getItem('sat-progress-v1') || '{}')).length, s: Stats.summary(), goals: JSON.parse(localStorage.getItem('sat-activity-v1') || '{}') };
    });
    const q = Object.values(st.goals).reduce((a, d) => a + (d.questions || 0), 0);
    check('UI partial diagnostic: 3 answers recorded, answered = distinct non-demo questions', st.real === 3 && st.s.answered === st.ids, JSON.stringify({ real: st.real, ids: st.ids, answered: st.s.answered }));
    check('UI partial diagnostic: only answered items enter the mistake list', st.prog === st.ids, `progress keys ${st.prog}`);
    check('UI partial diagnostic: to review = answered wrong only', st.s.toReview === st.wrongIds, `wrong ${st.wrongIds}, review ${st.s.toReview}`);
    check('UI partial diagnostic: Questions goal +3', q === 3, `questions ${q}`);
    await ctx.close();
  }
  // C. 做题页：一道题先答错再答对
  {
    const ctx = await ctxWith(browser, {});
    const p = await ctx.newPage();
    await p.goto(BASE + 'practice.html');
    await p.waitForSelector('.choice:not([disabled])', { timeout: 10000 });
    const qid = await p.evaluate(() => document.querySelector('[data-qid]')?.dataset.qid || null);
    const ans = await p.evaluate(async () => { const qs = await (await fetch('questions.json')).json(); return (qs.questions || qs); });
    const cur = await p.evaluate(() => JSON.parse(localStorage.getItem('sat-answers-v1') || '[]').length);
    // 先选一个错的选项
    const choices = await p.locator('.choice').count();
    let wrongIdx = 0, rightIdx = 0;
    const first = await p.evaluate(() => document.querySelector('.qtext, .question, #question')?.textContent || '');
    const q0 = ans.find((x) => first && x.question && first.includes(x.question.slice(0, 30))) || null;
    if (q0 && q0.type === 'multiple_choice') { rightIdx = q0.choices.findIndex((c) => c.label === q0.answer); wrongIdx = (rightIdx + 1) % choices; }
    await p.click(`.choice >> nth=${wrongIdx}`); await p.click('#submit'); await p.waitForSelector('.result');
    const id = await p.evaluate(() => JSON.parse(localStorage.getItem('sat-answers-v1')).slice(-1)[0].id);
    const okFirst = await p.evaluate(() => JSON.parse(localStorage.getItem('sat-answers-v1')).slice(-1)[0].ok);
    await p.goto(BASE + 'practice.html#q-' + encodeURIComponent(id));
    await p.waitForSelector('.choice:not([disabled])', { timeout: 10000 });
    const q1 = await p.evaluate(async (id) => { const d = await (await fetch('questions.json')).json(); return (d.questions || d).find((x) => x.id === id); }, id);
    const ri = q1.choices.findIndex((c) => c.label === q1.answer);
    await p.click(`.choice >> nth=${ri}`); await p.click('#submit'); await p.waitForSelector('.result');
    const s2 = await p.evaluate(() => Stats.summary());
    check('UI practice: first answer wrong', okFirst === false, `first ok=${okFirst}`);
    check('UI practice redo: first-try stays 0 of 1, review clears', s2.firstTry.n === 1 && s2.firstTry.ok === 0 && s2.toReview === 0, JSON.stringify(s2));
    const txt = await p.textContent('#stats');
    check('UI practice: header counts match stats.js', /1/.test(txt) && /0/.test(txt), txt);
    await ctx.close();
  }

  await browser.close();
  console.log(results.join('\n'));
  const fails = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})();
