// 模考：规则按 Digital SAT。
// 两个科目（阅读和写作、数学），每科两个模块，各自单独计时；第二模块根据第一模块的正确率变难或变易；
// 两科之间休息；模块内可以前后翻题、标记、排除选项；时间到自动交卷；进入下一模块后不能返回。
// 模考题目在 tests/ 文件夹里，格式见 README。
{
  const $ = (id) => document.getElementById(id);
  const t = (s, v) => I18N.t(s, v);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 文章里写 __文字__ 会显示成下划线；figure 是题目配图（图片路径）
  const rich = (s) => esc(s).replace(/(?<!_)__([^_\n][^_]*?)__(?!_)/g, '<u>$1</u>');
  const fig = (q) => (q && q.figure ? `<figure class="qfig"><img src="${esc(q.figure)}" alt="${esc(q.figure_alt || 'Figure')}" loading="lazy"></figure>` : '');
  const norm = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();
  const STATE_KEY = 'sat-mock-state-v1';
  const ATTEMPTS_KEY = 'sat-mock-attempts-v1';
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 忽略 */ } };

  const SECTION_TITLES = { reading_writing: 'Reading and Writing', math: 'Math' };
  const MODULE_NAMES = { m1: 'Module 1', m2_easier: 'Module 2', m2_harder: 'Module 2' };

  let index = { tests: [] };   // tests/index.json
  let test = null;             // 当前模考（题目已经展开成完整对象）
  let st = null;               // 当前进度，会保存到 localStorage，刷新页面也能接着做
  let tick = null;
  let strikeMode = false;
  const struck = {};

  const save = () => write(STATE_KEY, st);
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
  const PREVIEW_KEY = 'sat-mock-preview-v1';
  const SB = window.SAT_SUPABASE || null;
  const sbFetch = (q) => fetch(`${SB.url}/rest/v1/${q}`, { headers: { apikey: SB.key } }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  async function loadTest(entry) {
    let data;
    if (entry.file === 'preview') data = JSON.parse(localStorage.getItem(PREVIEW_KEY));
    else if (entry.file.startsWith('remote:')) data = (await sbFetch(`mock_tests?select=data&id=eq.${encodeURIComponent(entry.id)}`))[0]?.data;
    else data = await fetch('tests/' + entry.file).then((r) => r.json());
    if (!data) throw new Error('test not found');
    // 题目可以直接写在模考文件里，也可以只写 id，从 questions.json 里找。
    // 诊断测试用「题位」：{ slot, domain, skill, difficulty, question }。question 空着时，自动从题库挑一道符合条件的题
    const items = data.sections.flatMap((s) => Object.values(s.modules).flatMap((m) => m.questions));
    // 空题位（question: null）也要读题库：typeof null 是 'object'，所以要单独判断
    const needIds = items.some((q) => typeof q === 'string' || (q && q.slot && (q.question == null || typeof q.question === 'string')));
    let bank = {};
    if (needIds) {
      const qb = await fetch('questions.json').then((r) => r.json());
      for (const q of qb.questions || []) bank[q.id] = q;
    }
    const empty = items.some((q) => q && q.slot && !q.question);
    const pool = empty ? await questionPool(bank) : [];
    const used = new Set();
    const pick = (slot, sec) => {
      const free = pool.filter((q) => q.section === sec && !used.has(q.id));
      const tries = [
        (q) => q.skill === slot.skill && q.difficulty === slot.difficulty,
        (q) => q.skill === slot.skill,
        (q) => q.domain === slot.domain && q.difficulty === slot.difficulty,
        (q) => q.domain === slot.domain,
      ];
      for (const f of tries) { const q = free.find(f); if (q) return q; }
      return null;
    };
    let filled = 0, slots = 0;
    for (const s of data.sections) {
      for (const m of Object.values(s.modules)) {
        // 先放固定的题，再给空题位挑题，避免挑到后面固定要用的题
        m.questions.forEach((q) => { const id = typeof q === 'string' ? q : q?.slot ? (typeof q.question === 'string' ? q.question : q.question?.id) : q?.id; if (id) used.add(id); });
        m.questions = m.questions.map((q) => {
          if (typeof q === 'string') return bank[q];
          if (q && q.slot) {
            slots++;
            const got = typeof q.question === 'string' ? bank[q.question] : q.question || pick(q, s.section);
            if (got) { filled++; used.add(got.id); }
            return got;
          }
          return q;
        }).filter(Boolean);
      }
    }
    data.slotInfo = slots ? { slots, filled } : null;
    data.file = entry.file;
    return data;
  }
  // 诊断测试的题库：questions.json + 演示模考里写好的原创题
  async function questionPool(bank) {
    const pool = Object.values(bank).filter((q) => q.status !== 'retired');
    try {
      const demo = await fetch('tests/demo.json').then((r) => r.json());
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
  function showList() {
    stopTimer();
    chrome('screen');
    $('x-title').textContent = 'Practice Tests';
    const saved = read(STATE_KEY, null);
    const attempts = read(ATTEMPTS_KEY, []);
    $('screen').innerHTML = `<div class="sc-wrap">
      <h2 class="sc-title">Full-length practice tests</h2>
      <p class="sc-lead">Timed like the real Digital SAT: two sections, two modules each, an adaptive second module, and a 10-minute break between sections.</p>
      ${saved && saved.phase !== 'done' ? `<div class="resume">You have a test in progress. <button type="button" class="blue" id="resume">Resume</button> <button type="button" class="pill big" id="discard">Discard</button></div>` : ''}
      <div class="tlist">${index.tests.map((e, i) => `
        <article class="tcard">
          <h3>${esc(e.title)} ${e.demo ? '<span class="badge">Demo</span>' : ''}${e.diagnostic ? '<span class="badge diag">Start here</span>' : ''}</h3>
          <p class="muted">${esc(e.summary || '')}</p>
          ${e.diagnostic ? lastDiag(attempts, e) : ''}
          <button type="button" class="blue" data-start="${i}">${e.diagnostic && attempts.some((a) => a.file === e.file) ? 'Retake' : 'Start'}</button>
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
    $('discard')?.addEventListener('click', () => ask('Discard the test in progress? Your answers will be lost.', () => { localStorage.removeItem(STATE_KEY); showList(); }, { ok: 'Discard', danger: true }));
    $('screen').querySelectorAll('[data-att]').forEach((b) => b.addEventListener('click', () => showResults(read(ATTEMPTS_KEY, [])[Number(b.dataset.att)])));
  }

  // ---------- 2. 规则说明 ----------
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
        <li>How you do on Module 1 decides whether Module 2 is easier or harder.</li>
        <li>${test.allow_early_submit !== false ? 'If you finish early, you can review your answers and move on to the next module.' : 'You can only move on to the next module when time runs out.'} When time runs out, the module is submitted automatically.</li>
        <li>Once you move to the next module, you can't go back.</li>
        <li>There is a ${fmt(test.break_seconds ?? 600)} break between the two sections.</li>
        <li>Math: the Desmos calculator and the reference sheet are available for every question. There is no penalty for wrong answers.</li>
        <li>Answers are not shown during the test. You'll see your estimated score and a full review at the end.</li>
      </ul>
      <div class="row-actions"><button type="button" class="blue" id="begin">Begin test</button><button type="button" class="pill big" id="back-list">Back</button></div>
    </div>`;
    $('begin').addEventListener('click', () => {
      st = { testFile: test.file, title: test.title, phase: 'module', sec: 0, mod: 'm1', q: 0, answers: {}, flags: {}, routes: {}, startedAt: Date.now() };
      startModule();
    });
    $('back-list').addEventListener('click', showList);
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
    if (window.Goals && test && test.file !== 'preview' && add > 0) Goals.log('minutes', Math.min(add, 3600) / 60);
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

    $('passage').innerHTML = !isMath && (q.passage || q.figure) ? fig(q) + (q.passage ? `<p class="passage">${rich(q.passage)}</p>` : '') : '';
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
    ExamTools.renderMath($('card'));
    ExamTools.renderMath($('passage'));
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
      $('flag').classList.toggle('on', !!flags()[q.id]);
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
  function isCorrect(q, ans) {
    if (ans == null || ans === '') return false;
    if (q.type === 'multiple_choice') return ans === q.answer;
    const okList = q.acceptable_answers || [q.answer];
    const toNum = (x) => { const s = norm(x); if (/^-?\d+\/\d+$/.test(s)) { const [n, d] = s.split('/'); return Number(n) / Number(d); } return Number(s); };
    return okList.some((x) => norm(x) === norm(ans) || (!isNaN(toNum(x)) && Math.abs(toNum(x) - toNum(ans)) < 1e-4));
  }
  function submitModule() {
    flushTime();
    stopTimer();
    strikeMode = false;
    if (singleModule(section())) {
      if (st.sec + 1 < test.sections.length) {
        if ((test.break_seconds ?? 0) > 0) return startBreak();
        const nextTitle = SECTION_TITLES[test.sections[st.sec + 1].section];
        st.transMsg = `${SECTION_TITLES[section().section]} is complete. ${nextTitle} is next.`;
        st.sec += 1; st.mod = 'm1';
        st.phase = 'transition'; save();
        return showTransition(st.transMsg, startModule);
      }
      return finish();
    }
    if (st.mod === 'm1') {
      const s = section();
      const ratio = correctCount(st.sec, 'm1') / Math.max(1, s.modules.m1.questions.length);
      st.mod = ratio >= (s.route_threshold ?? 0.6) && s.modules.m2_harder ? 'm2_harder' : 'm2_easier';
      st.routes[st.sec] = st.mod;
      st.transMsg = `Module 1 is complete. ${MODULE_NAMES[st.mod]} of ${SECTION_TITLES[s.section]} is next.`;
      st.phase = 'transition'; save();
      showTransition(`Module 1 is complete. ${MODULE_NAMES[st.mod]} of ${SECTION_TITLES[s.section]} is next.`, startModule);
    } else if (st.sec + 1 < test.sections.length) {
      startBreak();
    } else {
      finish();
    }
  }
  function showTransition(msg, next) {
    chrome('screen');
    $('screen').innerHTML = `<div class="sc-wrap center"><h2 class="sc-title">${esc(msg)}</h2><p class="sc-lead">The next module starts when you're ready.</p><button type="button" class="blue" id="go">Continue</button></div>`;
    $('go').addEventListener('click', next);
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
    upd();
    stopTimer();
    tick = setInterval(upd, 500);
    $('resume-test').addEventListener('click', endBreak);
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
    upd();
    tick = setInterval(upd, 500);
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
    if (!window.Pilot) return;
    const sections = {};
    for (const k of ['reading_writing', 'math']) {
      const c = result['count_' + k];
      if (c) sections[k] = { route: result['route_' + k] || null, c1: c.c1, n1: c.n1, c2: c.c2, n2: c.n2 };
    }
    const rid = window.Pilot.recordMockResult?.({
      test_file: result.file, test_title: result.title, kind: result.diagnostic ? 'diagnostic' : 'full', sections,
      items: result.detail.map((d) => ({ q: d.q.id, sec: d.sec, mod: d.mod, n: d.n })),
      question_count: result.detail.length, correct_count: result.detail.filter((d) => d.ok).length,
      started_at: result.startedAt ? new Date(result.startedAt).toISOString() : null, created_at: new Date(result.at).toISOString(),
    }) || null;
    if (rid) result.rid = rid; // 本地成绩也记下 id：换设备拉回时靠它判断是不是同一次
    for (const d of result.detail) {
      d.uid = window.Pilot.recordAttempt({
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
  const SLIM_KEYS = ['id', 'section', 'domain', 'skill', 'difficulty', 'answer'];
  function slimOld(attempts) {
    return attempts.map((a, i) => (i >= attempts.length - 20 || a.slim ? a : {
      ...a, slim: true, detail: (a.detail || []).map((d) => ({ ...d, q: Object.fromEntries(SLIM_KEYS.filter((k) => d.q?.[k] != null).map((k) => [k, d.q[k]])) })),
    }));
  }
  const blankAns = (a) => a == null || String(a).trim() === '';
  // 学习目标「做题数」：模考里真正作答的题也算（空白不算；演示模考不算）
  function logAnswered(result) {
    if (!window.Goals || result.file === 'demo.json') return;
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
      const ids = (k) => (s.modules[k]?.questions || []).map((q) => q.id).join();
      const sameM2 = !!s.modules.m2_easier && !!s.modules.m2_harder && ids('m2_easier') === ids('m2_harder');
      const score = sameM2 ? Math.round((200 + 600 * (c1 + c2) / Math.max(1, n1 + n2)) / 10) * 10 : scaled(c1, n1, c2, n2, m2 === 'm2_harder');
      result.scores[s.section] = score;
      result.total += score;
      for (const mk of ['m1', m2]) {
        const a = st.answers[`${i}.${mk}`] || {};
        s.modules[mk].questions.forEach((q, qi) => result.detail.push({ sec: s.section, mod: mk, n: qi + 1, q, ans: a[q.id] ?? null, ok: isCorrect(q, a[q.id]), time: st.times?.[`${i}.${mk}`]?.[q.id] != null ? Math.round(st.times[`${i}.${mk}`][q.id]) : null, at: st.answeredAt?.[`${i}.${mk}`]?.[q.id] ?? null }));
      }
      result[`route_${s.section}`] = m2;
      result[`count_${s.section}`] = { c1, n1, c2, n2 };
    });
    if (test.file !== 'preview') { // 管理员试做不算成绩
      const attempts = read(ATTEMPTS_KEY, []);
      attempts.push(result);
      recordPilot(result, read('sat-progress-v1', {})); // 先记上传，detail 里才有 uid
      write(ATTEMPTS_KEY, slimOld(attempts));
      if (window.Goals) Goals.log('mocks');
      // 做错的题记进错题本（只记题库 questions.json 里有的题，这样可以在做题页重做）
      const progress = read('sat-progress-v1', {});
      // 没作答的题不算做过、也不算做错（stats.js 的口径），不进错题本
      for (const d of result.detail) if (!/^(demo-|q-)/.test(d.q.id) && !blankAns(d.ans)) progress[d.q.id] = { tries: (progress[d.q.id]?.tries || 0) + 1, lastCorrect: d.ok };
      write('sat-progress-v1', progress);
      logAnswered(result);
    }
    localStorage.removeItem(STATE_KEY);
    st = null;
    showResults(result);
  }
  // ---------- 诊断测试 ----------
  // 每科一个模块，不分难易路线。用能力分（按难度加权）估分：每科分数 ≈ 200 + 6 × 能力分
  const DIFF_B = { easy: -1, medium: 0, hard: 1 };
  function ability(rs) {
    let th = 0;
    for (let k = 0; k < 30; k++) {
      let g = -th, h = -1;
      for (const r of rs) { const p = 1 / (1 + Math.exp(-(th - (DIFF_B[r.q.difficulty] ?? 0)))); g += (r.ok ? 1 : 0) - p; h -= p * (1 - p); }
      const step = g / h; th -= step; if (Math.abs(step) < 1e-6) break;
    }
    return 100 / (1 + Math.exp(-th));
  }
  function showDiagIntro() {
    const n = test.sections.reduce((a, s) => a + s.modules.m1.questions.length, 0);
    const rows = test.sections.map((s) => `<tr><td>${SECTION_TITLES[s.section]}</td><td>${s.modules.m1.questions.length}</td><td>${fmt(s.modules.m1.time)}</td></tr>`).join('');
    const info = test.slotInfo;
    $('screen').innerHTML = `<div class="sc-wrap">
      <h2 class="sc-title">${esc(test.title)}</h2>
      <p class="sc-lead">${esc(test.description || 'A short test that covers every question type, so we can estimate your score and find what to practice first.')}</p>
      ${test.sections.length === 1 ? '<p>It works like Module 1 of the real test: the same number of questions, the same time limit, and questions from easy to hard. Question types appear in about the same proportions as on the real test.</p>' : ''}
      ${info && info.filled < info.slots ? `<p class="note">The question bank is still growing: ${info.filled} of ${info.slots} questions are available right now, so the estimate will be rough.</p>` : ''}
      <table class="att"><thead><tr><th>Section</th><th>Questions</th><th>Time</th></tr></thead><tbody>${rows}</tbody></table>
      <ul class="rules">
        <li>${n} questions in total, from easy to hard, covering all ${test.sections.length === 1 ? 4 : 8} question types${test.sections.length === 1 ? ' in this section' : ''}.</li>
        <li>Each section is timed. You can move between questions, mark them for review, and cross out choices.</li>
        <li>Answers are shown at the end, with an estimated score, your level in each skill, and a study plan on the dashboard.</li>
        ${test.sections.some((s) => s.section === 'math') ? '<li>Math: the Desmos calculator and the reference sheet are available.</li>' : ''}
      </ul>
      <div class="row-actions"><button type="button" class="blue" id="begin"${n ? '' : ' disabled'}>Begin</button><button type="button" class="pill big" id="back-list">Back</button></div>
      ${n ? '' : '<p class="note">Not enough questions in the bank yet.</p>'}
    </div>`;
    $('begin').addEventListener('click', () => {
      st = { testFile: test.file, title: test.title, phase: 'module', sec: 0, mod: 'm1', q: 0, answers: {}, flags: {}, routes: {}, startedAt: Date.now() };
      startModule();
    });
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
      recordPilot(result, read('sat-progress-v1', {})); // 先记上传，detail 里才有 uid
      write(ATTEMPTS_KEY, slimOld(attempts));
      const progress = read('sat-progress-v1', {});
      // 没作答的题不算做过、也不算做错（stats.js 的口径），不进错题本
      for (const d of result.detail) if (!/^(demo-|q-)/.test(d.q.id) && !blankAns(d.ans)) progress[d.q.id] = { tries: (progress[d.q.id]?.tries || 0) + 1, lastCorrect: d.ok };
      write('sat-progress-v1', progress);
      logAnswered(result);
    }
    localStorage.removeItem(STATE_KEY);
    st = null;
    showResults(result);
  }
  // 只做了一科时，提示去做另一科，两科都做完看板上会合成一个预测总分
  function otherDiag(r) {
    if (r.total != null || !index) return '';
    const done = new Set(read(ATTEMPTS_KEY, []).filter((a) => a.diagnostic).map((a) => a.file));
    const e = index.tests.find((x) => x.diagnostic && x.file !== r.file && !done.has(x.file));
    return e ? `<p>${SHOW_EST ? 'Take the other section too, and the dashboard will combine both into a predicted total score.' : 'Take the other section too, so your skill levels cover both sections.'} <a href="#${esc(e.id)}">${esc(e.title)} →</a></p>` : '';
  }
  // 交卷后的逐题解析：按学习偏好的语言显示，每道题可以单独切换中英（prefs.js）。考试本身始终是英文
  const expl = (q) => (window.Prefs ? Prefs.explain(q, { source: 'mock' })
    : `<div class="expl">${esc(q.explanation || '')}</div>${q.choice_explanations ? `<dl class="expl">${Object.entries(q.choice_explanations).map(([k2, v]) => `<dt>${esc(k2)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}`);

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
      <p class="note">${SHOW_EST ? 'This is a rough estimate from one module. It weighs harder questions more, but a full practice test gives a more reliable score.' : 'KnowPath does not estimate SAT scores yet, because our estimates have not been checked against real scores. Your skill levels on the dashboard use every answer here.'}</p>
      ${otherDiag(r)}
      <div class="row-actions"><a class="blue" href="dashboard.html#report-${r.at}">See your skill levels and study plan</a><button type="button" class="pill big" id="to-list">Back to practice tests</button></div>
      <h3 class="sc-sub">Question review</h3>${r.slim ? '<p class="note">The full question text is not kept for this older attempt on this device. Your answers and results are kept.</p>' : ''}
      ${secs.map((k) => `<h4>${SECTION_TITLES[k]}</h4><div class="rv-list">${r.detail.filter((d) => d.sec === k).map((d) => `
        <details class="rv ${d.ok ? 'ok' : d.ans == null ? 'skip' : 'bad'}">
          <summary><span class="tag">${d.ok ? 'Correct' : d.ans == null ? 'Omitted' : 'Incorrect'}</span> Q${d.n} <span class="muted">Your answer: ${esc(d.ans ?? '—')} · Correct: ${esc(d.q.answer)}${d.time != null ? ` · Time: ${fmt(d.time)}` : ''}</span></summary>
          ${fig(d.q)}${d.q.passage ? `<p class="passage">${rich(d.q.passage)}</p>` : ''}
          <p class="question">${rich(d.q.question)}</p>
          ${d.q.choices ? `<ul class="rv-choices">${d.q.choices.map((c) => `<li class="${c.label === d.q.answer ? 'right' : c.label === d.ans ? 'wrong' : ''}"><b>${esc(c.label)}.</b> ${esc(c.text)}</li>`).join('')}</ul>` : ''}
          ${expl(d.q)}
        </details>`).join('')}</div>`).join('')}
    </div>`;
    ExamTools.renderMath($('screen'));
    $('to-list').addEventListener('click', showList);
  }

  function showResults(r) {
    stopTimer();
    if (r.diagnostic) return showDiagResults(r);
    chrome('screen');
    $('x-title').textContent = 'Your Results';
    const secs = Object.keys(r.scores);
    $('screen').innerHTML = `<div class="sc-wrap">
      <p class="muted">${esc(r.title)} · ${new Date(r.at).toLocaleString()}</p>
      <div class="score-hero">
        ${SHOW_EST ? `<div><span class="lbl">Total score (estimate)</span><span class="big">${r.total}</span><span class="muted">400–1600</span></div>` : ''}
        ${secs.map((k) => `<div><span class="lbl">${SECTION_TITLES[k]}</span>${SHOW_EST ? `<span class="mid">${r.scores[k]}</span><span class="muted">200–800 · Module 2: ${r['route_' + k] === 'm2_harder' ? 'harder' : 'easier'}</span>` : `<span class="big">${r['count_' + k].c1 + r['count_' + k].c2}/${r['count_' + k].n1 + r['count_' + k].n2}</span><span class="muted">correct · Module 2: ${r['route_' + k] === 'm2_harder' ? 'harder' : 'easier'}</span>`}
          <span class="muted">M1 ${r['count_' + k].c1}/${r['count_' + k].n1} · M2 ${r['count_' + k].c2}/${r['count_' + k].n2}</span></div>`).join('')}
      </div>
      <p class="note">${SHOW_EST ? 'This score is an estimate. The real SAT uses a statistical model (item response theory) that also weighs how hard each question is, so your official score can differ.' : 'KnowPath does not estimate SAT scores yet, because our estimates have not been checked against real scores. Add your official or Bluebook scores on the Performance page.'}</p>
      <h3 class="sc-sub">Question review</h3>${r.slim ? '<p class="note">The full question text is not kept for this older attempt on this device. Your answers and results are kept.</p>' : ''}
      ${secs.map((k) => `<h4>${SECTION_TITLES[k]}</h4><div class="rv-list">${r.detail.filter((d) => d.sec === k).map((d) => `
        <details class="rv ${d.ok ? 'ok' : d.ans == null ? 'skip' : 'bad'}">
          <summary><span class="tag">${d.ok ? 'Correct' : d.ans == null ? 'Omitted' : 'Incorrect'}</span> ${MODULE_NAMES[d.mod]} · Q${d.n} <span class="muted">Your answer: ${esc(d.ans ?? '—')} · Correct: ${esc(d.q.answer)}${d.time != null ? ` · Time: ${fmt(d.time)}` : ''}</span></summary>
          ${fig(d.q)}${d.q.passage ? `<p class="passage">${rich(d.q.passage)}</p>` : ''}
          <p class="question">${rich(d.q.question)}</p>
          ${d.q.choices ? `<ul class="rv-choices">${d.q.choices.map((c) => `<li class="${c.label === d.q.answer ? 'right' : c.label === d.ans ? 'wrong' : ''}"><b>${esc(c.label)}.</b> ${esc(c.text)}</li>`).join('')}</ul>` : ''}
          ${expl(d.q)}
        </details>`).join('')}</div>`).join('')}
      <div class="row-actions"><button type="button" class="blue" id="to-list">Back to practice tests</button>${r.file !== 'preview' && r.at ? `<a class="pill big" href="dashboard.html#report-${r.at}">Detailed report</a>` : ''}<a class="pill big" href="mistakes.html">Mistakes</a></div>
    </div>`;
    ExamTools.renderMath($('screen'));
    $('to-list').addEventListener('click', showList);
  }

  // ---------- 恢复进度 ----------
  async function resume() {
    st = read(STATE_KEY, null);
    if (!st) return showList();
    const entry = index.tests.find((e) => e.file === st.testFile);
    if (!entry) { localStorage.removeItem(STATE_KEY); return showList(); }
    test = await loadTest(entry);
    if (st.phase === 'break') return showBreak();
    if (st.phase === 'transition') return showTransition(st.transMsg || `Module 1 is complete. ${MODULE_NAMES[st.mod]} of ${SECTION_TITLES[section().section]} is next.`, startModule);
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
      const left = qs().filter((q) => !answers()[q.id]).length;
      ask(left ? `You have ${left} unanswered question${left > 1 ? 's' : ''}. Submit this module anyway? You can't come back to it.` : 'Submit this module? You can\'t come back to it.', submitModule, { ok: 'Submit' });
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
      ask('Exit the test? Your progress is saved and you can resume later, but the timer keeps running.', () => { stopTimer(); showList(); }, { ok: 'Exit test' });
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
    const d = await fetch('tests/index.json').then((r) => r.json());
    if (SB?.url && SB?.key) {
      try {
        const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
        const remote = await fetch(`${SB.url}/rest/v1/mock_tests?select=id,title,summary&published=eq.true&order=updated_at.desc`, { headers: { apikey: SB.key }, signal: ctl.signal }).then((r) => (r.ok ? r.json() : []));
        clearTimeout(tm);
        d.tests = [...remote.map((r) => ({ id: r.id, title: r.title, summary: r.summary, file: 'remote:' + r.id })), ...d.tests];
      } catch { /* 连不上数据库时只显示自带的模考 */ }
    }
    if (location.hash === '#preview' && localStorage.getItem(PREVIEW_KEY)) {
      try {
        const p = JSON.parse(localStorage.getItem(PREVIEW_KEY));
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
