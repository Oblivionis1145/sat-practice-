// 考试日期：分清「下一次官方 SAT」和「学生自己选的日期」；诊断是选做的。本地浏览器，不联网：
//   python3 -m http.server 8000 &   node dev-tests/stats/exam-date-e2e.js
const { chromium } = require('playwright');
const fixture = require('../fixtures/approve-all');
const BASE = 'http://localhost:8000/';
const results = [], errors = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  — ' + JSON.stringify(extra)}`);

(async () => {
  const browser = await chromium.launch();
  async function open(file, { dash = {}, lang = 'zh', open: all = false } = {}) {
    const ctx = await browser.newContext();
    if (all) await fixture.install(ctx);
    await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
    await ctx.clock.setFixedTime(new Date('2027-01-10T09:00:00'));
    await ctx.addInitScript(([d, l]) => {
      if (localStorage.getItem('init')) return; localStorage.setItem('init', '1');
      localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: l, explanation_language: l, vocabulary_language: l, onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' }));
      localStorage.setItem('sat-ui-lang', l); localStorage.setItem('sat-tips-v1', '{"all":true}');
      localStorage.setItem('sat-dashboard-v1', JSON.stringify(d));
    }, [dash, lang]);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(BASE + file); await p.waitForTimeout(700);
    return p;
  }
  const txt = (p, s) => p.innerText(s);

  // 没选日期
  let p = await open('dashboard.html');
  let top = await txt(p, '#topline'), lab = await txt(p, '#home-cd-label');
  check('没选日期：写明是下一次官方 SAT', /下一次官方 SAT/.test(top) && /下一次官方 SAT/.test(lab), [top, lab]);
  check('没选日期：不说成「你的考试」', !/你的考试：|距离你的考试/.test(top + lab), [top, lab]);
  check('没选日期：给出选日期的链接', /选你的考试日期/.test(top));
  check('没选日期：考前计划不按官方日期报周数', /先设置考试日期/.test(await txt(p, '#more')));
  await p.context().close();
  p = await open('performance.html');
  check('下拉框不替学生选好', (await p.inputValue('#cd-official')) === '');
  check('计划写明按哪个日期算', /你还没选考试日期/.test(await txt(p, '#advice')), await txt(p, '#advice'));
  // 选一个官方日期
  await p.evaluate(() => { document.getElementById('exam-edit').open = true; });
  await p.selectOption('#cd-official', '2027-05-01'); await p.waitForTimeout(200);
  check('选了以后：标成你选的', /你选的官方考试/.test(await txt(p, '#cd-date')) && (await txt(p, '#cd-label')) === '距离你的考试', await txt(p, '#cd-date'));
  check('计划改按选的日期', !/你还没选考试日期/.test(await txt(p, '#advice')));
  await p.goto(BASE + 'dashboard.html'); await p.waitForTimeout(600);
  top = await txt(p, '#topline');
  check('看板显示你的考试和修改链接', /你的考试：5月1日/.test(top) && /修改/.test(top), top);
  // 清除
  await p.goto(BASE + 'performance.html'); await p.evaluate(() => { document.getElementById('exam-edit').open = true; });
  await p.click('#cd-reset'); await p.waitForTimeout(200);
  check('清除以后回到下一次官方 SAT', /不是你选的日期/.test(await txt(p, '#cd-date')) && !(await p.evaluate(() => JSON.parse(localStorage.getItem('sat-dashboard-v1')).examDate)));
  await p.context().close();
  // 自定义、已经过去的日期
  p = await open('performance.html', { dash: { examDate: '2027-03-20' } });
  check('自己填的日期：标成你选的日期', /你选的日期/.test(await txt(p, '#cd-date')) && !/不是你选的/.test(await txt(p, '#cd-date')));
  await p.context().close();
  p = await open('dashboard.html', { dash: { examDate: '2026-12-05' } });
  top = await txt(p, '#topline');
  check('选的日期过了：说明已经过了，不悄悄换成别的', /已经过了/.test(top) && /下一次官方 SAT/.test(top), top);
  check('过去的日期还留着，没有被改写', await p.evaluate(() => JSON.parse(localStorage.getItem('sat-dashboard-v1')).examDate === '2026-12-05'));
  await p.context().close();
  p = await open('dashboard.html', { lang: 'en' });
  top = await txt(p, '#topline');
  check('英文界面同样分清', /Next official SAT/.test(top) && !/Your test:/.test(top) && !/[\u4e00-\u9fff]/.test(top), top);
  await p.context().close();

  // 诊断选做（当作题都审核过）
  p = await open('dashboard.html', { open: true });
  const tasks = await p.$$eval('#tasks .kp-t', (l) => l.map((x) => x.textContent));
  check('没有数据：第一项是练习，诊断标明选做', /^练/.test(tasks[0]) && tasks.some((x) => /诊断（选做）/.test(x)), tasks);
  check('标题和主按钮不把诊断算成必须做的', /1 件事/.test(await txt(p, '#hero-title')) && !/诊断/.test(await txt(p, '#td-start')), [await txt(p, '#hero-title'), await txt(p, '#td-start')]);
  await p.click('#skip-diag'); await p.waitForTimeout(200);
  check('可以关掉诊断提醒', !/诊断/.test(await txt(p, '#tasks')));
  await p.context().close();

  check('页面没有报错', !errors.length, errors);
  await browser.close();
  console.log(results.join('\n'));
  const fails = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})();
