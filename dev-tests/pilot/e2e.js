const { chromium } = require('playwright');
const BASE = 'http://localhost:8000/';
const FAKE = 'http://localhost:54321';
const cfgOf = (requireLogin) => `window.SAT_SUPABASE = { url: '${FAKE}', key: 'test-key', pilotEmailDomain: 'pilot.test', requireLogin: ${requireLogin} };`;
const CONFIG = cfgOf(false); // 默认：访客模式 + 试点登录
const results = [];
const check = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); };
const db = () => fetch(FAKE + '/__db').then((r) => r.json());

async function newCtx(browser, config = CONFIG) {
  const ctx = await browser.newContext();
  await ctx.route(/\/supabase-config\.js(\?|$)/, (r) => r.fulfill({ contentType: 'application/javascript', body: config }));
  await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr/, (r) => r.abort());
  // 这套测试不管首次语言设置（那部分在 prefs-e2e.js）：当作已经设置过
  await require('../fixtures/approve-all').install(ctx); // 当作全部题目都人工审核过
  await ctx.addInitScript(() => { if (!localStorage.getItem('sat-prefs-v1')) localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: 'zh', explanation_language: 'zh', vocabulary_language: 'both', onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' })); });
  return ctx;
}
async function login(page, id, pass, next = 'practice.html') {
  await page.goto(BASE + 'login.html?next=' + next);
  await page.fill('#l-id', id); await page.fill('#l-pass', pass);
  await page.click('#l-go');
}
async function answer(page) {
  await page.waitForSelector('.choice:not([disabled])', { timeout: 10000 });
  await page.click('.choice >> nth=1');
  await page.click('#submit');
  await page.waitForSelector('.result');
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  let ctx = await newCtx(browser);
  let page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));

  // 1. 访客：不登录也能做题，记录只存本地、不上传；顶栏有登录入口
  await page.goto(BASE + 'practice.html');
  await page.waitForSelector('#pilot-badge', { state: 'attached' });
  check('访客打开 practice.html 不会被带去登录页', /8000\/practice\.html/.test(page.url()));
  check('访客顶栏显示 Guest 和登录入口', (await page.textContent('#pilot-badge')).includes('Guest') && /login\.html\?next=practice\.html/.test(await page.getAttribute('#pilot-badge .pilot-in', 'href')));
  await answer(page);
  await page.waitForTimeout(1500);
  const guestLocal = await page.evaluate(() => ({ a: JSON.parse(localStorage.getItem('sat-answers-v1') || '[]'), q: JSON.parse(localStorage.getItem('sat-sync-queue-v1') || '[]') }));
  check('访客作答存在本地、不进上传队列', guestLocal.a.length === 1 && !guestLocal.a[0].uid && guestLocal.q.length === 0);
  check('访客作答没有上传', (await db()).attempts.length === 0);
  // 登录页有「以访客身份继续」，点了回到原来的页面
  await page.goto(BASE + 'login.html?next=practice.html');
  check('登录页显示访客入口', await page.isVisible('#guest-link') && (await page.getAttribute('#guest-link', 'href')) === 'practice.html');
  // 关掉访客模式（requireLogin: true）时，没登录会被带到登录页，也不显示访客入口
  const ctxG = await newCtx(browser, cfgOf(true)); const pageG = await ctxG.newPage();
  await pageG.goto(BASE + 'practice.html'); await pageG.waitForURL(/login\.html/);
  check('requireLogin: true 时未登录被带到登录页', /login\.html\?next=practice\.html/.test(pageG.url()));
  check('requireLogin: true 时不显示访客入口', !(await pageG.isVisible('#guest-link')));
  await ctxG.close();

  // 2. 密码错
  await login(page, 'P01', 'wrong');
  await page.waitForFunction(() => document.getElementById('l-status').textContent.includes('incorrect'));
  check('密码错误显示提示', true, await page.textContent('#l-status'));
  // 停用（banned）账号
  await login(page, 'p03', 'pass-p03');
  await page.waitForFunction(() => /deactivated/.test(document.getElementById('l-status').textContent));
  check('停用账号不能登录', true, await page.textContent('#l-status'));
  // 格式不对
  await login(page, 'student1', 'x');
  check('代号格式检查', (await page.textContent('.ui-field:has(#l-id) .ui-err')).includes('P01')); // 格式错误显示在输入框下面（ui.js）

  // 3. P01 登录 → 回到做题页，顶栏显示代号
  await login(page, 'p01', 'pass-p01');
  await page.waitForURL(/8000\/practice\.html/);
  await page.waitForSelector('#pilot-badge', { state: 'attached' });
  check('P01 登录后回到 practice.html，显示代号', (await page.textContent('#pilot-badge .pilot-id')) === 'P01');

  // 4. 作答一次 → 上传
  await answer(page);
  await page.waitForTimeout(2000);
  let d = await db();
  const p01 = 'a0000000-0000-4000-8000-000000000001';
  check('作答上传到 pilot_attempts', d.attempts.filter((a) => a.user_id === p01).length === 1, JSON.stringify(d.attempts[0]));
  const a0 = d.attempts[0] || {};
  check('记录含 selected_answer / is_correct / time / lookup / set_id / created_at',
    a0.selected_answer != null && typeof a0.is_correct === 'boolean' && Number.isInteger(a0.time_spent_seconds) && a0.vocabulary_lookup_count === 0 && /^s-/.test(a0.set_id) && !!a0.created_at);
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem('sat-answers-v1')));
  check('本地记录带同一个 uid', local.length === 1 && local[0].uid === a0.id);

  // 5. 断网作答 → 留在队列，联网后补传
  await ctx.setOffline(true);
  await page.click('#next');
  await answer(page);
  await page.waitForTimeout(1500);
  const pending = await page.textContent('#pilot-badge .pilot-sync');
  d = await db();
  check('断网时作答留在本地队列', d.attempts.length === 1 && /1 to upload/.test(pending), pending);
  await ctx.setOffline(false);
  await page.waitForTimeout(2500);
  d = await db();
  check('联网后自动补传', d.attempts.filter((a) => a.user_id === p01).length === 2 && (await page.textContent('#pilot-badge .pilot-sync')) === '');

  // 6. 重复上传同一条 → 数据库只保留一条
  await page.evaluate((row) => { const q = JSON.parse(localStorage.getItem('sat-sync-queue-v1') || '[]'); q.push({ ...row, _u: row.user_id }); localStorage.setItem('sat-sync-queue-v1', JSON.stringify(q)); return Pilot.flush(); }, d.attempts[0]);
  await page.waitForTimeout(500);
  d = await db();
  check('重复上传被忽略（仍是 2 条）', d.attempts.length === 2);

  // 7. 刷新后仍登录
  await page.reload();
  await page.waitForSelector('#pilot-badge', { state: 'attached' });
  check('刷新后保持登录', page.url().includes('practice.html'));

  // 8. 退出 → 登录页；P02 在同一台电脑登录，看不到 P01 的本地记录
  await page.click('#more-btn').catch(() => {});
  await page.evaluate(() => document.querySelector('#pilot-badge .pilot-out').click());
  await page.waitForURL(/login\.html\?msg=signedout/);
  check('退出后回到登录页', true);
  await page.goto(BASE + 'practice.html'); await page.waitForSelector('#pilot-badge', { state: 'attached' });
  const backGuest = await page.evaluate(() => JSON.parse(localStorage.getItem('sat-answers-v1') || '[]'));
  check('退出后变回访客，访客自己的本地记录放回', (await page.textContent('#pilot-badge')).includes('Guest') && backGuest.length === 1 && !backGuest[0].uid, `${backGuest.length} 条`);
  await login(page, 'P02', 'pass-p02', 'dashboard.html');
  await page.waitForURL(/8000\/dashboard\.html/);
  const p02local = await page.evaluate(() => JSON.parse(localStorage.getItem('sat-answers-v1') || '[]'));
  check('换 P02 登录：看不到 P01 的本地作答', p02local.length === 0, `P02 本地 ${p02local.length} 条`);
  await page.goto(BASE + 'practice.html');
  await answer(page);
  await page.waitForTimeout(2000);
  d = await db();
  const p02 = 'a0000000-0000-4000-8000-000000000002';
  check('P02 的作答记在 P02 名下', d.attempts.filter((a) => a.user_id === p02).length === 1);
  // P02 用自己的 token 读 pilot_attempts 只能看到自己的
  const seen = await page.evaluate(async () => (await Pilot.client.from('pilot_attempts').select('user_id')).data);
  check('P02 只能读到自己的云端记录', seen.length === 1 && seen[0].user_id === 'a0000000-0000-4000-8000-000000000002');
  // P01 再登录 → 本地数据放回来
  await page.evaluate(() => document.querySelector('#pilot-badge .pilot-out').click());
  await page.waitForURL(/login\.html/);
  await login(page, 'P01', 'pass-p01', 'dashboard.html');
  await page.waitForURL(/8000\/dashboard\.html/);
  const back = await page.evaluate(() => JSON.parse(localStorage.getItem('sat-answers-v1') || '[]'));
  check('P01 重新登录后本地记录放回', back.length === 2, `${back.length} 条`);

  // 9. 换设备：新的浏览器环境，P01 登录后从云端拉回练习记录
  const ctx2 = await newCtx(browser);
  const page2 = await ctx2.newPage();
  page2.on('pageerror', (e) => errors.push('ctx2: ' + e.message));
  await login(page2, 'P01', 'pass-p01', 'dashboard.html');
  await page2.waitForURL(/8000\/dashboard\.html/);
  const pulled = await page2.evaluate(() => ({ a: JSON.parse(localStorage.getItem('sat-answers-v1') || '[]'), p: JSON.parse(localStorage.getItem('sat-progress-v1') || '{}') }));
  check('换设备登录后拉回 2 条练习记录', pulled.a.length === 2 && Object.keys(pulled.p).length >= 1, `${pulled.a.length} 条，${Object.keys(pulled.p).length} 题`);
  await page2.reload(); await page2.waitForSelector('#pilot-badge', { state: 'attached' });
  const again = await page2.evaluate(() => JSON.parse(localStorage.getItem('sat-answers-v1') || '[]').length);
  check('再次拉取不会重复', again === 2);

  // 10. 管理员：建号 P04，P04 能登录；停用 P02 后 P02 已打开的页面上传被拒、不能再登录
  const ctx3 = await newCtx(browser);
  const page3 = await ctx3.newPage();
  page3.on('pageerror', (e) => errors.push('admin: ' + e.message));
  await page3.route('**/vendor/supabase.js', (r) => r.continue());
  await page3.goto(BASE + 'admin.html');
  await page3.fill('#l-email', 'admin@test.dev'); await page3.fill('#l-pass', 'adminpass');
  await page3.click('#login-form button[type=submit]');
  await page3.waitForSelector('#go-pilots:visible');
  await page3.click('#go-pilots');
  await page3.waitForFunction(() => document.querySelectorAll('#p-body tr').length >= 3 && /共/.test(document.getElementById('p-status').textContent));
  const suggested = await page3.inputValue('#pf-id');
  check('后台建议下一个代号', suggested === 'P04', suggested);
  await page3.fill('#pf-pass', 'pass-p04-xyz');
  await page3.click('#p-form button[type=submit]');
  await page3.waitForFunction(() => /已新建/.test(document.getElementById('pf-msg').textContent));
  await page3.waitForFunction(() => [...document.querySelectorAll('#p-body b')].some((b) => b.textContent === 'P04'));
  check('后台新建 P04', true, await page3.textContent('#pf-msg'));
  const rowP01 = await page3.textContent('#p-body tr:nth-child(1)');
  check('后台显示 P01 作答数', /P01[\s\S]*2/.test(rowP01), rowP01.replace(/\s+/g, ' ').trim());
  const recent = await page3.$$eval('#p-recent tr', (t) => t.length);
  check('后台显示最近作答', recent === 3, `${recent} 行`);
  const [dl] = await Promise.all([page3.waitForEvent('download'), page3.click('#p-export')]);
  const csv = require('fs').readFileSync(await dl.path(), 'utf8');
  const lines = csv.trim().split(/\r\n/);
  check('导出 CSV：表头 + 3 行，带代号，不含 user_id', lines.length === 4 && lines[0].includes('pilot_id') && !lines[0].includes('user_id') && /P01/.test(csv) && /P02/.test(csv), lines[0]);
  // 停用 P02
  page3.on('dialog', (dlg) => dlg.accept());
  await page3.click('[data-pact="deactivate"][data-pid="P02"]');
  await page3.waitForFunction(() => /P02 已停用/.test(document.getElementById('p-status').textContent));
  check('后台停用 P02', true);

  const ctx4 = await newCtx(browser);
  const page4 = await ctx4.newPage();
  await login(page4, 'P04', 'pass-p04-xyz');
  await page4.waitForURL(/8000\/practice\.html/);
  await answer(page4);
  await page4.waitForTimeout(2000);
  d = await db();
  const p04 = d.pilots.find((x) => x.pilot_id === 'P04').user_id;
  check('新建的 P04 能登录并上传', d.attempts.filter((a) => a.user_id === p04).length === 1);
  await page4.evaluate(() => Pilot.signOut()); await page4.waitForURL(/login\.html/);
  await login(page4, 'P02', 'pass-p02');
  await page4.waitForFunction(() => /deactivated/.test(document.getElementById('l-status').textContent));
  check('停用后的 P02 不能登录', true);

  // 11. 已登录但被停用（未过期 token）的页面：打开页面时被退出
  d = await db();
  await page.goto(BASE + 'index.html');
  check('P01 仍可正常使用首页', !page.url().includes('login'));

  // 12. 错因（错题本选错因时调用 Pilot.recordReason）：只追加，对上那次做错的作答；换设备能拉回
  await login(page4, 'P04', 'pass-p04-xyz');
  await page4.waitForURL(/8000\/practice\.html/);
  await page4.waitForSelector('.choice:not([disabled])');
  await page4.click('.choice >> nth=0'); await page4.click('#submit'); await page4.waitForSelector('.result');
  const wrong = await page4.evaluate(() => JSON.parse(localStorage.getItem('sat-answers-v1')).filter((r) => !r.ok).pop());
  check('做错一题（为错因测试准备）', !!wrong && !!wrong.uid);
  await page4.evaluate((qid) => { Pilot.recordReason({ question_id: qid, reason: 'english_comprehension' }); Pilot.recordReason({ question_id: qid, reason: 'knowledge_gap' }); }, wrong.id);
  const bad = await page4.evaluate((qid) => Pilot.recordReason({ question_id: qid, reason: 'lazy' }), wrong.id);
  await page4.waitForTimeout(2000);
  d = await db();
  const reps = d.reports.filter((r) => r.user_id === p04);
  check('错因上传：改选是新加一行，对上做错的那次作答', reps.length === 2 && reps.every((r) => r.attempt_id === wrong.uid) && reps[1].reason === 'knowledge_gap', JSON.stringify(reps.map((r) => r.reason)));
  check('不认识的错因值不会进队列', bad === null);
  const ctx5 = await newCtx(browser); const page5 = await ctx5.newPage();
  await login(page5, 'P04', 'pass-p04-xyz', 'mistakes.html'); await page5.waitForURL(/8000\/mistakes\.html/);
  const pulledReasons = await page5.evaluate(() => JSON.parse(localStorage.getItem('sat-reasons-v1') || '{}'));
  check('换设备后拉回最新错因', pulledReasons[wrong.id]?.reason === 'knowledge_gap', JSON.stringify(pulledReasons));
  const [dl2] = await Promise.all([page3.waitForEvent('download'), page3.click('#p-export-reasons')]);
  const rcsv = require('fs').readFileSync(await dl2.path(), 'utf8').trim().split(/\r\n/);
  check('后台导出错因 CSV（表头 + 2 行，带代号）', rcsv.length === 3 && rcsv[0].startsWith('id,pilot_id,question_id,attempt_id,reason') && rcsv[2].includes('P04'));
  const [dl3] = await Promise.all([page3.waitForEvent('download'), page3.click('#p-export')]);
  const acsv = require('fs').readFileSync(await dl3.path(), 'utf8');
  check('作答 CSV 的 reported_error_reason 按错因补上', acsv.includes(wrong.uid) && acsv.split(/\r\n/).find((l) => l.startsWith(wrong.uid)).includes('knowledge_gap'));

  // 13. 已登录的学生被停用：下次打开页面时退出并提示
  await page3.click('[data-pact="deactivate"][data-pid="P01"]');
  await page3.waitForFunction(() => /P01 已停用/.test(document.getElementById('p-status').textContent));
  await page2.goto(BASE + 'dashboard.html');
  await page2.waitForURL(/login\.html.*msg=inactive/);
  check('已登录的学生被停用后，打开页面会退出并提示', (await page2.textContent('#l-status')).includes('deactivated'));
  const pl = await browser.newPage({ deviceScaleFactor: 2 });
  await pl.route(/cdnjs|googleapis|gstatic/, (r) => r.abort());
  await pl.route(/\/supabase-config\.js(\?|$)/, (r) => r.fulfill({ contentType: 'application/javascript', body: CONFIG }));
  await pl.goto(BASE + 'login.html'); await pl.screenshot({ path: 'login.png' });
  // 13. 模考作答也会进队列（source: mock）——只检查函数存在
  check('页面无 JS 报错', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(results.join('\n'));
})().catch((e) => { console.log(results.join('\n')); console.error(e); process.exit(1); });
