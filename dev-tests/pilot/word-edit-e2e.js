// 单词本编辑释义：在「我的单词本」里改中文释义，保存到本机，试点账号换设备后也能拉回改过的释义。
// 运行（每次都要重新开一个干净的假 Supabase）：
//   node dev-tests/pilot/fake-supabase.js            （终端 1）
//   python3 -m http.server 8000                       （终端 2，在网站目录）
//   node dev-tests/pilot/word-edit-e2e.js             （终端 3）
const { chromium } = require('playwright');
const BASE = 'http://localhost:8000/';
const FAKE = 'http://localhost:54321';
const CONFIG = `window.SAT_SUPABASE = { url: '${FAKE}', key: 'test-key', pilotEmailDomain: 'pilot.test', requireLogin: false };
window.SAT_FLAGS = { showScoreEstimates: false };`;
const results = [];
const check = (name, cond, extra = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);

async function newCtx(browser) {
  const ctx = await browser.newContext();
  await ctx.route(/\/supabase-config\.js(\?|$)/, (r) => r.fulfill({ contentType: 'application/javascript', body: CONFIG }));
  await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr|dictionaryapi/, (r) => r.abort());
  await ctx.addInitScript(() => {
    if (!localStorage.getItem('sat-prefs-v1')) localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: 'zh', explanation_language: 'zh', vocabulary_language: 'en', onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' }));
    localStorage.setItem('sat-tour-v1', JSON.stringify({ version: 1, status: 'finished' }));
    localStorage.setItem('sat-tips-v1', JSON.stringify({ all: true }));
    localStorage.setItem('sat-wordbook-tab', 'mine');
  });
  return ctx;
}
async function login(page, next) {
  await page.goto(BASE + 'login.html?next=' + next);
  await page.fill('#l-id', 'P01'); await page.fill('#l-pass', 'pass-p01');
  await page.click('#l-go');
  await page.waitForURL((u) => u.pathname.endsWith('/' + next));
  await page.waitForLoadState('load');
}
const book = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('sat-wordbook-v1') || '[]'));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  // 设备 A：加一个没有中文释义的词，在页面上编辑
  const a = await (await newCtx(browser)).newPage();
  a.on('pageerror', (e) => errors.push(e.message));
  await login(a, 'vocab.html');
  await a.evaluate(() => WordKit.add({ word: 'ubiquitous', pos: 'adj.', en: 'found everywhere' }));
  await a.reload(); await a.waitForSelector('#book-list .witem');
  check('没有中文释义的词显示「添加中文释义」', await a.locator('.wadd-zh[data-edit="ubiquitous"]').count() === 1);
  await a.click('.wadd-zh[data-edit="ubiquitous"]');
  check('打开编辑后光标在中文释义框', await a.evaluate(() => document.activeElement.name) === 'zh');
  await a.keyboard.type('无处不在的');
  await a.fill('.wedit [name="example"]', 'Phones are ubiquitous.');
  await a.keyboard.press('Enter');
  const local = (await book(a)).find((w) => w.word === 'ubiquitous');
  check('保存到本机', local?.zh === '无处不在的' && local.example === 'Phones are ubiquitous.', JSON.stringify(local));
  check('卡片显示新释义', (await a.textContent('.witem[data-w="ubiquitous"] .zh')).includes('无处不在的'));
  // Esc 取消不保存
  await a.click('.wacts [data-edit="ubiquitous"]');
  await a.fill('.wedit [name="zh"]', '改了但不保存');
  await a.keyboard.press('Escape');
  check('Esc 取消，不保存', (await book(a)).find((w) => w.word === 'ubiquitous').zh === '无处不在的' && await a.locator('.wedit').count() === 0);
  // 查词结果用学生自己的释义（abate 在本地词库里）
  await a.evaluate(() => WordKit.add({ word: 'abate', pos: 'v.', en: 'to become less intense', zh: '减弱；减少' }));
  await a.evaluate(() => WordKit.update('abate', { zh: '（风暴）减弱' }));
  check('查词结果优先用单词本里改过的释义', (await a.evaluate(() => WordKit.lookup('abate'))).zh === '（风暴）减弱');
  // 同义词和分类：在编辑表单里填，换设备也要同步
  await a.click('.wacts [data-edit="ubiquitous"]');
  await a.fill('.wedit [name="syn"]', 'omnipresent, everywhere');
  await a.selectOption('.wedit [name="cat"]', '评价描述');
  await a.click('.wedit button[type=submit]');
  const ls = (await book(a)).find((w) => w.word === 'ubiquitous');
  check('同义词和分类保存到本机', ls?.syn === 'omnipresent, everywhere' && ls.cat === '评价描述', JSON.stringify(ls));
  check('表格里显示同义词和分类', (await a.textContent('.witem[data-w="ubiquitous"] .c-syn')).includes('omnipresent') && (await a.textContent('.witem[data-w="ubiquitous"] .c-cat')).includes('评价描述'));
  await a.waitForTimeout(1500);
  await a.evaluate(() => Pilot.flush());

  // 设备 B：登录同一个账号，改过的释义拉回来
  const b = await (await newCtx(browser)).newPage();
  b.on('pageerror', (e) => errors.push(e.message));
  await login(b, 'vocab.html');
  await b.waitForTimeout(1500);
  const bw = await book(b);
  check('换设备后拉回改过的中文释义和例句', bw.find((w) => w.word === 'ubiquitous')?.zh === '无处不在的' && bw.find((w) => w.word === 'ubiquitous')?.example === 'Phones are ubiquitous.', JSON.stringify(bw));
  const bu = bw.find((w) => w.word === 'ubiquitous');
  check('换设备后同义词和分类也拉回来', bu?.syn === 'omnipresent, everywhere' && bu?.cat === '评价描述', JSON.stringify(bu));
  check('换设备后高频词的自定义释义也在', bw.find((w) => w.word === 'abate')?.zh === '（风暴）减弱');
  check('页面没有报错', !errors.length, errors.join(' | '));
  await browser.close();
  console.log(results.join('\n'));
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})();
