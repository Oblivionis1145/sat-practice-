// 复盘状态跨设备同步（pilot_review_events）：旧记录补传、完成、需要再练、撤销（含断网时）、验证掌握、账号隔离。
// 运行（每次都要重新开一个干净的假 Supabase）：
//   node dev-tests/pilot/fake-supabase.js            （终端 1）
//   python3 -m http.server 8000                       （终端 2，在网站目录）
//   node dev-tests/pilot/review-sync-e2e.js           （终端 3）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = 'http://localhost:8000/';
const FAKE = 'http://localhost:54321';
const P01 = 'a0000000-0000-4000-8000-000000000001';
const CONFIG = `window.SAT_SUPABASE = { url: '${FAKE}', key: 'test-key', pilotEmailDomain: 'pilot.test', requireLogin: false };
window.SAT_FLAGS = { showScoreEstimates: false };`;
const bank = JSON.parse(fs.readFileSync(path.join(__dirname, '../../questions.json'), 'utf8')).questions;
const [A, A2, A3] = bank.filter((q) => q.skill === 'words_in_context');
const [B] = bank.filter((q) => q.skill === 'boundaries');
const R = 'sat-review-v1', DAY = 86400000, T0 = Date.now();
const results = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || extra === undefined ? '' : '  — ' + JSON.stringify(extra)}`);
const db = () => fetch(FAKE + '/__db').then((r) => r.json());
const events = async (q) => (await db()).reviews.filter((r) => !q || r.question_id === q);
const acts = async (q) => (await events(q)).map((r) => r.action).join();

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  async function device() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
    await ctx.route(/\/supabase-config\.js(\?|$)/, (r) => r.fulfill({ contentType: 'application/javascript', body: CONFIG }));
    await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr|dictionaryapi/, (r) => r.abort());
    await require('../fixtures/approve-all').install(ctx); // 当作全部题目都人工审核过
    await ctx.addInitScript(() => {
      if (!localStorage.getItem('sat-prefs-v1')) localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: 'zh', explanation_language: 'zh', vocabulary_language: 'en', onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' }));
      localStorage.setItem('sat-tour-v1', JSON.stringify({ version: 1, status: 'finished' }));
      localStorage.setItem('sat-tips-v1', JSON.stringify({ all: true }));
    });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.get = (k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
    p.login = async (id, pass) => {
      await p.goto(BASE + 'login.html?next=mistakes.html');
      await p.fill('#l-id', id); await p.fill('#l-pass', pass); await p.click('#l-go');
      await p.waitForURL((u) => u.pathname.endsWith('/mistakes.html')); await p.waitForLoadState('load');
      await p.evaluate(() => Pilot.ready);
    };
    p.sync = () => p.evaluate(async () => { await Pilot.flush(); await Pilot.pull(true); });
    p.row = (q) => p.locator(`.mr-row[data-id="${q.id}"]`);
    p.tag = (q) => p.row(q).locator('.mr-tag').textContent({ timeout: 5000 });
    p.seed = async (o) => { await p.evaluate((s) => { for (const k in s) localStorage.setItem(k, JSON.stringify(s[k])); }, o); await p.reload(); await p.waitForLoadState('load'); await p.evaluate(() => Pilot.ready); };
    return p;
  }
  const ans = (q, ok, t) => ({ id: q.id, domain: q.domain, skill: q.skill, diff: q.difficulty, ans: q.choices.find((c) => (c.label === q.answer) === ok).label, ok, t });

  const a = await device(), b = await device();
  await a.login('P01', 'pass-p01');
  // 上线前留在本机的复盘记录（没有 eid）
  await a.seed({ 'sat-answers-v1': [ans(A, false, T0 - 5 * DAY), ans(A2, false, T0 - 4 * DAY), ans(B, false, T0 - 3 * DAY)], [R]: { [B.id]: { status: 'needs', at: T0 - 2 * DAY } } });
  await a.sync();
  let ev = await events(B.id);
  check('以前只存在本机的复盘记录补传，保留原来的时间', ev.length === 1 && ev[0].status === 'needs' && Date.parse(ev[0].created_at) === T0 - 2 * DAY, ev);
  await a.reload(); await a.waitForLoadState('load'); await a.evaluate(() => Pilot.ready); await a.sync();
  check('再打开页面不重复补传；宽屏自动显示的题不算开始复盘', (await events()).length === 1, await events());

  await a.row(A).click();
  await a.click('[data-reason=reasoning_mistake]'); await a.click('[data-act=save]');
  await a.sync();
  ev = await events(A.id);
  check('开始和完成各记一条，带重做时间', ev.map((r) => r.action).join() === 'started,finished' && ev[1].status === 'reviewed' && Date.parse(ev[1].due_at) > T0 + 2 * DAY, ev);

  await b.login('P01', 'pass-p01');
  const ra = await a.get(R), rb = await b.get(R);
  check('换设备登录：复盘状态和重做时间一致', JSON.stringify(ra[A.id]) === JSON.stringify(rb[A.id]) && rb[B.id].status === 'needs', { ra, rb });
  check('设备 B 的错题本显示一致', (await b.tag(A)) === '已复盘' && (await b.tag(B)) === '已复盘' && /需要再练/.test(await b.row(B).innerText()) && (await b.tag(A2)) === '待复盘');

  // B 改标，再撤销；A 跟着变
  await b.row(A).click(); await b.click('[data-act=needs]'); await b.sync(); await a.sync();
  await a.waitForTimeout(400);
  check('设备 B 改标需要再练，设备 A 不刷新就更新', (await a.tag(A)) === '已复盘' && /需要再练/.test(await a.row(A).innerText()), await a.row(A).innerText());
  const undo = (p) => p.locator('button', { hasText: /^撤销/ }).last().click();
  await undo(b);
  check('撤销后设备 B 回到已复盘', (await b.get(R))[A.id].eid === ra[A.id].eid);
  await b.evaluate(() => Pilot.pull(true)); // 撤销可能还没传完
  check('撤销还没上传时拉取，不会被云端旧状态盖回来', (await b.get(R))[A.id].eid === ra[A.id].eid);
  await b.sync(); await a.sync(); await a.waitForTimeout(400);
  check('设备 A 也回到已复盘，以前的事件都保留', (await a.tag(A)) === '已复盘' && (await acts(A.id)).split(',').filter((x) => x === 'finished').length === 2 && /undone/.test(await acts(A.id)), await acts(A.id));

  // 断网：完成又撤销，联网后两条都上传，另一台设备仍是待复盘
  await a.context().setOffline(true);
  await a.row(A2).click(); await a.click('[data-act=save]');
  check('断网时存在本机', (await a.tag(A2)) === '已复盘' && (await a.get('sat-sync-reviews-v1')).length === 2);
  await undo(a);
  await a.context().setOffline(false); await a.waitForTimeout(300); await a.sync(); await b.sync(); await b.waitForTimeout(400);
  check('联网后补传，撤销生效', (await acts(A2.id)) === 'started,finished,undone' && !(await b.get(R))[A2.id] && (await b.tag(A2)) === '待复盘', await acts(A2.id));

  // 验证掌握：原题重做对 + 同技能新题做对
  const okAt = Date.now() + 2000;
  await a.seed({ 'sat-answers-v1': (await a.get('sat-answers-v1')).concat([ans(A, true, okAt - 1000), ans(A3, true, okAt)]) });
  await a.waitForFunction(([k, id]) => JSON.parse(localStorage.getItem(k))[id].verified, [R, A.id], { timeout: 5000 }).catch(() => {});
  await a.sync(); await a.reload(); await a.waitForLoadState('load'); await a.evaluate(() => Pilot.ready); await a.waitForTimeout(500); await a.sync();
  ev = (await events(A.id)).filter((r) => r.action === 'verified');
  check('验证掌握只记一条，时间是做对新题的时间', ev.length === 1 && Date.parse(ev[0].created_at) === okAt, ev);
  await b.sync(); await b.waitForTimeout(400);
  check('设备 B 也显示已掌握', (await b.tag(A)) === '已掌握', await b.tag(A));

  // 隔离
  const c = await device();
  await c.goto(BASE + 'mistakes.html');
  await c.seed({ 'sat-answers-v1': [ans(B, false, T0 - DAY)] });
  const n = (await events()).length;
  await c.row(B).click(); await c.click('[data-act=save]'); await c.waitForTimeout(1000);
  check('访客的复盘只存本机，不上传', (await events()).length === n && (await c.get(R))[B.id].status === 'reviewed' && !(await c.get('sat-sync-reviews-v1')));
  await c.login('P02', 'pass-p02');
  check('另一个学生看不到访客和 P01 的复盘', !Object.keys((await c.get(R)) || {}).length, await c.get(R));
  check('全部事件都属于 P01', (await events()).every((r) => r.user_id === P01));
  check('没有被拒收的记录、页面没有报错', !(await a.get('sat-sync-rejected-v1')) && !(await b.get('sat-sync-rejected-v1')) && !errors.length, errors);

  await browser.close();
  console.log(results.join('\n'));
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})().catch((e) => { console.log(results.join('\n')); console.error(e); process.exit(1); });
