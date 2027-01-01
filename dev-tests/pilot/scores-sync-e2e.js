// 两台设备的成绩合并：同时加、断网加、一边删一边旧数据、读写之间被抢先、两个标签页、重试不重复、旧记录。
// 运行：重新启动 fake-supabase.js 和网站服务器后，node dev-tests/pilot/scores-sync-e2e.js
const { chromium } = require('playwright');
const BASE = 'http://localhost:8000/', FAKE = 'http://localhost:54321';
const P01 = 'a0000000-0000-4000-8000-000000000001';
const CONFIG = `window.SAT_SUPABASE = { url: '${FAKE}', key: 'k', pilotEmailDomain: 'pilot.test', requireLogin: false }; window.SAT_FLAGS = { showScoreEstimates: false };`;
const results = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || extra === undefined ? '' : '  — ' + JSON.stringify(extra)}`);
const row = async () => (await fetch(FAKE + '/__db').then((r) => r.json())).settings.find((x) => x.user_id === P01);

(async () => {
  const browser = await chromium.launch(); const errors = [];
  async function device(id = 'P01') {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
    await ctx.route(/\/supabase-config\.js(\?|$)/, (r) => r.fulfill({ contentType: 'application/javascript', body: CONFIG }));
    await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr|dictionaryapi/, (r) => r.abort());
    await ctx.addInitScript(() => {
      if (!localStorage.getItem('sat-prefs-v1')) localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: 'en', explanation_language: 'en', vocabulary_language: 'en', onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' }));
      if (!localStorage.getItem('sat-tour-v1')) localStorage.setItem('sat-tour-v1', JSON.stringify({ version: 1, status: 'finished' }));
    });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(BASE + 'login.html?next=performance.html');
    await p.fill('#l-id', id); await p.fill('#l-pass', 'pass-' + id.toLowerCase()); await p.click('#l-go');
    await p.waitForURL((u) => u.pathname.endsWith('/performance.html')); await p.waitForSelector('#score-table td', { state: 'attached' });
    return { ctx, p };
  }
  const add = async (p, rw, math) => { await p.evaluate(() => { document.getElementById('score-form').hidden = true; }); await p.click('#add-score-btn'); await p.fill('#sf-rw', String(rw)); await p.fill('#sf-math', String(math)); await p.click('#score-form button[type=submit]'); await p.waitForTimeout(80); };
  const totals = (p) => p.$$eval('#score-table tbody tr b', (l) => l.map((x) => +x.textContent).sort());
  const sync = (p) => p.evaluate(() => Pilot.syncSettings());
  const live = (r) => r.scores.filter((s) => !s.deleted).map((s) => s.rw + s.math).sort();
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  const A = await device(), B = await device();
  await add(A.p, 600, 600); await add(B.p, 650, 650);
  await Promise.all([sync(A.p), sync(B.p)]); await sync(A.p); await sync(B.p);
  check('两台设备同时各加一条：云端和两边都有两条', eq(live(await row()), [1200, 1300]) && eq(await totals(A.p), [1200, 1300]) && eq(await totals(B.p), [1200, 1300]), [await row(), await totals(A.p), await totals(B.p)]);

  // 断网加，另一台这时也加
  await B.ctx.setOffline(true); await add(B.p, 700, 700); await sync(B.p);
  await add(A.p, 710, 710); await sync(A.p);
  await B.ctx.setOffline(false); await sync(B.p); await sync(A.p);
  check('断网时加的，联网后合并', eq(await totals(A.p), [1200, 1300, 1400, 1420]) && eq(await totals(B.p), [1200, 1300, 1400, 1420]), [await totals(A.p), await totals(B.p)]);

  // A 删一条，B 还留着旧的而且又加了新的
  await B.ctx.setOffline(true); await add(B.p, 500, 500);
  await A.p.evaluate(() => { for (let d = document.getElementById('score-table'); d; d = d.parentElement) if (d.tagName === 'DETAILS') d.open = true; });
  await A.p.locator('#score-table tr', { hasText: '1200' }).locator('[data-del]').click();
  await A.p.locator('.ui-pop button, .ui-confirm button, [role=alertdialog] button, [role=dialog] button').filter({ hasText: /^Delete$/ }).first().click(); await A.p.waitForTimeout(100); await sync(A.p);
  await B.ctx.setOffline(false); await sync(B.p); await sync(A.p); await sync(B.p);
  check('删掉的不会被另一台设备的旧数据复活，新加的也不丢', eq(await totals(A.p), [1000, 1300, 1400, 1420]) && eq(await totals(B.p), [1000, 1300, 1400, 1420]) && eq(live(await row()), [1000, 1300, 1400, 1420]), [await totals(A.p), await totals(B.p)]);
  check('墓碑里不留分数', (await row()).scores.filter((s) => s.deleted).every((s) => eq(Object.keys(s).sort(), ['at', 'deleted', 'id'])));

  // 读到以后、写之前，被另一台抢先写
  let raced = false;
  await A.ctx.route(FAKE + '/rest/v1/user_study_settings**', async (r) => { if (r.request().method() === 'PATCH' && !raced) { raced = true; await add(B.p, 720, 720); await sync(B.p); } await r.continue(); });
  await add(A.p, 730, 730); await sync(A.p); await sync(B.p);
  check('读和写之间被抢先：重读再写，两条都在', raced && eq(live(await row()), [1000, 1300, 1400, 1420, 1440, 1460]), live(await row()));
  await A.ctx.unroute(FAKE + '/rest/v1/user_study_settings**');

  // 服务器存好了但回应丢了：重试不重复
  let lost = 0;
  await A.ctx.route(FAKE + '/rest/v1/user_study_settings**', async (r) => { if (r.request().method() === 'PATCH' && !lost++) { await r.fetch(); return r.abort(); } return r.continue(); });
  await add(A.p, 740, 740); await sync(A.p); await sync(A.p);
  check('回应丢失后重试：只有一条', (await row()).scores.filter((s) => s.rw === 740).length === 1);
  const u1 = (await row()).updated_at; const again = await sync(A.p);
  check('没有变化时不再写云端', again === 'same' && (await row()).updated_at === u1, again);

  // 改成绩不盖掉另一台设备改的目标分
  await A.p.goto(BASE + 'dashboard.html'); await A.p.fill('#target', '1500'); await A.p.dispatchEvent('#target', 'change'); await sync(A.p);
  await add(B.p, 760, 760); await sync(B.p);
  check('加成绩不会用旧的目标分盖掉另一台改的', (await row()).target_score === 1500 && (await B.p.evaluate(() => Store.read(Store.KEYS.dashboard, {}).target)) === 1500, (await row()).target_score);

  // 同一台设备两个标签页
  const B2 = await B.ctx.newPage(); await B2.goto(BASE + 'performance.html'); await B2.waitForTimeout(500);
  await add(B.p, 770, 770); await add(B2, 780, 780); await sync(B2);
  const t = live(await row());
  check('两个标签页先后加：都在', t.includes(1540) && t.includes(1560) && eq(await totals(B.p), t), t);

  // 旧格式（没有 at）和新设备
  await B.p.evaluate(() => { const d = Store.read(Store.KEYS.dashboard, {}); d.scores.push({ id: 's1700000000000', date: '2025-12-06', kind: 'official', rw: 510, math: 520, note: 'old' }); Store.write(Store.KEYS.dashboard, d); });
  await sync(B.p); const C = await device(); await sync(C.p);
  check('旧记录保留，新设备能看到全部', (await totals(C.p)).includes(1030) && eq(await totals(C.p), live(await row())), await totals(C.p));
  const D = await device('P02');
  check('另一个学生看不到', (await totals(D.p)).length === 0);
  check('没有页面报错', !errors.length, errors);
  await browser.close(); console.log(results.join('\n'));
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})();
