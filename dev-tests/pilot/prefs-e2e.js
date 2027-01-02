// 学习语言偏好的浏览器测试：首次设置引导、跳过、设置页、单题解析切换、试点账号云端同步（不覆盖、迁移访客设置）、语言使用记录。
// 用法和 e2e.js 一样：先重启 node dev-tests/pilot/fake-supabase.js（每次都从空数据开始），网站目录 python3 -m http.server 8000，再 node dev-tests/pilot/prefs-e2e.js
const { chromium } = require('playwright');
const BASE = 'http://localhost:8000/';
const FAKE = 'http://localhost:54321';
const CONFIG = `window.SAT_SUPABASE = { url: '${FAKE}', key: 'test-key', pilotEmailDomain: 'pilot.test', requireLogin: false };`;
const P01 = 'a0000000-0000-4000-8000-000000000001', P02 = 'a0000000-0000-4000-8000-000000000002';
const results = [];
const check = (name, cond, extra = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
const db = () => fetch(FAKE + '/__db').then((r) => r.json());
const prefsOf = (d, uid) => d.prefs.find((r) => r.user_id === uid);
const local = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('sat-prefs-v1') || 'null'));

const errors = [];
async function newPage(browser) {
  const ctx = await browser.newContext();
  await ctx.route(/\/supabase-config\.js(\?|$)/, (r) => r.fulfill({ contentType: 'application/javascript', body: CONFIG }));
  await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr|dictionaryapi/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return page;
}
// 网站语言在页面最上面的横条里选；解析和单词在设置页选
async function choose(page, { ui, ex, vo }) {
  await page.click(`#pf-ask [data-l=${ui}]`); await page.waitForTimeout(600);
  await page.goto(BASE + 'settings.html'); await page.waitForSelector('#settings-fields input');
  await page.check(`input[name=pf-explanation_language][value=${ex}]`);
  await page.check(`input[name=pf-vocabulary_language][value=${vo}]`);
  await page.click('#settings-save'); await page.waitForTimeout(800);
}
async function login(page, id, pass, next = 'index.html') {
  await page.goto(BASE + 'login.html?next=' + next);
  await page.fill('#l-id', id); await page.fill('#l-pass', pass);
  await page.click('#l-go');
  await page.waitForURL(new RegExp('8000/' + next.replace('.', '\\.')));
}
async function answerFirst(page) {
  await page.waitForSelector('.choice:not([disabled])', { timeout: 10000 });
  await page.click('.choice >> nth=1');
  await page.click('#submit');
  await page.waitForSelector('.result .xl');
}

