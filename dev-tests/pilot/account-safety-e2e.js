// 换账号时不串号、不丢记录：别的标签页换账号、登录信息被换掉、存储空间不够、换到一半被打断。
// 运行（每次都要重新开一个干净的假 Supabase）：
//   node dev-tests/pilot/fake-supabase.js            （终端 1）
//   python3 -m http.server 8000                       （终端 2，在网站目录）
//   node dev-tests/pilot/account-safety-e2e.js        （终端 3）
const { chromium } = require('playwright');
const BASE = 'http://localhost:8000/';
const FAKE = 'http://localhost:54321';
const P01 = 'a0000000-0000-4000-8000-000000000001', P02 = 'a0000000-0000-4000-8000-000000000002';
const CONFIG = `window.SAT_SUPABASE = { url: '${FAKE}', key: 'test-key', pilotEmailDomain: 'pilot.test', requireLogin: false };
window.SAT_FLAGS = { showScoreEstimates: false };`;
const results = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || extra === undefined ? '' : '  — ' + JSON.stringify(extra)}`);
const db = () => fetch(FAKE + '/__db').then((r) => r.json());

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  async function context() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
    await ctx.route(/\/supabase-config\.js(\?|$)/, (r) => r.fulfill({ contentType: 'application/javascript', body: CONFIG }));
    await ctx.route(/cdnjs|googleapis|gstatic|desmos|jsdelivr|dictionaryapi/, (r) => r.abort());
    await ctx.addInitScript(() => {
      if (!localStorage.getItem('sat-prefs-v1')) localStorage.setItem('sat-prefs-v1', JSON.stringify({ ui_language: 'en', explanation_language: 'en', vocabulary_language: 'en', onboarding_completed: true, updated_at: '2026-01-01T00:00:00Z' }));
      if (!localStorage.getItem('sat-tour-v1')) localStorage.setItem('sat-tour-v1', JSON.stringify({ version: 1, status: 'finished' }));
      if (!localStorage.getItem('sat-tips-v1')) localStorage.setItem('sat-tips-v1', JSON.stringify({ all: true }));
    });
    return ctx;
  }
  async function page(ctx) { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); return p; }
  async function login(p, id) {
    await p.goto(BASE + 'login.html?next=practice.html');
    await p.fill('#l-id', id); await p.fill('#l-pass', 'pass-' + id.toLowerCase()); await p.click('#l-go');
    await p.waitForURL((u) => u.pathname.endsWith('/practice.html'));
    await p.waitForSelector('.choice');
  }
  const answer = async (p) => { await p.click('.choice >> nth=0'); await p.click('#submit'); await p.waitForSelector('.result'); };
  const signOut = async (p) => { await p.evaluate(() => { Pilot.signOut(); }); await p.waitForURL(/login\.html/); };
  const local = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);

  // ---------- 1. 两个标签页，一个换了账号 ----------
  {
    const ctx = await context();
    const old = await page(ctx);
    await login(old, 'P01');
    await old.evaluate(() => { Pilot.flush = null; });
    await ctx.route(FAKE + '/rest/v1/pilot_attempts**', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue())); // P01 的这条暂时传不上去
    await answer(old);
    const other = await page(ctx);
    await other.goto(BASE + 'goals.html'); await other.waitForTimeout(400);
    await signOut(other);
    await login(other, 'P02');
    await old.waitForSelector('.pilot-block', { timeout: 5000 }).catch(() => {});
    check('旧标签页立刻停下来并说明原因', /account changed/i.test(await old.locator('.pilot-block').innerText().catch(() => '')));
    const tried = await old.evaluate(() => ({
      rec: Pilot.recordAttempt({ question_id: 'late', is_correct: true, selected_answer: 'A' }),
      write: Store.write(Store.KEYS.answers, [{ id: 'late' }]),
      read: Store.read(Store.KEYS.prefs, 'nothing'),
      remove: (Store.remove(Store.KEYS.prefs), localStorage.getItem(Store.KEYS.prefs) != null),
    }));
    check('旧标签页不能再写、读、删学生数据', tried.rec === null && tried.write === false && tried.read === 'nothing' && tried.remove, tried);
    check('P02 的本机记录是空的', !(await local(other, 'sat-answers-v1')));
    await ctx.unroute(FAKE + '/rest/v1/pilot_attempts**');
    await other.evaluate(() => Pilot.flush()); await other.waitForTimeout(300);
    check('P02 名下没有 P01 的作答', !(await db()).attempts.length, (await db()).attempts);
    check('P01 没传的作答还在本机队列', (await local(other, 'sat-sync-queue-v1')).filter((r) => r._u === P01).length === 1);
    await answer(other); await other.waitForTimeout(1300);
    await signOut(other);
    await login(other, 'P01'); await other.waitForTimeout(800);
    const rows = (await db()).attempts;
    check('P01 回来后补传到自己名下，每人一条', rows.length === 2 && rows.filter((r) => r.user_id === P01).length === 1 && rows.filter((r) => r.user_id === P02).length === 1, rows.map((r) => r.user_id));
    check('P01 本机的作答还在', (await local(other, 'sat-answers-v1'))?.length === 1);
    await old.click('.pilot-block button'); await old.waitForSelector('.choice');
    check('旧标签页重新打开后正常', !(await old.locator('.pilot-block').count()));

    // ---------- 2. 本机主人没变，但登录信息已经是别人的：靠 user_id 拒收 ----------
    const before = (await db()).attempts.length;
    const r = await old.evaluate(async ([p2]) => {
      const key = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
      const s = JSON.parse(localStorage.getItem(key));
      const mine = localStorage.getItem(key);
      localStorage.setItem(key, JSON.stringify({ ...s, access_token: 'tok-' + p2, refresh_token: 'r-' + p2, user: { ...s.user, id: p2 } }));
      Pilot.recordAttempt({ question_id: 'mix', is_correct: true, selected_answer: 'A' });
      await Pilot.flush();
      const left = JSON.parse(localStorage.getItem('sat-sync-queue-v1')).filter((x) => x.question_id === 'mix').length;
      const blocked = Pilot.status().blocked;
      localStorage.setItem(key, mine);
      await Pilot.flush();
      return { left, blocked };
    }, [P02]);
    const mix = (await db()).attempts.filter((x) => x.question_id === 'mix');
    check('登录信息被换掉时不上传，也不误报账号停用', r.left === 1 && r.blocked === null, r);
    check('登录信息恢复后传到本人名下', mix.length === 1 && mix[0].user_id === P01 && (await db()).attempts.length === before + 1, mix);
    await ctx.close();
  }

  // ---------- 3. 存储空间不够 ----------
  {
    const ctx = await context(); const p = await page(ctx);
    await p.goto(BASE + 'goals.html');
    const r = await p.evaluate(() => {
      const A = Store.KEYS.answers, out = {};
      const big = 'x'.repeat(2.9e6);
      localStorage.setItem(A, '"guest"');
      localStorage.setItem(Store.stashKey('u2'), JSON.stringify({ [A]: big, [Store.KEYS.notes]: '{"keep":1}' }));
      out.ok = Pilot.adoptOwner('u2');
      out.stash = JSON.parse(localStorage.getItem(Store.stashKey('u2')))[A].length;
      out.owner = localStorage.getItem('sat-owner-v1'); out.mine = localStorage.getItem(A); out.swap = localStorage.getItem('sat-swap-v1');
      // 空间够了以后再换
      localStorage.setItem(Store.stashKey('u2'), JSON.stringify({ [A]: big.slice(0, 1e6), [Store.KEYS.notes]: '{"keep":1}' }));
      out.ok2 = Pilot.adoptOwner('u2');
      out.back = localStorage.getItem(A).length; out.notes = localStorage.getItem(Store.KEYS.notes);
      // 现在的人的数据太大，收不起来
      localStorage.setItem(A, big);
      out.ok3 = Pilot.adoptOwner('guest');
      out.still = localStorage.getItem(A).length; out.owner3 = localStorage.getItem('sat-owner-v1');
      out.guest = JSON.parse(localStorage.getItem(Store.stashKey('guest')))[A];
      return out;
    });
    check('放不回去：不算换成功，收起来的那份完整保留', r.ok === false && r.stash === 2.9e6, r);
    check('放不回去：退回原来的人，数据不变', r.owner === 'guest' && r.mine === '"guest"' && r.swap === null, r);
    check('空间够了：全部放回', r.ok2 === true && r.back === 1e6 && r.notes === '{"keep":1}', r);
    check('收不起来：什么都不动', r.ok3 === false && r.still === 2.9e6 && r.owner3 === 'u2' && r.guest === '"guest"', r);
    await ctx.close();
  }
  {
    // 打开页面时就换不了：盖住页面，页面脚本读不到别人的数据，也写不进去
    const ctx = await context(); const p = await page(ctx);
    await login(p, 'P01');
    await p.evaluate((p2) => {
      localStorage.setItem('sat-answers-v1', JSON.stringify([{ id: 'p01-only', ok: true, ans: 'A', t: 1 }]));
      localStorage.setItem('sat-stash-v1:' + p2, JSON.stringify({ 'sat-answers-v1': 'x'.repeat(2.9e6) }));
      const key = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
      const s = JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify({ ...s, access_token: 'tok-' + p2, refresh_token: 'r-' + p2, user: { ...s.user, id: p2, user_metadata: { pilot_id: 'P02' } } }));
    }, P02);
    await p.goto(BASE + 'index.html'); await p.waitForTimeout(600);
    const r = await p.evaluate(() => ({ text: document.querySelector('.pilot-block')?.innerText || '', seen: Stats.summary().answered, wrote: Store.write('sat-answers-v1', []), kept: localStorage.getItem('sat-answers-v1') }));
    check('空间不够时打开页面：盖住并说明没有删除', /Nothing has been deleted/.test(r.text), r.text);
    check('空间不够时打开页面：看不到也写不进上一个人的记录', r.seen === 0 && r.wrote === false && /p01-only/.test(r.kept), r);
    await ctx.close();
  }

  // ---------- 4. 换到一半被打断（页面关掉、浏览器崩溃）：每一步都试一次 ----------
  {
    const ctx = await context(); const p = await page(ctx);
    await p.goto(BASE + 'goals.html');
    const r = await p.evaluate(() => {
      const K = Store.KEYS, S = Storage.prototype, set = S.setItem, del = S.removeItem;
      const A = { [K.answers]: '["a1"]', [K.notes]: '{"a":1}', [K.reasons]: '{"ra":1}' }, B = { [K.answers]: '["b1"]', [K.flags]: '{"b":1}' };
      const bad = []; let n = 0;
      const now = () => Object.fromEntries(Store.PERSONAL_KEYS.map((k) => [k, localStorage.getItem(k)]).filter(([, v]) => v != null));
      const same = (x, y) => JSON.stringify(Object.entries(x).sort()) === JSON.stringify(Object.entries(y).sort());
      for (const next of ['B', 'A']) for (let stop = 0; stop < 80; stop++) {
        localStorage.clear();
        for (const [k, v] of Object.entries(A)) localStorage.setItem(k, v);
        localStorage.setItem('sat-owner-v1', 'A'); localStorage.setItem(Store.stashKey('B'), JSON.stringify(B));
        let c = 0; const guard = (f) => function (...a) { if (c++ >= stop) throw new Error('crash'); return f.apply(this, a); };
        S.setItem = guard(set); S.removeItem = guard(del);
        let done = false; try { done = Pilot.adoptOwner('B'); } catch { /* 崩溃 */ }
        S.setItem = set; S.removeItem = del;
        // 重新打开：可能是 B，也可能是 A 先登录。两边的数据都要完整
        const first = Pilot.adoptOwner(next) && now(); const second = Pilot.adoptOwner(next === 'B' ? 'A' : 'B') && now();
        const [gotB, gotA] = next === 'B' ? [first, second] : [second, first];
        if (!same(gotB, B) || !same(gotA, A) || localStorage.getItem('sat-swap-v1')) bad.push({ next, stop, gotA, gotB });
        n++;
        if (done && c < stop) break;
      }
      return { n, bad: bad.slice(0, 3) };
    });
    check(`换到一半被打断：${r.n} 个打断点，两个人的数据都完整`, r.n > 20 && !r.bad.length, r);
    const c = await p.evaluate(() => {
      localStorage.clear(); localStorage.setItem('sat-owner-v1', 'A'); localStorage.setItem(Store.KEYS.answers, '["a1"]'); localStorage.setItem(Store.stashKey('B'), '{"broken');
      return { ok: Pilot.adoptOwner('B'), kept: localStorage.getItem(Store.stashKey('B')), a: localStorage.getItem(Store.KEYS.answers) };
    });
    check('收起来的数据读不出来：不删、不覆盖', c.ok === false && c.kept === '{"broken' && c.a === '["a1"]', c);
    await ctx.close();
  }

  check('没有页面报错', !errors.length, errors);
  await browser.close();
  console.log(results.join('\n'));
  const fails = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})();
