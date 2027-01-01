// 系统检查的回归测试（2026-12-26）：模考进度不丢、换设备拉回的模考有题目内容、错题本公式能显示、做题页不会重复交同一题。
// 运行：在网站目录 python3 -m http.server 8000，然后 node dev-tests/system/system-e2e.js [katex 的 dist 文件夹]
// 不联网、不需要假 Supabase。传了 katex 文件夹（npm pack katex@0.16.9 解开后的 package/dist）才检查公式渲染。
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '../..');
const BASE = 'http://localhost:8000/';
const KATEX = process.argv[2];
const json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const results = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || extra === undefined ? '' : '  — ' + JSON.stringify(extra)}`);

const SEED = {
  'sat-prefs-v1': { ui_language: 'zh', explanation_language: 'zh', vocabulary_language: 'both', onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' },
  'sat-tour-v1': { version: 1, status: 'finished' }, 'sat-tips-v1': { 'practice-annotate': 1, 'practice-filters': 1 },
};
const NOW = Date.now();
const progress = (over) => ({ testFile: 'mock-1.json', title: 'OLD', phase: 'module', sec: 0, mod: 'm1', q: 0, answers: { '0.m1': { a: 'B' } }, flags: {}, routes: {}, deadline: NOW + 1e6, startedAt: 1, ...over });
const slim = (q) => ({ id: q.id, section: q.section, domain: q.domain, skill: q.skill, difficulty: q.difficulty });
const rw = json('tests/mock-1.json').sections[0].modules.m1.questions.filter((q) => typeof q === 'object').slice(0, 3);
const attempt = (over, qs = rw.map(slim)) => ({ rid: 'r1', title: 'Practice Test 1', file: 'mock-1.json', at: NOW - 1e6, scores: { reading_writing: null }, total: null,
  count_reading_writing: { c1: 0, n1: qs.length, c2: 0, n2: 0 }, detail: qs.map((q, i) => ({ sec: q.section, mod: 'm1', n: i + 1, q, ans: 'Z', ok: false, time: 9, at: NOW - 1e6, uid: 'u' + i })), ...over });
const PULLED = attempt({ pulled: true, slim: true });

(async () => {
  const browser = await chromium.launch();
  async function open(seed, url) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
    await ctx.route((u) => !u.href.startsWith(BASE), (r) => {
      const m = KATEX && r.request().url().match(/KaTeX\/[\d.]+\/(.+)$/);
      return m && fs.existsSync(path.join(KATEX, m[1])) ? r.fulfill({ path: path.join(KATEX, m[1]) }) : r.abort();
    });
    await require('../fixtures/approve-all').install(ctx); // 当作全部题目都人工审核过
    await ctx.addInitScript((s) => { if (localStorage.getItem('seeded')) return; localStorage.setItem('seeded', '1'); for (const k in s) localStorage.setItem(k, JSON.stringify(s[k])); }, { ...SEED, ...seed });
    const p = await ctx.newPage();
    p.errors = [];
    p.on('pageerror', (e) => p.errors.push(e.message));
    p.get = (k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x)), k);
    await p.goto(BASE + url);
    return p;
  }
  const S = 'sat-mock-state-v1';
  const tests = {
    async '休息已结束后再回来'() {
      const p = await open({ [S]: progress({ phase: 'break', mod: 'm2_harder', routes: { 0: 'm2_harder' }, breakEnd: NOW - 1000 }) }, 'mock.html');
      await p.click('#resume'); await p.waitForTimeout(700);
      const a = await p.textContent('#timer'); await p.waitForTimeout(1600);
      check('休息结束后回来：进入数学第 1 模块，计时在走', a !== await p.textContent('#timer') && /Module 1: Math/.test(await p.textContent('#x-title')) && !p.errors.length, { a, e: p.errors });
    },
    async '丢弃的模考不会复活'() {
      const p = await open({}, 'mock.html#diagnostic-math');
      await p.click('#begin'); await p.click('.choice');
      await p.click('#more-btn'); await p.click('[data-go=exit]'); await p.click('.ui-modal .ui-primary');
      check('退出后进度还在', !!(await p.get(S))?.answers?.['0.m1']);
      await p.click('#discard'); await p.click('.ui-modal .ui-danger'); await p.waitForTimeout(200);
      await p.goto(BASE + 'goals.html');
      check('丢弃后离开页面，进度没有被写回来', (await p.get(S)) === null);
    },
    async '后台模考连不上时不删进度'() {
      const p = await open({ [S]: progress({ testFile: 'remote:abc' }) }, 'mock.html');
      await p.click('#resume'); await p.waitForTimeout(400);
      check('连不上数据库时点继续：进度保留，不报错', !!(await p.get(S)) && !p.errors.length, p.errors);
    },
    async '开始新模考前先问'() {
      const p = await open({ [S]: progress() }, 'mock.html');
      await p.click('[data-start="0"]'); await p.click('#begin'); await p.waitForSelector('.ui-modal');
      check('有没做完的模考时先确认', (await p.get(S)).title === 'OLD');
      await p.click('.ui-modal .ui-danger'); await p.waitForTimeout(200);
      check('确认后开始新的', (await p.get(S)).title !== 'OLD');
    },
    async '换设备拉回的模考'() {
      let p = await open({ 'sat-mock-attempts-v1': [PULLED] }, 'practice.html#wrong');
      await p.waitForSelector('.choice');
      check('只看错题：有题目和 4 个选项', await p.locator('.choice').count() === 4);
      p = await open({ 'sat-mock-attempts-v1': [PULLED] }, 'mistakes.html');
      await p.waitForSelector('#st-1 .question');
      check('错题本：有题目内容', (await p.textContent('#st-1 .question')).length > 20);
      p = await open({ 'sat-mock-attempts-v1': [PULLED] }, 'mock.html');
      await p.click('[data-att]'); await p.waitForSelector('details.rv');
      const txt = await p.textContent('details.rv');
      check('模考复盘：有题目和正确答案', txt.includes(`Correct: ${rw[0].answer}`) && await p.locator('details.rv .rv-choices li').count() === 12, txt.slice(0, 120));
      check('不改本机存的记录', !(await p.get('sat-mock-attempts-v1'))[0].detail[0].q.question);
    },
    async '重做已经做对的模考题'() {
      const id = rw[1].id;
      const p = await open({ 'sat-mock-attempts-v1': [PULLED], 'sat-answers-v1': [{ id, ans: rw[1].answer, ok: true, t: NOW }] }, 'practice.html#q-' + id);
      await p.waitForSelector('.choice');
      const plain = (s) => s.replace(/__/g, '').replace(/\s+/g, ' ').trim();
      check('「重做这道题」打开的就是这道题', plain(await p.textContent('#passage')).includes(plain(rw[1].passage).slice(0, 60)));
    },
    async '演示模考'() {
      const q = json('tests/demo.json').sections[0].modules.m1.questions.find((x) => typeof x === 'object');
      const p = await open({ 'sat-mock-attempts-v1': [attempt({ file: 'demo.json' }, [q])] }, 'mistakes.html');
      await p.waitForSelector('.mr-empty');
      check('演示模考的题不进错题本（和首页数字一致）', (await p.textContent('#n-practice')) === '' && await p.evaluate(() => Stats.summary().toReview) === 0);
    },
    async '做题页'() {
      const p = await open({}, 'practice.html#algebra');
      await p.waitForSelector('.choice');
      await p.evaluate(() => localStorage.setItem('sat-progress-v1', '{"other":{"tries":1,"lastCorrect":false}}'));
      await p.click('.choice'); await p.click('#submit');
      check('交题后不能再点 ABC 重交', await p.locator('#abc').isDisabled() && await p.locator('.result').count() === 1);
      check('不覆盖打开页面后同步来的记录', !!(await p.get('sat-progress-v1')).other);
    },
    async '错题本公式'() {
      const q = json('questions.json').questions.find((x) => /dfrac/.test(x.choices?.[0]?.text || ''));
      const p = await open({ 'sat-mock-attempts-v1': [attempt({ file: 'x.json' }, [q])] }, 'mistakes.html');
      await p.waitForSelector('#st-1 .question');
      check('公式里的命令没有被拆成单词', await p.evaluate(() => ![...document.querySelectorAll('#st-1 .wtok')].some((x) => /^[dt]?frac$|^left$|^right$/.test(x.dataset.w))));
      check('列表摘要没有 LaTeX 命令', !/\\/.test(await p.textContent('.mr-snip')), await p.textContent('.mr-snip'));
      if (KATEX) check('公式渲染出来了', await p.locator('#st-1 .katex').count() > 0 && await p.locator('#st-1 .katex-error').count() === 0);
      if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
    },
    async '查词'() {
      const p = await open({}, 'vocab.html');
      const r = await p.evaluate(async () => { const w = await WordKit.loadWords(); const hit = w.find((x) => /^[a-z]*[^aeiou][aeiou][bdgmnprt]$/.test(x.word)); return [hit.word, (await WordKit.lookup(hit.word + hit.word.slice(-1) + 'ed'))?.word]; });
      check('双写结尾的词形能查到原形', r[0] === r[1], r);
    },
  };
  await Promise.all(Object.entries(tests).map(async ([n, f]) => { try { await f(); } catch (e) { check(n, false, e.message.slice(0, 300)); } }));
  await browser.close();
  console.log(results.join('\n'));
  const bad = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})();
