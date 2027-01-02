// 同一个试点账号在两台设备上的同步：
// - 本机还没进过上传队列的记录（作答、单词本、错因）打开页面后自动补传
// - 设备 A 新做的题、改的单词（包括清空释义），设备 B 切回标签页时拉回来
// - 管理员账号不上传学习记录（Gary 2026-12-16 决定）
// 运行（每次都要重新开一个干净的假 Supabase）：
//   node dev-tests/pilot/fake-supabase.js            （终端 1）
//   python3 -m http.server 8000                       （终端 2，在网站目录）
//   node dev-tests/pilot/sync-devices-e2e.js          （终端 3）
const { chromium } = require('playwright');
const BASE = 'http://localhost:8000/';
const FAKE = 'http://localhost:54321';
const P01 = 'a0000000-0000-4000-8000-000000000001';
const CONFIG = `window.SAT_SUPABASE = { url: '${FAKE}', key: 'test-key', pilotEmailDomain: 'pilot.test', requireLogin: false };
window.SAT_FLAGS = { showScoreEstimates: false };`;
const results = [];
const check = (name, cond, extra = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
const db = () => fetch(FAKE + '/__db').then((r) => r.json());

async function newCtx(browser) {
  const ctx = await browser.newContext();
  await ctx.route(/\/supabase-config\.js(\?|$)/, (r) => r.fulfill({ contentType: 'application/javascript', body: CONFIG }));
  await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr|dictionaryapi/, (r) => r.abort());
  await require('../fixtures/approve-all').install(ctx); // 当作全部题目都人工审核过
  await ctx.addInitScript(() => {
    if (!localStorage.getItem('sat-prefs-v1')) localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: 'zh', explanation_language: 'zh', vocabulary_language: 'en', onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' }));
    localStorage.setItem('sat-tour-v1', JSON.stringify({ version: 1, status: 'finished' }));
    localStorage.setItem('sat-tips-v1', JSON.stringify({ all: true }));
  });
  return ctx;
}
async function login(page, next, id = 'P01', pass = 'pass-p01') {
  await page.goto(BASE + 'login.html?next=' + next);
  await page.fill('#l-id', id); await page.fill('#l-pass', pass);
  await page.click('#l-go');
  await page.waitForURL((u) => u.pathname.endsWith('/' + next));
  await page.waitForLoadState('load');
}
async function answer(page) {
  await page.waitForSelector('.choice:not([disabled])', { timeout: 10000 });
  await page.click('.choice >> nth=1');
  await page.click('#submit');
  await page.waitForSelector('.result');
}
const local = (p, k, d) => p.evaluate(([k, d]) => JSON.parse(localStorage.getItem(k) || d), [k, d]);
const mine = async (t) => (await db())[t].filter((r) => r.user_id === P01);

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p) => p.on('pageerror', (e) => errors.push(e.message));

  // 设备 A：登录后，模拟留在这台设备上、没进过上传队列的记录，刷新后应该补传
  const a = await (await newCtx(browser)).newPage(); watch(a);
  await login(a, 'practice.html');
  await a.evaluate(() => {
    const old = [
      { id: 'old-1', domain: 'algebra', skill: 'linear_equations', diff: 'easy', ans: 'B', ok: true, t: Date.parse('2026-12-01T10:00:00Z'), sec: 40 },
      { id: 'old-2', domain: 'algebra', skill: 'linear_equations', diff: 'hard', ans: 'C', ok: false, t: Date.parse('2026-12-02T10:00:00Z'), sec: 90 },
    ];
    localStorage.setItem('sat-answers-v1', JSON.stringify(old.concat(JSON.parse(localStorage.getItem('sat-answers-v1') || '[]'))));
    localStorage.setItem('sat-wordbook-v1', JSON.stringify([{ word: 'terse', pos: 'adj.', en: 'brief', zh: '简洁的', example: '', added: Date.parse('2026-12-03T10:00:00Z') }]));
    localStorage.setItem('sat-reasons-v1', JSON.stringify({ 'old-2': { reason: 'knowledge_gap', at: Date.parse('2026-12-02T11:00:00Z') } }));
    localStorage.removeItem('sat-backfill-v1'); // 更新前的设备上没有这个标记
  });
  await a.reload(); await a.waitForLoadState('load');
  await a.evaluate(() => Pilot.ready.then(() => Pilot.flush()));
  let att = await mine('attempts');
  check('以前留在本机的作答补传到云端', ['old-1', 'old-2'].every((q) => att.some((r) => r.question_id === q)), att.map((r) => r.question_id).join(','));
  check('补传的作答保留原来的时间', att.find((r) => r.question_id === 'old-1')?.created_at === '2026-12-01T10:00:00.000Z');
  check('单词本和错因也补传', (await mine('vocab')).some((r) => r.word === 'terse' && r.zh === '简洁的') && (await mine('reports')).some((r) => r.question_id === 'old-2' && r.reason === 'knowledge_gap'));
  const uids = (await local(a, 'sat-answers-v1', '[]')).map((r) => r.uid);
  check('补传后本地记录写回 uid（不会重复补传）', uids.every(Boolean));
  await a.reload(); await a.waitForLoadState('load');
  await a.evaluate(() => Pilot.ready.then(() => Pilot.flush()));
  check('再打开页面不重复上传', (await mine('attempts')).length === 2, String((await mine('attempts')).length));

  // 设备 A 做一道新题：管理员的作答也上传
  await a.goto(BASE + 'practice.html'); await answer(a);
  await a.waitForTimeout(1200); await a.evaluate(() => Pilot.flush());
  att = await mine('attempts');
  check('新做的题上传', att.length === 3, String(att.length));
  check('顶栏没有待上传或暂停提示', !(await a.textContent('#pilot-badge')).match(/to upload|paused/), await a.textContent('#pilot-badge'));

  // 设备 B：同一个账号登录，看到全部记录
  const b = await (await newCtx(browser)).newPage(); watch(b);
  await login(b, 'practice.html');
  let bl = await local(b, 'sat-answers-v1', '[]');
  check('设备 B 登录后有设备 A 的全部作答', bl.length === 3, String(bl.length));
  check('设备 B 有单词本和错因', (await local(b, 'sat-wordbook-v1', '[]')).some((w) => w.word === 'terse' && w.zh === '简洁的') && (await local(b, 'sat-reasons-v1', '{}'))['old-2']?.reason === 'knowledge_gap');

  // 设备 A 再做一道题、把单词的中文释义清空
  await answer(await (async () => { await a.goto(BASE + 'practice.html'); return a; })());
  await a.evaluate(() => WordKit.update('terse', { zh: '' }));
  await a.waitForTimeout(1200); await a.evaluate(() => Pilot.flush());

  // 设备 B 切回这个标签页（距上次拉取已超过 30 秒）：自动拉回
  await b.evaluate(() => {
    const k = Object.keys(sessionStorage).find((x) => x.startsWith('sat-pulled-v1:'));
    sessionStorage.setItem(k, String(Date.now() - 31000));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await b.waitForFunction(() => JSON.parse(localStorage.getItem('sat-answers-v1') || '[]').length === 4, null, { timeout: 5000 }).catch(() => {});
  bl = await local(b, 'sat-answers-v1', '[]');
  check('设备 B 切回标签页后拉回新做的题', bl.length === 4, String(bl.length));
  await b.waitForTimeout(500);
  check('设备 A 清空的中文释义，设备 B 也清空', (await local(b, 'sat-wordbook-v1', '[]')).find((w) => w.word === 'terse')?.zh === '');
  // 30 秒内再切回来不重复拉
  const before = (await db()).log.length;
  await b.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await b.waitForTimeout(500);
  check('30 秒内不重复拉取', !(await db()).log.slice(before).some((l) => l.includes('GET /rest/v1/pilot_attempts')));

  // 管理员账号：做题只存本机，不上传
  const c = await (await newCtx(browser)).newPage(); watch(c);
  await login(c, 'practice.html', 'admin@test.dev', 'adminpass');
  await answer(c); await c.waitForTimeout(1200); await c.evaluate(() => Pilot.flush());
  const d = await db();
  check('管理员账号的作答不上传', d.attempts.every((r) => r.user_id === P01) && (await local(c, 'sat-sync-queue-v1', '[]')).length === 0);

  check('页面没有报错', !errors.length, errors.join(' | '));
  await browser.close();
  console.log(results.join('\n'));
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})();
