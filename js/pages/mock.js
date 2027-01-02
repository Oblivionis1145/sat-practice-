// 模考：规则按 Digital SAT。
// 两个科目（阅读和写作、数学），每科两个模块，各自单独计时；两个第二模块题目不同时，才按第一模块的正确率分（现在的两套完整模考都是固定的第二模块）；
// 两科之间休息；模块内可以前后翻题、标记、排除选项；时间到自动交卷；进入下一模块后不能返回。
// 模考题目在 tests/ 文件夹里，格式见 README。
{
  const { $, esc, t } = Kit;
  const { read, write, KEYS } = Store;
  const { rich, wic, fig, renderMath } = QuestionView;
  const { isCorrect } = Scoring;
  const { isMockOnly } = Attempts;
  const STATE_KEY = KEYS.mockState;
  const ATTEMPTS_KEY = KEYS.mockAttempts;

  const SECTION_TITLES = { reading_writing: 'Reading and Writing', math: 'Math' };
  const MODULE_NAMES = { m1: 'Module 1', m2_easier: 'Module 2', m2_harder: 'Module 2' };

  let index = { tests: [] };   // tests/index.json
  let test = null;             // 当前模考（题目已经展开成完整对象）
  let st = null;               // 当前进度，会保存到 localStorage，刷新页面也能接着做
  let tick = null;
  let strikeMode = false;
  const struck = {};

  // 存进度。存不下（浏览器存储满了）时顶栏会提示
  const save = () => { if (!write(STATE_KEY, st)) Pilot.noteStorageFull(); };
  // 高亮和笔记只在这次模考里有效（和进度一起保存，交卷或放弃后清掉）
  const ANN = {
    get: (k) => st?.ann?.[k],
    set: (k, v) => { if (!st) return; st.ann ||= {}; if (v.length) st.ann[k] = v; else delete st.ann[k]; save(); },
  };
  const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.max(0, sec) % 60).padStart(2, '0')}`;
  const section = () => test.sections[st.sec];
  const mod = () => section().modules[st.mod];
  const qs = () => mod().questions;
  const answers = () => (st.answers[`${st.sec}.${st.mod}`] ||= {});
  const flags = () => (st.flags[`${st.sec}.${st.mod}`] ||= {});
  // 每道题最后一次选答案的时间（上传作答时用作这道题的作答时间）
  const markAnswered = (id) => { st.answeredAt ||= {}; (st.answeredAt[`${st.sec}.${st.mod}`] ||= {})[id] = Date.now(); };

  // ---------- 读取题目 ----------
  const PREVIEW_KEY = KEYS.mockPreview;
  // saved：接着做以前没做完的那次。诊断的题位按当时选好的题放回去，不重新挑
  async function loadTest(entry, saved) {
    let data;
    if (entry.file === 'preview') data = read(PREVIEW_KEY, null);
    else if (entry.file.startsWith('remote:')) data = await Content.remoteTest(entry.id);
    else data = await Content.testFile(entry.file);
    if (!data) throw new Error('test not found');
    // 题目可以直接写在模考文件里，也可以只写 id，从 questions.json 里找。
    // 诊断测试用「题位」：{ slot, domain, skill, difficulty, question }。question 空着时，自动从题库挑一道符合条件的题
    const items = data.sections.flatMap((s) => Object.values(s.modules).flatMap((m) => m.questions));
    // 空题位（question: null）也要读题库：typeof null 是 'object'，所以要单独判断
    const needIds = items.some((q) => typeof q === 'string' || (q && q.slot && (q.question == null || typeof q.question === 'string')));
    let bank = {};
    if (needIds) {
      for (const q of await Content.questions()) bank[q.id] = q;
    }
    const empty = items.some((q) => q && q.slot && !q.question);
    const all = empty ? await questionPool(bank) : [];
    let picks = [], slots = 0;
    if (empty) {
      const byId = new Map(all.map((q) => [q.id, q]));
      if (saved?.picks) picks = saved.picks.map((id) => byId.get(id) || null);
      else if (saved) picks = Eligibility.pickSlots(data, all); // 旧版本存下的进度没记选了哪些题：按旧规则再挑一次，结果和当时一样
      else {
        // 只用审核过的题；没做过的排前面
        const seen = Stats.history();
        picks = Eligibility.pickSlots(data, all.filter(Eligibility.canUse).sort((x, y) => seen.has(x.id) - seen.has(y.id)));
      }
    }
    // 开始之前检查：有没审核的题就不能开始（管理员试做除外）。已经开始的让学生做完，成绩里没审核的题不进分析
    if (Eligibility.GATE && !saved && entry.file !== 'preview') {
      const n = Eligibility.inspect(data, bank, all);
      if (!n.total || n.ready < n.total) data.blocked = n;
    }
    data.picks = picks.map((q) => q?.id || null);
    for (const s of data.sections) for (const m of Object.values(s.modules)) {
      m.questions = m.questions.map((q) => {
        if (typeof q === 'string') return bank[q];
        if (!q?.slot) return q;
        if (q.question) return typeof q.question === 'string' ? bank[q.question] : q.question;
        return picks[slots++];
      }).filter(Boolean);
    }
    data.file = entry.file;
    return data;
  }
  // 诊断测试的题库：questions.json + 演示模考里写好的原创题
  async function questionPool(bank) {
    const pool = Object.values(bank);
    try {
      const demo = await Content.testFile('demo.json');
      demo.sections.forEach((s) => Object.values(s.modules).forEach((m) => m.questions.forEach((q) => { if (typeof q === 'object' && q.id && !bank[q.id]) pool.push(q); })));
    } catch {}
    return pool;
  }

  // ---------- 画面切换 ----------
  function chrome(mode) {
    // mode: 'module' 做题；'review' 检查页；'screen' 其他画面
    const inExam = mode === 'module';
    $('xmain').hidden = !inExam;
    $('screen').hidden = inExam;
    $('xbottom').hidden = mode === 'screen';
    $('bottom-rule').hidden = mode === 'screen';
    $('timer-box').hidden = mode === 'screen';
    $('dir-btn').hidden = mode === 'screen';
    const isMath = mode !== 'screen' && section()?.section === 'math';
    $('calc-btn').hidden = !isMath;
    $('ref-btn').hidden = !isMath;
    if (!isMath) ExamTools.closeCalc();
    $('qnav-btn').hidden = mode !== 'module';
    $('ann-btn').hidden = !inExam;
    if (!inExam) Annotate.close();
    document.querySelectorAll('.pop-panel, .menu').forEach((p) => (p.hidden = true));
  }

  // 估分没有校准过，默认不显示，只显示答对题数（supabase-config.js 的 SAT_FLAGS）
  const SHOW_EST = !!window.SAT_FLAGS?.showScoreEstimates;
  const secCount = (a, k) => { const rs = (a.detail || []).filter((d) => d.sec === k); return rs.length ? `${rs.filter((d) => d.ok).length}/${rs.length}` : '–'; };

  // ---------- 1. 选择模考 ----------
  // 诊断测试卡片上显示最近一次的分数
  function lastDiag(attempts, e) {
    const a = attempts.filter((x) => x.file === e.file).pop();
    if (!a) return '';
    const v = SHOW_EST ? Object.entries(a.scores).filter(([, x]) => x != null).map(([k, x]) => `${SECTION_TITLES[k]} ${x}`).join(' · ')
      : Object.keys(a.scores || {}).map((k) => `${SECTION_TITLES[k]} ${secCount(a, k)} correct`).join(' · ');
    return `<p class="small">Last result: <b>${esc(v)}</b> (${new Date(a.at).toLocaleDateString()}) · <a href="dashboard.html#report-${a.at}">Report</a></p>`;
  }
  // 网站自带的题目有没审核完的：先关着。后台发布的要读出来才知道，点开始以后在说明页拦
  const shut = (e) => !!Eligibility.info(e.file) && !Eligibility.isOpen(e.file);
  const unreviewed = (e) => !!Eligibility.info(e.file) && !Eligibility.allReviewed(e.file);
  const reviewedText = (n) => `${n.ready} of ${n.total} questions have passed review.`;
  const blockedNote = () => (test.blocked ? `<p class="note" role="status" id="blocked">This test is not open yet. ${reviewedText(test.blocked)} It opens when a person has checked all of them. Until then, <a href="section.html">practice by question type</a>.</p>` : '');
  function showList() {
    stopTimer();
    chrome('screen');
    $('x-title').textContent = 'Practice Tests';
    const saved = read(STATE_KEY, null);
    const attempts = read(ATTEMPTS_KEY, []);
    $('screen').innerHTML = `<div class="sc-wrap">
      <h2 class="sc-title">Full-length practice tests</h2>
      <p class="sc-lead">Timed like the real Digital SAT: two sections, two modules each, and a 10-minute break between sections. The real SAT picks Module 2 based on your Module 1 results. These full tests use one fixed Module 2 for everyone.</p>
      ${saved && saved.phase !== 'done' ? `<div class="resume">You have a test in progress. <button type="button" class="blue" id="resume">Resume</button> <button type="button" class="pill big" id="discard">Discard</button></div>` : ''}
      ${index.tests.some(shut) ? `<div class="note" id="closed-note"><b>Some tests are not open yet.</b> Every question is checked by a person before it is used in a practice test or a diagnostic. A test opens when all of its questions have passed. Until then, <a href="section.html">practice by question type</a>.</div>` : ''}
      ${!Eligibility.GATE && index.tests.some(unreviewed) ? '<div class="note" id="unreviewed-note"><b>Some questions here have not been checked by a person yet.</b> You can take these tests, but unchecked questions do not count toward your performance analysis or mastery.</div>' : ''}
      <div class="tlist">${index.tests.map((e, i) => `
        <article class="tcard">
          <h3>${esc(e.title)} ${e.demo ? '<span class="badge">Demo</span>' : ''}${shut(e) ? '<span class="badge">Not open yet</span>' : ''}</h3>
          <p class="muted">${esc(e.summary || '')}</p>
          ${e.diagnostic ? lastDiag(attempts, e) : ''}
          ${unreviewed(e) ? `<p class="small" id="why-${i}">${esc(reviewedText(Eligibility.info(e.file)))}</p>` : ''}
          <button type="button" class="blue" data-start="${i}"${shut(e) ? ` disabled aria-describedby="why-${i}"` : ''}>${e.diagnostic && attempts.some((a) => a.file === e.file) ? 'Retake' : 'Start'}</button>
        </article>`).join('') || '<p class="muted">No practice tests yet.</p>'}</div>
      ${attempts.length ? `<h3 class="sc-sub">Past attempts</h3><table class="att"><thead><tr><th>Test</th><th>Date</th>${SHOW_EST ? '<th>Total</th><th>R&amp;W</th><th>Math</th>' : '<th>R&amp;W correct</th><th>Math correct</th>'}<th></th></tr></thead><tbody>
        ${attempts.slice().reverse().map((a, i) => `<tr><td>${esc(a.title)}</td><td>${new Date(a.at).toLocaleDateString()}</td>${SHOW_EST ? `<td><b>${a.total ?? '–'}</b></td><td>${a.scores.reading_writing ?? '–'}</td><td>${a.scores.math ?? '–'}</td>` : `<td>${secCount(a, 'reading_writing')}</td><td>${secCount(a, 'math')}</td>`}<td><button type="button" class="linkish" data-att="${attempts.length - 1 - i}">Review</button></td></tr>`).join('')}
      </tbody></table>` : ''}
      <p class="sc-foot"><a href="index.html">← Back to home</a></p>
    </div>`;
    $('screen').querySelectorAll('[data-start]').forEach((b) => b.addEventListener('click', async () => {
      const entry = index.tests[Number(b.dataset.start)];
      b.disabled = true;
      try { test = await loadTest(entry); showIntro(); }
      catch { b.disabled = false; toast('Could not load this test. Check your connection and try again.', 'error'); }
    }));
    $('resume')?.addEventListener('click', resume);
    $('discard')?.addEventListener('click', () => ask('Discard the test in progress? Your answers will be lost.', () => { Store.remove(STATE_KEY); showList(); }, { ok: 'Discard', danger: true }));
    $('screen').querySelectorAll('[data-att]').forEach((b) => b.addEventListener('click', () => showResults(read(ATTEMPTS_KEY, [])[Number(b.dataset.att)])));
  }

  // ---------- 2. 规则说明 ----------
  // 第 2 模块会不会随第 1 模块的表现变：两个第 2 模块都在，而且题目不一样
  const m2Ids = (s, k) => (s.modules[k]?.questions || []).map((q) => q.id).join();
  const isAdaptive = (s) => !!s.modules.m2_easier && !!s.modules.m2_harder && m2Ids(s, 'm2_easier') !== m2Ids(s, 'm2_harder');
  function adaptiveRule() {
    const ad = test.sections.filter(isAdaptive);
    if (!ad.length) return 'Module 2 is the same set of questions for everyone. On the real SAT, Module 2 depends on how you do on Module 1. This test does not do that.';
    const where = ad.length < test.sections.length ? `In ${ad.map((s) => SECTION_TITLES[s.section]).join(' and ')}, how` : 'How';
    return `${where} you do on Module 1 decides whether Module 2 is easier or harder.`;
  }
  const singleModule = (s) => !s.modules.m2_easier && !s.modules.m2_harder;
  function showIntro() {
    chrome('screen');
    $('x-title').textContent = test.title;
    if (test.sections.every(singleModule)) return showDiagIntro();
    const rows = test.sections.map((s) => {
      const m1 = s.modules.m1, m2 = s.modules.m2_harder || s.modules.m2_easier;
      return `<tr><td>${SECTION_TITLES[s.section]}</td><td>${m1.questions.length} + ${m2.questions.length}</td><td>${fmt(m1.time)} + ${fmt(m2.time)}</td></tr>`;
    }).join('');
    $('screen').innerHTML = `<div class="sc-wrap">
      <h2 class="sc-title">${esc(test.title)}</h2>
      ${test.demo ? `<p class="note">${esc(test.description || '')}</p>` : ''}
      <table class="att"><thead><tr><th>Section</th><th>Questions</th><th>Time</th></tr></thead><tbody>${rows}</tbody></table>
      <ul class="rules">
        <li>Each section has two modules. Each module is timed separately, and the clock keeps running if you leave the page.</li>
        <li>Within a module you can move between questions, mark questions for review, and cross out answer choices.</li>
        <li>${adaptiveRule()}</li>
        <li>${test.allow_early_submit !== false ? 'If you finish early, you can review your answers and move on to the next module.' : 'You can only move on to the next module when time runs out.'} When time runs out, the module is submitted automatically.</li>
        <li>Once you move to the next module, you can't go back.</li>
        <li>There is a ${fmt(test.break_seconds ?? 600)} break between the two sections.</li>
        <li>Math: the Desmos calculator and the reference sheet are available for every question. There is no penalty for wrong answers.</li>
        <li>Answers are not shown during the test. You'll see ${SHOW_EST ? 'your estimated score' : 'how many you got right'} and a full review at the end.</li>
      </ul>
      ${blockedNote()}
      <div class="row-actions"><button type="button" class="blue" id="begin"${test.blocked ? ' disabled aria-describedby="blocked"' : ''}>Begin test</button><button type="button" class="pill big" id="back-list">Back</button></div>
    </div>`;
    $('begin').addEventListener('click', begin);
    $('back-list').addEventListener('click', showList);
  }
  // 开始考试。只能存一份进度：已经有一套没做完时，先问清楚再覆盖
  function begin() {
    if (test.blocked) return;
    const start = () => {
      for (const k of Object.keys(struck)) delete struck[k]; // 上一次考试划掉的选项不带过来
      st = { testFile: test.file, title: test.title, phase: 'module', sec: 0, mod: 'm1', q: 0, answers: {}, flags: {}, routes: {}, startedAt: Date.now(), ...(test.picks.length ? { picks: test.picks } : {}) };
      startModule();
    };
    const old = read(STATE_KEY, null);
    if (old?.phase && old.phase !== 'done') ask(`You have a test in progress: ${old.title || 'Untitled'}. Starting a new test discards it, and its answers will be lost.`, start, { ok: 'Discard and start', danger: true });
    else start();
  }

  // ---------- 3. 做一个模块 ----------
  function startModule() {
    st.phase = 'module';
    st.q = 0;
    st.deadline = Date.now() + mod().time * 1000;
    st.warned = mod().time <= 300; // 本来就不到 5 分钟的模块（演示版）不提醒
    save();
    showModule();
  }
  function moduleTitle() {
    if (singleModule(section())) return `Section ${st.sec + 1}: ${SECTION_TITLES[section().section]}`;
    return `Section ${st.sec + 1}, ${MODULE_NAMES[st.mod]}: ${SECTION_TITLES[section().section]}`;
  }
  function showModule() {
    chrome('module');
    $('x-title').textContent = moduleTitle();
    $('directions').innerHTML = section().section === 'math'
      ? '<p>The questions in this section address a number of important math skills. Use of a calculator is permitted for all questions. A reference sheet, calculator, and these directions can be accessed throughout the test. Unless otherwise indicated, all variables and expressions represent real numbers, figures are drawn to scale, and all figures lie in a plane.</p><p>For student-produced response questions, enter only one answer. You can enter up to 5 characters for a positive answer and up to 6 characters (including the negative sign) for a negative answer. Fractions and decimals are both accepted.</p>'
      : '<p>The questions in this section address a number of important reading and writing skills. Each question includes one or more passages, which may include a table or graph. Read each passage and question carefully, and then choose the best answer to the question based on the passage(s).</p><p>All questions in this section are multiple-choice with four answer choices. Each question has a single best answer.</p>';
    startTimer();
    renderQuestion();
  }

  // ---------- 每道题的用时 ----------
  // st.times['0.m1'][题目 id] = 秒数。切换题目、去检查页、交卷、离开页面时把时间记上
  let clk = null; // { key, id, since }
  function flushTime() {
    if (!clk || !st) return;
    const add = (Date.now() - clk.since) / 1000;
    st.times ||= {};
    const tm = (st.times[clk.key] ||= {});
    tm[clk.id] = Math.min(3600, Math.round(((tm[clk.id] || 0) + add) * 10) / 10);
    // 学习时间目标：管理员试做不算
    if (test && test.file !== 'preview' && add > 0) Goals.log('minutes', Math.min(add, 3600) / 60);
    clk = null;
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { flushTime(); if (st) save(); }
    else if (st && st.phase === 'module' && !$('xmain').hidden) clk = { key: `${st.sec}.${st.mod}`, id: qs()[st.q].id, since: Date.now() };
  });
  addEventListener('pagehide', () => { flushTime(); if (st) save(); });

  function renderQuestion() {
    const list = qs();
    const q = list[st.q];
    flushTime();
    clk = { key: `${st.sec}.${st.mod}`, id: q.id, since: Date.now() };
    const isMath = section().section === 'math';
    document.body.classList.toggle('math', isMath);
    document.body.classList.toggle('single', isMath || !(q.passage || q.figure));
    $('pos').textContent = `Question ${st.q + 1} of ${list.length}`;
    $('prev').hidden = st.q === 0;
    $('next').hidden = false;
    $('next').textContent = 'Next';
    $('who').textContent = test.title;

    $('passage').innerHTML = !isMath && (q.passage || q.figure) ? fig(q) + (q.passage ? `<p class="passage${wic(q)}">${rich(q.passage)}</p>` : '') : '';
    const s = struck[q.id] || (struck[q.id] = new Set());
    const a = answers()[q.id];
    const f = flags()[q.id];
    let html = `<div class="qbar">
        <span class="qnum">${st.q + 1}</span>
        <button type="button" class="flag${f ? ' on' : ''}" id="flag" aria-pressed="${!!f}"><span class="bm" aria-hidden="true"></span>Mark for Review</button>
        ${q.type === 'multiple_choice' ? `<button type="button" class="abc${strikeMode ? ' on' : ''}" id="abc" aria-pressed="${strikeMode}" title="Cross out answer choices">ABC</button>` : ''}
      </div>`;
    if (isMath) html += fig(q);
    if (isMath && q.passage) html += `<p class="stem">${rich(q.passage)}</p>`;
    html += `<p class="question">${rich(q.question)}</p>`;
    if (q.type === 'multiple_choice') {
      html += '<ul class="choices">' + q.choices.map((c) => `
        <li class="crow${s.has(c.label) ? ' struck' : ''}">
          <button type="button" class="choice${a === c.label ? ' picked' : ''}" data-label="${esc(c.label)}">
            <span class="bubble">${esc(c.label)}</span><span class="ctext">${esc(c.text) || '<em>(no punctuation)</em>'}</span>
          </button>
          ${strikeMode ? `<button type="button" class="strike" data-strike="${esc(c.label)}" aria-label="Cross out ${esc(c.label)}">${s.has(c.label) ? 'Undo' : `<span>${esc(c.label)}</span>`}</button>` : ''}
        </li>`).join('') + '</ul>';
    } else {
      html += `<div class="spr"><input type="text" id="spr-input" maxlength="6" inputmode="decimal" autocomplete="off" value="${esc(a || '')}" aria-label="Your answer"></div>
        <p class="preview-label">Answer Preview: <span id="spr-preview">${esc(a || '')}</span></p>`;
    }
    $('card').innerHTML = html;
    renderMath($('card'));
    renderMath($('passage'));
    $('pane-right').scrollTop = 0; $('pane-left').scrollTop = 0;
    Annotate.attach({
      roots: { passage: $('passage').querySelector('.passage'), stem: $('card').querySelector('.stem'), question: $('card').querySelector('.question') },
      key: `${st.sec}.${st.mod}.${q.id}`, store: ANN,
    });

    $('card').querySelectorAll('.choice').forEach((b) => b.addEventListener('click', () => {
      if (b.closest('.crow').classList.contains('struck')) return;
      answers()[q.id] = b.dataset.label; markAnswered(q.id); save();
      $('card').querySelectorAll('.choice').forEach((x) => x.classList.toggle('picked', x === b));
    }));
    $('card').querySelectorAll('[data-strike]').forEach((b) => b.addEventListener('click', () => {
      const l = b.dataset.strike;
      if (s.has(l)) s.delete(l); else { s.add(l); if (answers()[q.id] === l) { delete answers()[q.id]; save(); } }
      renderQuestion();
    }));
    $('abc')?.addEventListener('click', () => { strikeMode = !strikeMode; renderQuestion(); });
    $('flag').addEventListener('click', () => {
      if (flags()[q.id]) delete flags()[q.id]; else flags()[q.id] = true;
      save();
      $('flag').classList.toggle('on', !!flags()[q.id]); $('flag').setAttribute('aria-pressed', String(!!flags()[q.id]));
    });
    const inp = $('spr-input');
    if (inp) inp.addEventListener('input', () => {
      const v = inp.value.trim();
      if (v) { answers()[q.id] = v; markAnswered(q.id); } else delete answers()[q.id];
      $('spr-preview').textContent = v;
      save();
    });
  }

  // ---------- 检查页 ----------
  function showReview() {
    flushTime();
    st.phase = 'review'; save();
    chrome('review');
    $('xmain').hidden = true; $('screen').hidden = false;
    $('pos').textContent = '';
    $('prev').hidden = false;
    $('next').textContent = 'Next';
    const early = test.allow_early_submit !== false; // Bluebook 允许提前进入下一模块
    $('next').hidden = !early;
    $('screen').innerHTML = `<div class="sc-wrap center">
      <h2 class="sc-title">Check Your Work</h2>
      <p class="sc-lead">${early
        ? 'Review your answers before you move on. Select a question to go back to it. When you\'re ready, select Next to submit this module.'
        : 'Select a question to go back to it. This module will be submitted automatically when time runs out; you can\'t move on before then.'}</p>
      <div class="review-box">
        <div class="rv-head"><strong>${esc(moduleTitle())}</strong>
          <span class="legend"><span><i class="lg todo"></i>Unanswered</span><span><i class="lg lgflag"></i>For Review</span></span></div>
        <div class="qgrid">${gridCells(false)}</div>
      </div>
    </div>`;
    $('screen').querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => { st.q = Number(b.dataset.i); st.phase = 'module'; save(); chrome('module'); renderQuestion(); }));
  }
  function gridCells(markCurrent) {
    return qs().map((q, i) => {
      const cls = [markCurrent && i === st.q ? 'cur' : '', answers()[q.id] ? '' : 'todo', flags()[q.id] ? 'flag' : ''].join(' ');
      return `<button type="button" class="qcell ${cls}" data-i="${i}" aria-label="Question ${i + 1}">${i + 1}</button>`;
    }).join('');
  }

  // ---------- 交卷和分配第二模块 ----------
  function correctCount(secIdx, modKey) {
    const m = test.sections[secIdx].modules[modKey];
    const a = st.answers[`${secIdx}.${modKey}`] || {};
    return m.questions.filter((q) => isCorrect(q, a[q.id])).length;
  }
  function submitModule() {
    flushTime();
    stopTimer();
    strikeMode = false;
    if (singleModule(section())) {
      if (st.sec + 1 < test.sections.length) {
        if ((test.break_seconds ?? 0) > 0) return startBreak();
        // 和 Bluebook 一样：不停在确认页，直接进入下一部分
        st.sec += 1; st.mod = 'm1';
        return startModule();
      }
      return finish();
    }
    if (st.mod === 'm1') {
      const s = section();
      const ratio = correctCount(st.sec, 'm1') / Math.max(1, s.modules.m1.questions.length);
      // 只有一个第 2 模块（后台现在这样存，按「难」算）时，所有人都进它；两个都有时按第 1 模块的正确率分
      st.mod = s.modules.m2_harder && (!s.modules.m2_easier || ratio >= (s.route_threshold ?? 0.6)) ? 'm2_harder' : 'm2_easier';
      st.routes[st.sec] = st.mod;
      // 和 Bluebook 一样：Module 1 时间到或提前交卷后，直接开始 Module 2，中间没有确认页
      startModule();
    } else if (st.sec + 1 < test.sections.length) {
      startBreak();
    } else {
      finish();
    }
  }

  // ---------- 休息 ----------
  function startBreak() {
    st.phase = 'break';
    st.breakEnd = Date.now() + (test.break_seconds ?? 600) * 1000;
    save();
    showBreak();
  }
  function showBreak() {
    chrome('screen');
    $('x-title').textContent = 'Break';
    $('screen').innerHTML = `<div class="sc-wrap center break">
      <p class="sc-lead">Remaining break time:</p>
      <div class="bigclock" id="bclock"></div>
      <button type="button" class="blue" id="resume-test">Resume Testing</button>
      <div class="note">You can take a break before the next section. Stay on this page; the next section begins when the break ends or when you select Resume Testing.</div>
    </div>`;
    const upd = () => {
      const left = Math.ceil((st.breakEnd - Date.now()) / 1000);
      if ($('bclock')) $('bclock').textContent = fmt(Math.max(0, left));
      if (left <= 0) endBreak();
    };
    $('resume-test').addEventListener('click', endBreak);
    // 先装好计时器再算第一次：休息已经结束时 upd 会直接开始下一科，后装的计时器会把下一科的计时顶掉
    stopTimer();
    tick = setInterval(upd, 500);
    upd();
  }
  function endBreak() {
    stopTimer();
    st.sec += 1; st.mod = 'm1';
    startModule();
  }

  // ---------- 计时 ----------
  let hidden = false;
  function startTimer() {
    stopTimer();
    const upd = () => {
      const left = Math.ceil((st.deadline - Date.now()) / 1000);
      $('timer').textContent = fmt(Math.max(0, left));
      if (left <= 300 && !st.warned) {
        st.warned = true; save();
        hidden = false; $('timer').style.visibility = ''; $('timer-btn').textContent = 'Hide';
        toast('5 minutes remaining in this module.');
      }
      $('timer').classList.toggle('low', left <= 300 && mod().time > 300);
      if (left <= 0) { toast('Time is up. This module has been submitted.'); submitModule(); }
    };
    tick = setInterval(upd, 500); // 先装计时器再算第一次，原因同 showBreak
    upd();
  }
  function stopTimer() { if (tick) { clearInterval(tick); tick = null; } }
  $('timer-btn').addEventListener('click', () => {
    hidden = !hidden;
    $('timer').style.visibility = hidden ? 'hidden' : '';
    $('timer-btn').textContent = hidden ? 'Show' : 'Hide';
  });
  // 共用的提示条（ui.js）。模考界面固定英文，所以文字直接写英文
  function toast(msg, tone = 'info') { UI.toast(msg, tone === 'error' ? { tone } : { tone, duration: 5000 }); }

  // ---------- 成绩 ----------
  // 注意：官方用复杂的统计模型（IRT）算分，这里只是根据正确率和第二模块难度做的估算
  function scaled(c1, n1, c2, n2, harder) {
    const w = harder ? 1.2 : 1;
    const p = (c1 + c2 * w) / Math.max(1, n1 + n2 * w);
    const raw = harder ? 200 + 600 * p : 200 + 450 * p; // 简单路线最高约 650
    return Math.round(raw / 10) * 10;
  }
  // 试点账号登录时上传：先记这次模考的成绩（pilot_mock_results，不含估分），再记每道题的作答（pilot_attempts，source: mock，set_id = 成绩的 id）
  // seen：交卷前已经做过的题（sat-progress-v1），这些题记成 retry
  function recordPilot(result, seen) {
    const sections = {};
    for (const k of ['reading_writing', 'math']) {
      const c = result['count_' + k];
      if (c) sections[k] = { route: result['route_' + k] || null, c1: c.c1, n1: c.n1, c2: c.c2, n2: c.n2 };
    }
    const rid = Pilot.recordMockResult({
      test_file: result.file, test_title: result.title, kind: result.diagnostic ? 'diagnostic' : 'full', sections,
      items: result.detail.map((d) => ({ q: d.q.id, sec: d.sec, mod: d.mod, n: d.n })),
      question_count: result.detail.length, correct_count: result.detail.filter((d) => d.ok).length,
      started_at: result.startedAt ? new Date(result.startedAt).toISOString() : null, created_at: new Date(result.at).toISOString(),
    }) || null;
    if (rid) result.rid = rid; // 本地成绩也记下 id：换设备拉回时靠它判断是不是同一次
    for (const d of result.detail) {
      d.uid = Pilot.recordAttempt({
        question_id: d.q.id, source: 'mock', section: d.sec, domain: d.q.domain, skill: d.q.skill, difficulty: d.q.difficulty,
        selected_answer: d.ans == null ? null : String(d.ans), is_correct: d.ok, time_spent_seconds: d.time,
        // 模考不量查词次数：不传，存 null
        attempt_kind: seen[d.q.id] ? 'retry' : 'original', set_id: rid || 'mock-' + result.at.toString(36),
        created_at: new Date(d.at || result.at).toISOString(),
      }) || undefined; // 本地成绩里也记下这条作答的 id，错题本选错因时用它对上
    }
  }
  // 以前只留最近 20 次模考，更早的整条删掉（成绩和逐题记录都没了）。
  // 现在全部保留：最近 20 次保留完整题目（可以逐题复盘），更早的只留统计要用的字段，省空间
  const SLIM_KEYS = ['id', 'section', 'domain', 'skill', 'difficulty', 'answer', 'status', 'approved_at'];
  function slimOld(attempts) {
    return attempts.map((a, i) => (i >= attempts.length - 20 || a.slim ? a : {
      ...a, slim: true, detail: (a.detail || []).map((d) => ({ ...d, q: Object.fromEntries(SLIM_KEYS.filter((k) => d.q?.[k] != null).map((k) => [k, d.q[k]])) })),
    }));
  }
  const blankAns = Attempts.isBlank;
  // 学习目标「做题数」：模考里真正作答的题也算（空白不算；演示模考不算）
  function logAnswered(result) {
    if (result.file === 'demo.json') return;
    const n = result.detail.filter((d) => !blankAns(d.ans)).length;
    if (n) Goals.log('questions', n);
  }
  function finish() {
    stopTimer();
    const result = { title: test.title, file: test.file, at: Date.now(), startedAt: st.startedAt || null, scores: {}, detail: [], total: 0 };
    if (test.sections.every(singleModule)) return finishDiagnostic(result);
    test.sections.forEach((s, i) => {
      const m2 = st.routes[i] || 'm2_easier';
      const c1 = correctCount(i, 'm1'), n1 = s.modules.m1.questions.length;
      const c2 = correctCount(i, m2), n2 = s.modules[m2].questions.length;
      // 两个第二模块是同一套题时（比如 Practice Test 1），路线不改变题目难度，不按路线封顶，免得第 1 模块差一题就差 100 多分
      const sameM2 = !!s.modules.m2_easier && !!s.modules.m2_harder && !isAdaptive(s);
      const score = sameM2 ? Math.round((200 + 600 * (c1 + c2) / Math.max(1, n1 + n2)) / 10) * 10 : scaled(c1, n1, c2, n2, m2 === 'm2_harder');
      result.scores[s.section] = score;
      result.total += score;
      for (const mk of ['m1', m2]) {
        const a = st.answers[`${i}.${mk}`] || {};
        s.modules[mk].questions.forEach((q, qi) => result.detail.push({ sec: s.section, mod: mk, n: qi + 1, q, ans: a[q.id] ?? null, ok: isCorrect(q, a[q.id]), time: st.times?.[`${i}.${mk}`]?.[q.id] != null ? Math.round(st.times[`${i}.${mk}`][q.id]) : null, at: st.answeredAt?.[`${i}.${mk}`]?.[q.id] ?? null }));
      }
      result[`route_${s.section}`] = m2;
      if (isAdaptive(s)) (result.adaptive ||= {})[s.section] = true; // 只有真的按表现分了难易，成绩页才说「难 / 简单」
      result[`count_${s.section}`] = { c1, n1, c2, n2 };
    });
    if (test.file !== 'preview') { // 管理员试做不算成绩
      const attempts = read(ATTEMPTS_KEY, []);
      attempts.push(result);
      recordPilot(result, read(KEYS.progress, {})); // 先记上传，detail 里才有 uid
      if (!write(ATTEMPTS_KEY, slimOld(attempts))) { Pilot.noteStorageFull(); toast('This browser is out of storage space, so this result could not be saved on this device.', 'error'); }
      Goals.log('mocks');
      // 做错的题记进错题本（只记题库 questions.json 里有的题，这样可以在做题页重做）
      const progress = read(KEYS.progress, {});
      // 没作答的题不算做过、也不算做错（stats.js 的口径），不进错题本
      for (const d of result.detail) if (!isMockOnly(d.q.id) && !blankAns(d.ans)) progress[d.q.id] = { tries: (progress[d.q.id]?.tries || 0) + 1, lastCorrect: d.ok };
      write(KEYS.progress, progress);
      logAnswered(result);
    }
    Store.remove(STATE_KEY);
    st = null;
    showResults(result);
  }
  // ---------- 诊断测试 ----------
  // 每科一个模块，不分难易路线。用能力分（按难度加权）估分：每科分数 ≈ 200 + 6 × 能力分
  const ability = (rs) => Scoring.ability(rs.map((r) => ({ ok: r.ok, diff: r.q.difficulty })));
  function showDiagIntro() {
    const n = test.sections.reduce((a, s) => a + s.modules.m1.questions.length, 0);
    const rows = test.sections.map((s) => `<tr><td>${SECTION_TITLES[s.section]}</td><td>${s.modules.m1.questions.length}</td><td>${fmt(s.modules.m1.time)}</td></tr>`).join('');
    $('screen').innerHTML = `<div class="sc-wrap">
      <h2 class="sc-title">${esc(test.title)}</h2>
      <p class="sc-lead">${esc(test.description || 'A short test that covers every question type, so you can see which question types to practice first.')}</p>
      ${test.sections.length === 1 ? '<p>It works like Module 1 of the real test: the same number of questions, the same time limit, and questions from easy to hard. Question types appear in about the same proportions as on the real test.</p>' : ''}
