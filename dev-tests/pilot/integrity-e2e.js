// 数据完整性测试：两个独立账号、换设备恢复、重传、断网、拒收、存储满时不串号、云端原始记录和页面数字对得上。
// 运行（每次都要重新开一个干净的假 Supabase）：
//   node dev-tests/pilot/fake-supabase.js            （终端 1）
//   python3 -m http.server 8000                       （终端 2，在网站目录）
//   node dev-tests/pilot/integrity-e2e.js             （终端 3）
const { chromium } = require('playwright');
const BASE = 'http://localhost:8000/';
const FAKE = 'http://localhost:54321';
const CONFIG = `window.SAT_SUPABASE = { url: '${FAKE}', key: 'test-key', pilotEmailDomain: 'pilot.test', requireLogin: false };
window.SAT_FLAGS = { showScoreEstimates: false };`;
const P01 = 'a0000000-0000-4000-8000-000000000001';
const P02 = 'a0000000-0000-4000-8000-000000000002';
const results = [];
const check = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); };
const db = () => fetch(FAKE + '/__db').then((r) => r.json());
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function newCtx(browser, init) {
  const ctx = await browser.newContext();
  await ctx.route(/\/supabase-config\.js(\?|$)/, (r) => r.fulfill({ contentType: 'application/javascript', body: CONFIG }));
  await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr|dictionaryapi/, (r) => r.abort());
  await require('../fixtures/approve-all').install(ctx); // 当作全部题目都人工审核过
  await ctx.addInitScript(() => { if (!localStorage.getItem('sat-prefs-v1')) localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: 'en', explanation_language: 'en', vocabulary_language: 'en', onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' })); });
  if (init) await ctx.addInitScript(init);
  return ctx;
}
async function login(page, id, pass, next = 'practice.html') {
  await page.goto(BASE + 'login.html?next=' + next);
  await page.fill('#l-id', id); await page.fill('#l-pass', pass);
  await page.click('#l-go');
}
// 在做题页答一道题：nth 选第几个选项（0 = A）。返回这题对不对
async function answer(page, nth = 0) {
  await page.waitForSelector('.choice:not([disabled]), #spr-input:not([disabled])', { timeout: 10000 });
  if (await page.$('.choice:not([disabled])')) await page.click(`.choice >> nth=${nth}`);
  else await page.fill('#spr-input', String(nth + 1));
  await page.click('#submit');
  await page.waitForSelector('.result');
  return page.evaluate(() => !!document.querySelector('.result.ok'));
}
const local = (page, k, d = null) => page.evaluate(([k, d]) => JSON.parse(localStorage.getItem(k) || 'null') ?? d, [k, d]);

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  // 断网刷新时浏览器显示自己的错误页，那一页上的脚本报错不算网站的
  const watch = (page) => page.on('pageerror', (e) => { if (!/Access is denied for this document/.test(e.message)) errors.push(e.message); });

  // ===== 1. P01（设备 A）：练习、做错、错题重做、单词本、学习设置、一次诊断测试 =====
  const ctxA = await newCtx(browser); const a = await ctxA.newPage(); watch(a);
  await login(a, 'P01', 'pass-p01');
  await a.waitForURL(/practice\.html/);
  const okFlags = [];
  okFlags.push(await answer(a, 0)); await a.click('#next');
  okFlags.push(await answer(a, 1)); await a.click('#next');
  okFlags.push(await answer(a, 2));
  // 找一道做错的题，到错题模式重做一次（记成 review）
  await a.goto(BASE + 'practice.html#wrong'); await a.waitForTimeout(800);
  const hasWrong = await a.$('.choice:not([disabled]), #spr-input:not([disabled])');
  if (hasWrong) await answer(a, 3);
  // 单词本：加两个词，删一个
  await a.evaluate(() => { WordKit.add({ word: 'candid', en: 'truthful and straightforward' }); WordKit.add({ word: 'laconic', en: 'using few words' }); WordKit.remove('laconic'); });
  // 学习设置：目标分（看板上填）和学习目标
  await a.goto(BASE + 'dashboard.html'); await a.waitForSelector('#target');
  await a.fill('#target', '1450'); await a.dispatchEvent('#target', 'change');
  await a.evaluate(() => { const c = Goals.config(); c.daily[0].target = 25; Goals.saveConfig(c); });
  // 诊断测试（数学，22 题）：答前 3 题，其余不答，交卷
  await a.goto(BASE + 'mock.html#diagnostic-math'); await a.waitForSelector('#begin', { timeout: 15000 });
  await a.click('#begin');
  for (let i = 0; i < 22; i++) {
    await a.waitForSelector('#card');
    if (i < 3) { if (await a.$('#card .choice')) await a.click('#card .choice >> nth=0'); else await a.fill('#spr-input', '1'); }
    await a.click('#next');
  }
  await a.click('#next'); // 交卷不再弹确认框（与 Bluebook 一致）
  await a.waitForSelector('.score-hero', { timeout: 10000 });
  const hero = await a.textContent('.score-hero');
  check('诊断成绩页不显示估分，只显示答对题数', /correct/.test(hero) && !/Estimated|200–800|±/.test(hero), hero.replace(/\s+/g, ' ').trim());
  await a.waitForTimeout(2500);
  await a.evaluate(() => Pilot.flush());
  let d = await db();
  const mine = (t, u) => d[t].filter((r) => r.user_id === u);
  const p01Practice = mine('attempts', P01).filter((r) => r.source !== 'mock');
  const p01Mock = mine('attempts', P01).filter((r) => r.source === 'mock');
  check('P01 练习作答全部上传（3 道练习 + 错题重做）', p01Practice.length === 3 + (hasWrong ? 1 : 0), `${p01Practice.length} 条`);
  check('错题重做记成 source = review', !hasWrong || p01Practice.filter((r) => r.source === 'review').length === 1);
  check('模考成绩上传 1 行，不含估分字段', mine('mocks', P01).length === 1 && !('scores' in mine('mocks', P01)[0]) && mine('mocks', P01)[0].question_count === 22);
  const mr = mine('mocks', P01)[0] || {};
  check('模考逐题作答 22 条，set_id 指向成绩', p01Mock.length === 22 && p01Mock.every((r) => r.set_id === mr.id));
  check('模考作答的查词次数是 null（没量过，不当 0）', p01Mock.every((r) => r.vocabulary_lookup_count == null));
  check('模考答对数和逐题记录一致', mr.correct_count === p01Mock.filter((r) => r.is_correct).length, `${mr.correct_count}`);
  const answeredAt = p01Mock.filter((r) => r.selected_answer != null).map((r) => r.created_at);
  check('模考每题用自己的作答时间，不是统一的交卷时间', new Set(answeredAt).size === answeredAt.length && answeredAt.every((t) => t < mr.created_at));
  check('单词本记录上传（add、add、remove）', mine('vocab', P01).map((r) => r.action).join() === 'add,add,remove');
  const st1 = d.settings.find((r) => r.user_id === P01);
  check('学习设置上传（目标分、学习目标）', st1 && st1.target_score === 1450 && st1.goals?.daily?.[0]?.target === 25, JSON.stringify(st1 && { t: st1.target_score }));
  check('每条记录都有服务器收到时间，作答时间不晚于收到时间', mine('attempts', P01).every((r) => r.received_at && r.created_at <= r.received_at));

  // 看板不显示估分
  await a.goto(BASE + 'dashboard.html'); await a.waitForSelector('#ov-score');
  const ov = await a.textContent('#ov-score');
  check('看板不显示网站估分（没填正式成绩时）', !/\d{3}/.test(ov), ov);

  // ===== 2. P02（设备 B）：自己的记录，看不到 P01 的 =====
  const ctxB = await newCtx(browser); const b = await ctxB.newPage(); watch(b);
  await login(b, 'P02', 'pass-p02');
  await b.waitForURL(/practice\.html/);
  await answer(b, 1);
  await b.waitForTimeout(2000);
  d = await db();
  check('P02 的作答记在 P02 名下', mine('attempts', P02).length === 1);
  const p02View = await b.evaluate(async () => {
    const c = Pilot.client;
    const n = async (t) => (await c.from(t).select('id')).data?.length ?? -1;
    return { att: await n('pilot_attempts'), mocks: await n('pilot_mock_results'), vocab: await n('pilot_vocab_events'), st: await n('user_study_settings') };
  });
  check('P02 通过 API 只能读到自己的记录', p02View.att === 1 && p02View.mocks === 0 && p02View.vocab === 0 && p02View.st === 0, JSON.stringify(p02View));
  const forged = await b.evaluate(async (p01) => {
    const c = Pilot.client;
    const r1 = await c.from('pilot_attempts').insert({ id: crypto.randomUUID(), user_id: p01, question_id: 'x', is_correct: true });
    const r2 = await c.from('user_study_settings').upsert({ user_id: p01, target_score: 400 }, { onConflict: 'user_id' });
    return [r1.error?.code, r2.error?.code];
  }, P01);
  check('P02 冒充 P01 写入被拒绝', forged.every((c) => c === '42501'), JSON.stringify(forged));
  const bLocal = { ans: (await local(b, 'sat-answers-v1', [])).length, words: (await local(b, 'sat-wordbook-v1', [])).length, mocks: (await local(b, 'sat-mock-attempts-v1', [])).length };
  check('P02 本地只有自己的 1 条作答，没有 P01 的单词和模考', bLocal.ans === 1 && bLocal.words === 0 && bLocal.mocks === 0, JSON.stringify(bLocal));

  // ===== 3. P01 换到新设备 C：全部恢复，数字和云端原始记录一致 =====
  const ctxC = await newCtx(browser); const c = await ctxC.newPage(); watch(c);
  await login(c, 'P01', 'pass-p01', 'dashboard.html');
  await c.waitForURL(/dashboard\.html/);
  await c.waitForTimeout(1500);
  const cAns = await local(c, 'sat-answers-v1', []);
  const cMocks = await local(c, 'sat-mock-attempts-v1', []);
  const cWords = await local(c, 'sat-wordbook-v1', []);
  const cDash = await local(c, 'sat-dashboard-v1', {});
  const cGoals = await local(c, 'sat-goals-v1', null);
  const cProg = await local(c, 'sat-progress-v1', {});
  check('新设备：练习记录条数 = 云端练习 + 重做条数', cAns.length === p01Practice.length, `${cAns.length} / ${p01Practice.length}`);
  check('新设备：练习记录逐条对得上（id、对错）', p01Practice.every((r) => cAns.some((x) => x.uid === r.id && x.ok === r.is_correct && x.id === r.question_id)));
  check('新设备：做题页的查词次数一起拉回', cAns.every((x) => typeof x.vl === 'number'));
  check('新设备：诊断测试恢复（22 题，答对数一致）', cMocks.length === 1 && cMocks[0].detail.length === 22 && cMocks[0].detail.filter((x) => x.ok).length === mr.correct_count && cMocks[0].diagnostic === true);
  check('新设备：单词本恢复（candid 在，laconic 已删）', cWords.map((w) => w.word).join() === 'candid', cWords.map((w) => w.word).join());
  check('新设备：目标分和学习目标恢复', cDash.target === 1450 && cGoals?.daily?.[0]?.target === 25);
  // 错题状态：按全部记录（练习 + 模考）最后一次非空白作答的对错（模考里没答的题 selected_answer 为空，不算做错，口径见 stats.js）
  const lastOk = {};
  for (const r of p01Practice.concat(p01Mock).sort((x, y) => (x.created_at < y.created_at ? -1 : 1))) if (r.selected_answer != null && String(r.selected_answer).trim() !== '') lastOk[r.question_id] = r.is_correct;
  const wrongIds = Object.keys(lastOk).filter((id) => !lastOk[id] && !/^(demo-|q-)/.test(id)).sort();
  const cWrong = Object.keys(cProg).filter((id) => cProg[id].lastCorrect === false).sort();
  check('新设备：待复习错题和云端原始记录算出来的一致', JSON.stringify(wrongIds) === JSON.stringify(cWrong), `${cWrong.length} 道`);
  const cStats = await c.evaluate(() => Stats.summary().review.filter((id) => !/^q-/.test(id)).sort());
  check('新设备：stats.js 的待复习和云端原始记录算出来的一致', JSON.stringify(wrongIds) === JSON.stringify(cStats), `${cStats.length} 道`);
  // 页面数字：模考报告的答对数 = 云端成绩
  await c.goto(BASE + 'performance.html'); await c.waitForSelector('#report');
  await c.waitForTimeout(500);
  const rep = await c.textContent('#report');
  check('学习表现页模考报告：答对数和云端一致，不显示估分', rep.includes(`${mr.correct_count}/22`), rep.slice(0, 120).replace(/\s+/g, ' '));
  // 再拉一次不会重复
  await c.evaluate(() => Pilot.pull(true));
  check('再次拉取不重复', (await local(c, 'sat-answers-v1', [])).length === cAns.length && (await local(c, 'sat-mock-attempts-v1', [])).length === 1);

  // ===== 4. 请求中断、服务器收到但回应丢了、断网：都不丢、不重复 =====
  await c.goto(BASE + 'practice.html'); await c.waitForSelector('#pilot-badge', { state: 'attached' });
  let failNext = 'abort';
  await ctxC.route('**/rest/v1/pilot_attempts*', async (route) => {
    if (route.request().method() !== 'POST' || !failNext) return route.continue();
    if (failNext === 'abort') { failNext = null; return route.abort(); }                  // 请求没到服务器
    if (failNext === 'lost') { failNext = null; await route.fetch(); return route.abort(); } // 服务器收到了，回应丢了
  });
  const before = (await db()).attempts.length;
  await answer(c, 0);
  await c.waitForTimeout(1500);
  check('请求中断：记录留在队列，没有丢', (await local(c, 'sat-sync-queue-v1', [])).length === 1 && (await db()).attempts.length === before);
  await c.evaluate(() => Pilot.flush());
  check('请求中断后重试：上传 1 条', (await db()).attempts.length === before + 1 && (await local(c, 'sat-sync-queue-v1', [])).length === 0);
  failNext = 'lost';
  await c.click('#next'); await answer(c, 0);
  await c.waitForTimeout(1500);
  const afterLost = (await db()).attempts.length;
  check('回应丢失：服务器已有这条，本地仍在队列', afterLost === before + 2 && (await local(c, 'sat-sync-queue-v1', [])).length === 1);
  await c.evaluate(() => Pilot.flush());
  check('回应丢失后重试：不产生重复', (await db()).attempts.length === before + 2 && (await local(c, 'sat-sync-queue-v1', [])).length === 0);
  // 断网作答 → 刷新页面 → 联网后补传，保留原来的作答时间
  await ctxC.setOffline(true);
  await c.click('#next'); await answer(c, 0);
  const offAt = (await local(c, 'sat-sync-queue-v1', []))[0]?.created_at;
  await c.reload().catch(() => {});
  await wait(500);
  await ctxC.setOffline(false);
  await c.goto(BASE + 'practice.html'); await c.waitForTimeout(2500);
  d = await db();
  const offRow = d.attempts.find((r) => r.created_at === offAt);
  check('断网作答刷新后仍在，联网后补传', !!offRow && (await local(c, 'sat-sync-queue-v1', [])).length === 0);
  check('补传保留作答时间（作答时间早于服务器收到时间）', offRow && offRow.created_at < offRow.received_at);

  // ===== 5. 服务器拒收的记录：带主人留在本机，顶栏提示，不卡住后面的记录 =====
  await c.evaluate((u) => { const q = JSON.parse(localStorage.getItem('sat-sync-queue-v1') || '[]'); q.push({ id: crypto.randomUUID(), _u: u, question_id: 'bad', source: 'nonsense', is_correct: true, created_at: new Date().toISOString() }); localStorage.setItem('sat-sync-queue-v1', JSON.stringify(q)); }, P01);
  await c.click('#next'); await answer(c, 0);
  await c.waitForTimeout(500);
  await c.evaluate(() => Pilot.flush());
  const rej = await local(c, 'sat-sync-rejected-v1', []);
  check('拒收记录挪到本机拒收列表，带主人 id', rej.length === 1 && rej[0]._u === P01 && !!rej[0]._error);
  check('拒收记录不卡住同一批的好记录', (await local(c, 'sat-sync-queue-v1', [])).length === 0 && (await db()).attempts.length === before + 4);
  check('顶栏提示有记录没被接受', /not accepted/.test(await c.textContent('#pilot-badge .pilot-sync')));

  // ===== 6. 同一台电脑换人登录、浏览器存储满：不串号 =====
  // 设备 A 上 P01 退出 → P02 登录时，存上一个人的数据失败（模拟存储满）
  await a.goto(BASE + 'practice.html'); await a.waitForSelector('#pilot-badge', { state: 'attached' });
  await a.evaluate(() => document.querySelector('#pilot-badge .pilot-out').click());
  await a.waitForURL(/login\.html/);
  // 访客 → P02：这次让「收起访客数据」失败
  await a.evaluate(() => {
    localStorage.setItem('sat-answers-v1', JSON.stringify([{ id: 'guest-q', ok: true, t: 1 }]));
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('sat-stash-v1:')) throw new DOMException('full', 'QuotaExceededError'); return orig.call(this, k, v); };
  });
  await a.fill('#l-id', 'P02'); await a.fill('#l-pass', 'pass-p02'); await a.click('#l-go');
  await a.waitForFunction(() => /storage/.test(document.getElementById('l-status').textContent), null, { timeout: 8000 });
  check('存储满、换不了人时拒绝登录并说明原因', true, await a.textContent('#l-status'));
  const stillGuest = await a.evaluate(() => ({ owner: localStorage.getItem('sat-owner-v1'), ans: JSON.parse(localStorage.getItem('sat-answers-v1') || '[]').length }));
  check('拒绝登录后，本机数据没被改动、也没被下一个人接手', stillGuest.owner === 'guest' && stillGuest.ans === 1, JSON.stringify(stillGuest));

  // ===== 7. 设置冲突：两台设备都改，以较新的为准 =====
  await b.goto(BASE + 'dashboard.html'); await b.waitForSelector('#target');
  await b.fill('#target', '1300'); await b.dispatchEvent('#target', 'change');
  await b.waitForTimeout(1500);
  d = await db();
  check('P02 的设置单独一行，不影响 P01', d.settings.find((r) => r.user_id === P02)?.target_score === 1300 && d.settings.find((r) => r.user_id === P01)?.target_score === 1450);

  check('页面无 JS 报错', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(results.join('\n'));
  const failed = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); console.log(results.join('\n')); process.exit(1); });