(async () => {
  const browser = await chromium.launch();

  // 1. 访客第一次打开首页：只有一行网站语言，不弹窗、不自动开始导览
  let page = await newPage(browser);
  await page.goto(BASE + 'index.html');
  await page.waitForSelector('#pf-ask', { timeout: 8000 }); await page.waitForTimeout(1000);
  check('第一次打开首页只问网站语言，没有弹窗和导览', await page.isVisible('#pf-ask') && !(await page.$('.pf-dialog, .ui-modal-bg, .tour-layer, .ui-hint')));
  check('不回答也能直接用页面', await page.evaluate(() => { const r = document.getElementById('cta-main').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.id === 'cta-main'; }));
  check('还没选时界面默认英文', (await page.getAttribute('html', 'lang')) === 'en');
  await choose(page, { ui: 'zh', ex: 'both', vo: 'zh' });
  let lp = await local(page);
  check('保存后界面换成中文', (await page.getAttribute('html', 'lang')) === 'zh-CN');
  check('三项偏好存在本地', lp.ui_language === 'zh' && lp.explanation_language === 'both' && lp.vocabulary_language === 'zh' && lp.onboarding_completed, JSON.stringify(lp));
  await page.goto(BASE + 'index.html'); await page.waitForTimeout(800);
  check('设置过就不再问', !(await page.$('#pf-ask')));
  check('顶栏有「设置」入口', await page.isVisible('.topnav a[href="settings.html"]'));
  await page.goto(BASE + 'dashboard.html'); await page.waitForTimeout(800);
  check('换页面也不再问，也没有导览', !(await page.$('#pf-ask, .tour-layer')));
  check('访客偏好不上传', (await db()).prefs.length === 0);

  // 2. 做题页：题目始终英文；解析按偏好双语显示，单题切换不改全局设置
  await page.goto(BASE + 'practice.html');
  await answerFirst(page);
  check('做题页界面仍是英文（考试界面固定英文）', (await page.getAttribute('html', 'lang')) === 'en');
  check('题目是英文', /Which choice completes the text/.test(await page.textContent('.question, .stem, #card')));
  check('在设置里选过解析语言，看解析时不再问', !(await page.$('.xl-ask')));
  let shown = await page.$$eval('.result .xl-lang', (els) => els.map((e) => e.lang));
  check('按偏好显示双语解析（EN + 中）', shown.join(',') === 'en,zh-CN', shown.join(','));
  await page.click('.result .xl-seg button[data-xl=en]');
  shown = await page.$$eval('.result .xl-lang', (els) => els.map((e) => e.lang));
  check('单题切到 EN 只显示英文', shown.join(',') === 'en' && /contrast/.test(await page.textContent('.result .xl-body')), shown.join(','));
  check('单题切换不改全局设置', (await local(page)).explanation_language === 'both');
  await page.click('.result .xl-seg button[data-xl=zh]');
  check('单题切到中文', /转折/.test(await page.textContent('.result .xl-body')) && !/contrast/.test(await page.textContent('.result .xl-body')));
  // 没有英文解析的题：选英文时显示中文并提示
  const fallback = await page.evaluate(() => {
    const d = document.createElement('div');
    d.innerHTML = Explain.explain({ id: 'x', explanation: '只有中文' }, { source: 'practice' });
    return { note: d.querySelector('.xl-note')?.textContent || '', disabled: d.querySelectorAll('.xl-seg button:disabled').length };
  });
  check('没有英文解析时显示中文并提示，切换按钮不可用', /只有中文解析|English explanation coming soon/.test(fallback.note) && fallback.disabled === 3, JSON.stringify(fallback));
  // 单词：偏好「中文意思 + 英文例句」
  const word = await page.evaluate(() => Explain.wordHtml({ word: 'expansive', zh: '宽敞的', en: 'covering a wide area', example: 'an expansive room' }));
  check('单词按偏好显示中文意思 + 英文例句，不显示英文释义', /宽敞的/.test(word) && /an expansive room/.test(word) && !/covering a wide area/.test(word));
  check('访客的语言使用不记录', (await page.evaluate(() => localStorage.getItem('sat-sync-lang-v1'))) === null);

  // 3. 模考页不问网站语言（即使没设置过）
  const pageM = await newPage(browser);
  await pageM.goto(BASE + 'mock.html'); await pageM.waitForTimeout(1500);
  check('模考页不问网站语言', !(await pageM.$('#pf-ask')));
  await pageM.context().close();

  // 4. 用到时再问：选英文界面 → 第一次看到解析时问解析语言 → 只问一次；做错第一道题时说明错题去哪了
  const pageS = await newPage(browser);
  await pageS.goto(BASE + 'goals.html');
  await pageS.click('#pf-ask [data-l=en]'); await pageS.waitForTimeout(400);
  check('选英文：横条收起，不重新打开页面', (await pageS.getAttribute('html', 'lang')) === 'en' && !(await pageS.$('#pf-ask')));
  await pageS.goto(BASE + 'practice.html'); await pageS.waitForSelector('.ui-hint');
  check('第一次做题只出现一条小提示', (await pageS.$$('.ui-hint')).length === 1);
  await pageS.click('.ui-hint button'); await pageS.waitForTimeout(600);
  check('关掉以后不会接着弹下一条', !(await pageS.$('.ui-hint')));
  await pageS.click('.choice >> nth=0'); await pageS.click('#submit');
  await pageS.waitForSelector('.xl-ask');
  check('不回答也能看到解析', await pageS.isVisible('.xl .xl-body'));
  check('第一次做错：说明在错题本里', await pageS.isVisible('.first-wrong a[href="mistakes.html"]'));
  await pageS.click('.xl-ask [data-ask=both]');
  lp = await local(pageS);
  check('选了双语：存为偏好，查单词也跟着用', lp.ui_language === 'en' && lp.explanation_language === 'both' && lp.vocabulary_language === 'both' && lp.onboarding_completed, JSON.stringify(lp));
  check('这道题的解析马上变成双语', (await pageS.$$('.xl .xl-lang')).length === 2 && !(await pageS.$('.xl-ask')));
  await pageS.reload(); await pageS.waitForSelector('.choice:not([disabled])'); await pageS.waitForTimeout(1200);
  check('下一次来才出现第二条小提示', (await pageS.$$('.ui-hint')).length === 1);
  await pageS.click('.ui-hint button');
  await pageS.click('.choice >> nth=0'); await pageS.click('#submit'); await pageS.waitForSelector('.result .xl');
  check('解析语言和错题本的说明都只出现一次', !(await pageS.$('.xl-ask, .first-wrong')));
  await pageS.goto(BASE + 'dashboard.html'); await pageS.click('.nav-help');
  check('点「帮助」才打开导览', await pageS.isVisible('.tour-card'));
  await pageS.context().close();

  // 5. 已有试点账号第一次登录：云端没有记录 → 把这台设备上访客的设置带上去
  await login(page, 'p01', 'pass-p01');
  await page.waitForTimeout(1000);
  let d = await db();
  let sp = prefsOf(d, P01);
  check('P01 登录时访客设置迁移到云端', sp && sp.ui_language === 'zh' && sp.explanation_language === 'both' && sp.vocabulary_language === 'zh' && sp.onboarding_completed, JSON.stringify(sp));
  check('P01 登录后不再问', !(await page.$('#pf-ask')));
  // 语言使用记录：P01 切换解析
  await page.goto(BASE + 'practice.html');
  await answerFirst(page);
  await page.click('.result .xl-seg button[data-xl=zh]');
  await page.waitForTimeout(2000);
  d = await db();
  const ev = d.langEvents.filter((e) => e.user_id === P01 && e.event === 'explanation_view');
  check('记录按偏好显示的解析语言（default, both）', ev.some((e) => e.trigger === 'default' && e.language === 'both' && e.question_id === 'rw-cs-0001'), JSON.stringify(ev));
  check('记录学生自己切换（toggle, zh）', ev.some((e) => e.trigger === 'toggle' && e.language === 'zh'));
  check('待上传数字不算语言记录', !/to upload/.test(await page.textContent('#pilot-badge .pilot-sync')));
  // 设置页改偏好 → 云端更新
  await page.goto(BASE + 'settings.html');
  await page.waitForSelector('#settings-fields input');
  check('设置页显示当前偏好', await page.isChecked('input[name=pf-explanation_language][value=both]'));
  await page.check('input[name=pf-explanation_language][value=en]');
  await page.click('#settings-save');
  await page.waitForFunction(() => /账号|account/.test(document.querySelector('.ui-toast')?.textContent || '')); // 保存结果用 ui.js 的提示条显示
  sp = prefsOf(await db(), P01);
  check('设置页修改后同步到云端', sp.explanation_language === 'en' && sp.ui_language === 'zh', JSON.stringify(sp));
  // 退出：访客的设置放回
  await page.click('#pilot-badge .pilot-out'); await page.waitForURL(/login\.html/);
  lp = await local(page);
  check('退出后变回访客自己的设置', lp && lp.explanation_language === 'both', JSON.stringify(lp));

  // 6. P01 换一台设备，那台设备上访客选的是全英文 → 以云端为准，不覆盖
  const page2 = await newPage(browser);
  await page2.goto(BASE + 'index.html'); await page2.click('#pf-ask [data-l=en]'); await page2.waitForTimeout(400);
  await login(page2, 'p01', 'pass-p01');
  await page2.waitForTimeout(1000);
  sp = prefsOf(await db(), P01);
  lp = await local(page2);
  check('换设备登录：云端设置没被新设备覆盖', sp.ui_language === 'zh' && sp.explanation_language === 'en' && sp.vocabulary_language === 'zh', JSON.stringify(sp));
  check('换设备登录：本地用云端的设置，界面中文', lp.ui_language === 'zh' && lp.explanation_language === 'en' && (await page2.getAttribute('html', 'lang')) === 'zh-CN', JSON.stringify(lp));

  // 7. P02 在新设备上第一次登录（没有访客设置，云端也没有）→ 问网站语言，选好后存到云端
  const page3 = await newPage(browser);
  await login(page3, 'p02', 'pass-p02', 'dashboard.html');
  await page3.waitForSelector('#pf-ask', { timeout: 8000 });
  check('已建好的账号第一次登录也问网站语言', await page3.isVisible('#pf-ask'));
  await choose(page3, { ui: 'en', ex: 'zh', vo: 'both' });
  await page3.waitForTimeout(700);
  sp = prefsOf(await db(), P02);
  check('P02 的选择存到云端', sp && sp.ui_language === 'en' && sp.explanation_language === 'zh' && sp.vocabulary_language === 'both' && sp.onboarding_completed, JSON.stringify(sp));
  d = await db();
  check('记录首次设置（preferences_set, save）', d.langEvents.some((e) => e.user_id === P02 && e.event === 'preferences_set' && e.trigger === 'save'));
  check('P01 的云端设置没被 P02 影响', prefsOf(d, P01).explanation_language === 'en');

  // 8. 离线改设置，联网后上传（本地更新的修改不会被旧的云端值盖掉）
  await page3.goto(BASE + 'dashboard.html'); await page3.waitForTimeout(800);
  await page3.context().setOffline(true);
  await page3.evaluate(() => Prefs.set({ vocabulary_language: 'zh' }).saved);
  const dirty = (await local(page3))._dirty;
  await page3.context().setOffline(false);
  await page3.goto(BASE + 'dashboard.html'); await page3.waitForTimeout(1500);
  sp = prefsOf(await db(), P02);
  check('离线改的设置先标记待上传，联网后上传', dirty === true && sp.vocabulary_language === 'zh', JSON.stringify(sp));

  check('页面无 JS 报错', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(results.join('\n'));
  const bad = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - bad} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