${blockedNote()}
      <table class="att"><thead><tr><th>Section</th><th>Questions</th><th>Time</th></tr></thead><tbody>${rows}</tbody></table>
      <ul class="rules">
        <li>${n} questions in total, from easy to hard, covering all ${test.sections.length === 1 ? 4 : 8} question types${test.sections.length === 1 ? ' in this section' : ''}.</li>
        <li>Each section is timed. You can move between questions, mark them for review, and cross out choices.</li>
        <li>Answers are shown at the end, with ${SHOW_EST ? 'an estimated score' : 'the number you got right'}, with a report by question type.</li>
        ${test.sections.some((s) => s.section === 'math') ? '<li>Math: the Desmos calculator and the reference sheet are available.</li>' : ''}
      </ul>
      <div class="row-actions"><button type="button" class="blue" id="begin"${n && !test.blocked ? '' : ' disabled'}>Begin</button><button type="button" class="pill big" id="back-list">Back</button></div>
    </div>`;
    $('begin').addEventListener('click', begin);
    $('back-list').addEventListener('click', showList);
  }
  function finishDiagnostic(result) {
    result.diagnostic = true;
    test.sections.forEach((s, i) => {
      const a = st.answers[`${i}.m1`] || {};
      const rs = s.modules.m1.questions.map((q, qi) => ({ sec: s.section, mod: 'm1', n: qi + 1, q, ans: a[q.id] ?? null, ok: isCorrect(q, a[q.id]), time: st.times?.[`${i}.m1`]?.[q.id] != null ? Math.round(st.times[`${i}.m1`][q.id]) : null, at: st.answeredAt?.[`${i}.m1`]?.[q.id] ?? null }));
      result.detail.push(...rs);
      const score = rs.length ? Math.max(200, Math.min(800, Math.round((200 + 6 * ability(rs)) / 10) * 10)) : null;
      result.scores[s.section] = score;
      result.total += score || 0;
      result[`count_${s.section}`] = { c1: rs.filter((r) => r.ok).length, n1: rs.length, c2: 0, n2: 0 };
    });
    if (test.sections.length < 2) result.total = null; // 分科诊断只有一科分数，总分在看板上把两科合起来算
    if (test.file !== 'preview') {
      const attempts = read(ATTEMPTS_KEY, []);
      attempts.push(result);
      recordPilot(result, read(KEYS.progress, {})); // 先记上传，detail 里才有 uid
      if (!write(ATTEMPTS_KEY, slimOld(attempts))) { Pilot.noteStorageFull(); toast('This browser is out of storage space, so this result could not be saved on this device.', 'error'); }
      const progress = read(KEYS.progress, {});
      // 没作答的题不算做过、也不算做错（stats.js 的口径），不进错题本
      for (const d of result.detail) if (!isMockOnly(d.q.id) && !blankAns(d.ans)) progress[d.q.id] = { tries: (progress[d.q.id]?.tries || 0) + 1, lastCorrect: d.ok };
      write(KEYS.progress, progress);
      logAnswered(result);
    }
    Store.remove(STATE_KEY);
    st = null;
    showResults(result);
  }
  // 只做了一科时，提示去做另一科，两科都做完看板上会合成一个预测总分
  function otherDiag(r) {
    if (r.total != null || !index) return '';
    const done = new Set(read(ATTEMPTS_KEY, []).filter((a) => a.diagnostic).map((a) => a.file));
    const e = index.tests.find((x) => x.diagnostic && x.file !== r.file && !done.has(x.file) && !shut(x));
    return e ? `<p>${SHOW_EST ? 'Take the other section too, and the dashboard will combine both into a predicted total score.' : 'Take the other section too, so you have results for both sections.'} <a href="#${esc(e.id)}">${esc(e.title)} →</a></p>` : '';
  }
  // 交卷后的逐题解析：按学习偏好的语言显示，每道题可以单独切换中英（prefs.js）。考试本身始终是英文
  const expl = (q) => Explain.explain(q, { source: 'mock' });

  function showDiagResults(r) {
    chrome('screen');
    $('x-title').textContent = 'Diagnostic Results';
    const secs = Object.keys(r.scores);
    $('screen').innerHTML = `<div class="sc-wrap">
      <p class="muted">${esc(r.title)} · ${new Date(r.at).toLocaleString()}</p>
      <div class="score-hero">
        ${!SHOW_EST ? secs.map((k) => `<div><span class="lbl">${SECTION_TITLES[k]}</span><span class="big">${r['count_' + k].c1}/${r['count_' + k].n1}</span><span class="muted">correct</span></div>`).join('') : `${r.total != null ? `<div><span class="lbl">Estimated total</span><span class="big">${r.total}</span><span class="muted">400–1600 · ±60</span></div>` : ''}
        ${secs.map((k) => r.total != null
          ? `<div><span class="lbl">${SECTION_TITLES[k]}</span><span class="mid">${r.scores[k] ?? '–'}</span><span class="muted">${r['count_' + k].c1} of ${r['count_' + k].n1} correct</span></div>`
          : `<div><span class="lbl">Estimated ${SECTION_TITLES[k]} score</span><span class="big">${r.scores[k] ?? '–'}</span><span class="muted">200–800 · about ±40 · ${r['count_' + k].c1} of ${r['count_' + k].n1} correct</span></div>`).join('')}`}
      </div>
      <p class="note">${SHOW_EST ? 'This is a rough estimate from one module. It weighs harder questions more, but a full practice test gives a more reliable score.' : 'KnowPath does not estimate SAT scores yet, because our estimates have not been checked against real scores.'}</p>
      ${otherDiag(r)}
      <div class="row-actions"><a class="blue" href="dashboard.html#report-${r.at}">See the full report</a><button type="button" class="pill big" id="to-list">Back to practice tests</button></div>
      <h3 class="sc-sub">Question review</h3>${r.slim ? '<p class="note">The full question text is not kept for this older attempt on this device. Your answers and results are kept.</p>' : ''}
      ${secs.map((k) => `<h4>${SECTION_TITLES[k]}</h4><div class="rv-list">${r.detail.filter((d) => d.sec === k).map((d) => `
        <details class="rv ${d.ok ? 'ok' : d.ans == null ? 'skip' : 'bad'}">
          <summary><span class="tag">${d.ok ? 'Correct' : d.ans == null ? 'Omitted' : 'Incorrect'}</span> Q${d.n} <span class="muted">Your answer: ${esc(d.ans ?? '—')} · Correct: ${esc(d.q.answer)}${d.time != null ? ` · Time: ${fmt(d.time)}` : ''}</span></summary>
          ${fig(d.q)}${d.q.passage ? `<p class="passage${wic(d.q)}">${rich(d.q.passage)}</p>` : ''}
          <p class="question">${rich(d.q.question)}</p>
          ${d.q.choices ? `<ul class="rv-choices">${d.q.choices.map((c) => `<li class="${c.label === d.q.answer ? 'right' : c.label === d.ans ? 'wrong' : ''}"><b>${esc(c.label)}.</b> ${esc(c.text)}</li>`).join('')}</ul>` : ''}
          ${expl(d.q)}
        </details>`).join('')}</div>`).join('')}
    </div>`;
    renderMath($('screen'));
    $('to-list').addEventListener('click', showList);
  }

  const m2Label = (r, k) => (r.adaptive?.[k] ? ` · Module 2: ${r['route_' + k] === 'm2_harder' ? 'harder' : 'easier'}` : '');

  async function showResults(r) {
    stopTimer();
    // 换设备拉回的、较早的模考没存题目内容：先从模考文件补回来
    if (r.slim) {
      [r] = await Content.fillQuestions([r], await Content.questions().catch(() => []));
      r.slim = r.detail.some((d) => !d.q?.question); // 还有读不到的才显示「没有保留题目」
    }
    if (r.diagnostic) return showDiagResults(r);
    chrome('screen');
    $('x-title').textContent = 'Your Results';
    const secs = Object.keys(r.scores);
    $('screen').innerHTML = `<div class="sc-wrap">
      <p class="muted">${esc(r.title)} · ${new Date(r.at).toLocaleString()}</p>
      <div class="score-hero">
        ${SHOW_EST ? `<div><span class="lbl">Total score (estimate)</span><span class="big">${r.total}</span><span class="muted">400–1600</span></div>` : ''}
        ${secs.map((k) => `<div><span class="lbl">${SECTION_TITLES[k]}</span>${SHOW_EST ? `<span class="mid">${r.scores[k]}</span><span class="muted">200–800${m2Label(r, k)}</span>` : `<span class="big">${r['count_' + k].c1 + r['count_' + k].c2}/${r['count_' + k].n1 + r['count_' + k].n2}</span><span class="muted">correct${m2Label(r, k)}</span>`}
          <span class="muted">M1 ${r['count_' + k].c1}/${r['count_' + k].n1} · M2 ${r['count_' + k].c2}/${r['count_' + k].n2}</span></div>`).join('')}
      </div>
      <p class="note">${SHOW_EST ? 'This score is an estimate. The real SAT uses a statistical model (item response theory) that also weighs how hard each question is, so your official score can differ.' : 'KnowPath does not estimate SAT scores yet, because our estimates have not been checked against real scores. Add your official or Bluebook scores on the Performance page.'}</p>
      <h3 class="sc-sub">Question review</h3>${r.slim ? '<p class="note">The full question text is not kept for this older attempt on this device. Your answers and results are kept.</p>' : ''}
      ${secs.map((k) => `<h4>${SECTION_TITLES[k]}</h4><div class="rv-list">${r.detail.filter((d) => d.sec === k).map((d) => `
        <details class="rv ${d.ok ? 'ok' : d.ans == null ? 'skip' : 'bad'}">
          <summary><span class="tag">${d.ok ? 'Correct' : d.ans == null ? 'Omitted' : 'Incorrect'}</span> ${MODULE_NAMES[d.mod]} · Q${d.n} <span class="muted">Your answer: ${esc(d.ans ?? '—')} · Correct: ${esc(d.q.answer)}${d.time != null ? ` · Time: ${fmt(d.time)}` : ''}</span></summary>
          ${fig(d.q)}${d.q.passage ? `<p class="passage${wic(d.q)}">${rich(d.q.passage)}</p>` : ''}
          <p class="question">${rich(d.q.question)}</p>
          ${d.q.choices ? `<ul class="rv-choices">${d.q.choices.map((c) => `<li class="${c.label === d.q.answer ? 'right' : c.label === d.ans ? 'wrong' : ''}"><b>${esc(c.label)}.</b> ${esc(c.text)}</li>`).join('')}</ul>` : ''}
          ${expl(d.q)}
        </details>`).join('')}</div>`).join('')}
      <div class="row-actions"><button type="button" class="blue" id="to-list">Back to practice tests</button>${r.file !== 'preview' && r.at ? `<a class="pill big" href="dashboard.html#report-${r.at}">Detailed report</a>` : ''}<a class="pill big" href="mistakes.html">Mistakes</a></div>
    </div>`;
    renderMath($('screen'));
    $('to-list').addEventListener('click', showList);
  }

  // ---------- 恢复进度 ----------
  async function resume() {
    st = read(STATE_KEY, null);
    if (!st) return showList();
    // 后台发布的模考：连不上数据库时列表里没有它，不能因此把进度删掉
    const file = st.testFile || '';
    const entry = index.tests.find((e) => e.file === file)
      || (file.startsWith('remote:') ? { id: file.slice(7), file } : null);
    if (!entry) { Store.remove(STATE_KEY); st = null; return showList(); }
    try { test = await loadTest(entry, st); }
    catch {
      st = null; showList();
      toast('Could not load this test. Your progress is still saved. Check your connection and try again.', 'error');
      return;
    }
    if (st.phase === 'break') return showBreak();
    if (st.phase === 'transition') return startModule(); // 旧版本存下的“确认页”进度：直接开始下一模块
    if (Date.now() >= st.deadline) return submitModule(); // 离开期间时间已经用完
    if (st.phase === 'review') { showModule(); return showReview(); }
    showModule();
  }

  // ---------- 按钮 ----------
  $('prev').addEventListener('click', () => {
    if (st.phase === 'review') { st.phase = 'module'; st.q = qs().length - 1; save(); chrome('module'); renderQuestion(); return; }
    if (st.q > 0) { st.q--; save(); renderQuestion(); }
  });
  $('next').addEventListener('click', () => {
    if (st.phase === 'review') {
      submitModule(); // 和 Bluebook 一样：检查页点 Next 直接进入下一模块，不再弹确认框
      return;
    }
    if (st.q < qs().length - 1) { st.q++; save(); renderQuestion(); } else showReview();
  });
  $('qnav-btn').addEventListener('click', () => {
    const p = $('qgrid-panel');
    $('qgrid-title').textContent = moduleTitle();
    $('qgrid').innerHTML = gridCells(true);
    p.hidden = !p.hidden;
  });
  $('qgrid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    st.q = Number(b.dataset.i); save(); renderQuestion(); $('qgrid-panel').hidden = true;
  });
  $('go-review').addEventListener('click', () => { $('qgrid-panel').hidden = true; showReview(); });
  $('ref-btn').addEventListener('click', () => { ExamTools.renderRef(); $('ref').hidden = !$('ref').hidden; });
  $('dir-btn').addEventListener('click', () => { $('directions').hidden = !$('directions').hidden; });
  $('more-btn').addEventListener('click', () => { $('more-menu').hidden = !$('more-menu').hidden; });
  $('more-menu').addEventListener('click', (e) => {
    if (e.target.closest('[data-go=exit]')) {
      $('more-menu').hidden = true;
      if (!st) return showList();
      ask('Exit the test? Your progress is saved and you can resume later, but the timer keeps running.', () => {
        // 放开进度：不然离开页面时会再存一次，把刚丢弃的考试又写回来，在列表上停留的时间也会算进做题用时
        if (st) { flushTime(); save(); st = null; }
        showList();
      }, { ok: 'Exit test' });
    }
  });
  document.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) e.target.closest('.pop-panel').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.pop-panel, .menu').forEach((p) => (p.hidden = true)); });

  // 确认对话框（ui.js 的 Modal：焦点留在框里、Esc 取消、关掉后焦点回到原来的按钮）
  async function ask(text, yes, { ok = 'Yes', danger = false } = {}) {
    const v = await UI.modal({ body: text, actions: [{ label: 'Cancel', value: false }, { label: ok, value: true, primary: !danger, danger }] });
    if (v) yes();
  }

  // ---------- 启动 ----------
  ExamTools.init();
  // 网站自带的模考 + 管理员在后台发布的模考（Supabase）+ 管理员试做
  async function loadIndex() {
    const d = await Content.testFile('index.json');
    if (Content.remote()) {
      try {
        const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
        const remote = await Content.publishedTests({ signal: ctl.signal });
        clearTimeout(tm);
        d.tests = [...remote.map((r) => ({ id: r.id, title: r.title, summary: r.summary, file: 'remote:' + r.id })), ...d.tests];
      } catch { /* 连不上数据库时只显示自带的模考 */ }
    }
    if (location.hash === '#preview' && Store.raw(PREVIEW_KEY)) {
      try {
        const p = JSON.parse(Store.raw(PREVIEW_KEY));
        d.tests.unshift({ id: 'preview', title: (p.title || 'Untitled') + ' (admin preview)', summary: 'Preview of the version in the admin editor. Results are not saved to your progress.', file: 'preview', preview: true });
      } catch {}
    }
    return d;
  }
  // #diagnostic：直接打开诊断测试的说明页（看板上的“开始诊断测试”用）
  const hashEntry = () => index && index.tests.find((x) => x.diagnostic && '#' + x.id === location.hash);
  function openDiagnostic() {
    const e = hashEntry();
    if (e) loadTest(e).then((d) => { test = d; showIntro(); }).catch(showList); else showList();
  }
  addEventListener('hashchange', () => {
    const saved = read(STATE_KEY, null);
    if (hashEntry() && !(saved && saved.phase)) openDiagnostic();
  });
  // 加载时先显示占位卡片，免得连数据库的几秒里是一片空白
  chrome('screen');
  $('x-title').textContent = 'Practice Tests';
  $('screen').innerHTML = `<div class="sc-wrap" aria-busy="true"><h2 class="sc-title">Full-length practice tests</h2><p class="sr-only" role="status">Loading practice tests…</p><div class="tlist">${'<div class="tcard sk" aria-hidden="true"><i></i><i></i><i></i></div>'.repeat(3)}</div></div>`;
  loadIndex().then((d) => {
    index = d;
    const saved = read(STATE_KEY, null);
    if (saved && saved.phase && location.hash === '#resume') resume();
    else if (hashEntry() && !(saved && saved.phase)) openDiagnostic();
    else showList();
  }).catch(() => { chrome('screen'); $('screen').innerHTML = '<div class="sc-wrap"><h2 class="sc-title">Full-length practice tests</h2><p>Could not load practice tests. Check your connection and try again.</p><div class="row-actions"><button type="button" class="blue" onclick="location.reload()">Try again</button></div></div>'; });
}
