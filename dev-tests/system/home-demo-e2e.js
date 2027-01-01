// 首页的互动示例：没读懂英文和不会做，走两条不同的路；不留下任何记录。本地浏览器，不联网：
//   python3 -m http.server 8000 &   node dev-tests/system/home-demo-e2e.js [截图文件夹]
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8000/', SHOTS = process.argv[2];
const results = [], errors = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  — ' + JSON.stringify(extra)}`);

(async () => {
  const browser = await chromium.launch();
  async function open(lang, size, theme) {
    const ctx = await browser.newContext({ viewport: size || { width: 1280, height: 900 }, colorScheme: theme || 'light' });
    await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
    await ctx.addInitScript((l) => {
      localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: l, explanation_language: l, vocabulary_language: l, onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' }));
      localStorage.setItem('sat-ui-lang', l);
    }, lang);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(BASE + 'index.html');
    await p.locator('.ed').scrollIntoViewIfNeeded();
    await p.waitForTimeout(900);
    return p;
  }
  const keys = (p) => p.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));

  let p = await open('zh');
  const before = await keys(p);
  check('一开始只有题目和四个选项', (await p.$$('#ed-choices button')).length === 4 && !(await p.isVisible('#ed-why')));
  await p.click('#ed-choices [data-c=A]');
  check('选错：标出正确答案，问卡在哪里', await p.isVisible('#ed-choices .bad') && /正确答案是 B/.test(await p.innerText('#ed-result')));
  await p.click('[data-path=english]');
  const eng = await p.innerText('#ed-path');
  await p.click('[data-word=modest]');
  check('没读懂英文：查词、拆句、存生词', /查卡住你的词/.test(eng) && /拆短/.test(eng) && /单词本/.test(eng), eng);
  check('点单词显示在这句话里的意思', /不大的/.test(await p.innerText('#ed-gloss')));
  if (SHOTS) await p.screenshot({ path: SHOTS + '/esl-zh.png' });
  await p.click('[data-path=skill]');
  const skill = await p.innerText('#ed-path');
  check('不会做：讲考点、排除、练同技能', /转折/.test(skill) && /排除/.test(skill) && /语境词义/.test(skill) && !/单词本/.test(skill), skill);
  check('两条路的链接不一样', (await p.getAttribute('#ed-path a', 'href')) === 'practice.html#skill-words-in-context');
  check('按钮读得出选中了哪条', (await p.getAttribute('[data-path=skill]', 'aria-pressed')) === 'true' && (await p.getAttribute('[data-path=english]', 'aria-pressed')) === 'false');
  await p.click('#ed-again');
  check('可以重新试', !(await p.isVisible('#ed-why')) && !(await p.$('#ed-choices .bad')));
  await p.keyboard.press('Tab');
  await p.keyboard.press('Enter');
  check('只用键盘也能选（选对也能看两条路）', /答对了/.test(await p.innerText('#ed-result')));
  check('没有写进任何记录', (await keys(p)) === before);
  await p.context().close();

  p = await open('en', { width: 375, height: 800 });
  await p.click('#ed-choices [data-c=C]');
  await p.click('[data-path=english]');
  await p.click('[data-word=although]');
  const txt = await p.innerText('section[aria-labelledby=h-problem]');
  check('英文界面没有漏翻译', !/[\u4e00-\u9fff]/.test(txt), txt);
  check('手机上不横向滚动，按钮够大', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.ed button')].every((b) => b.offsetHeight >= 44)));
  if (SHOTS) await p.locator('.ed').screenshot({ path: SHOTS + '/esl-m.png' });
  await p.context().close();

  p = await open('zh', null, 'dark');
  await p.click('#ed-choices [data-c=A]');
  await p.click('[data-path=skill]');
  await p.waitForTimeout(500);
  if (SHOTS) await p.screenshot({ path: SHOTS + '/esl-dark.png' });
  check('页面没有报错', !errors.length, errors);
  await browser.close();
  console.log(results.join('\n'));
  const fails = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})();
