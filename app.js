// 做题页（模仿 Bluebook 考试界面）的全部逻辑。
// 流程：加载 questions.json → 按筛选条件得到题目列表 → 显示一道题 → 检查答案后判分并显示解析。
{
  // 题库没审完之前先显示草稿题，正式上线时改成 false
  const SHOW_DRAFTS = true;


  const DOMAINS = {
    reading_writing: {
      information_and_ideas: '信息与观点',
      craft_and_structure: '写作手法与结构',
      expression_of_ideas: '观点表达',
      standard_english_conventions: '标准英语规范',
    },
    math: {
      algebra: '代数',
      advanced_math: '高级数学',
      problem_solving_data_analysis: '问题解决与数据分析',
      geometry_trigonometry: '几何与三角',
    },
  };
  const SECTION_NAMES = { reading_writing: '阅读和写作', math: '数学' };
  const DIFF_NAMES = { easy: '简单', medium: '中等', hard: '困难' };

  const $ = (id) => document.getElementById(id);
  const t = (s, v) => I18N.t(s, v);
  const card = $('card');
  const fSection = $('f-section'), fDomain = $('f-domain'), fDiff = $('f-diff'), fWrong = $('f-wrong'), fFlag = $('f-flag');
  // 科目（3 项）和难度（4 项）选项少，用分段按钮；大类跟着科目变，仍用下拉
  if (window.UI) { UI.segment(fSection); UI.segment(fDiff); }

  let allQuestions = [];
  let list = [];
  let index = 0;
  let picked = null;
  const struck = {};            // 每道题被排除的选项 { 题目id: Set(['A']) }
  let strikeMode = false;       // ABC 排除模式

  // ---------- 本地存储 ----------
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 忽略 */ } };
  let progress = read('sat-progress-v1', {});   // { id: { tries, lastCorrect } }
  let flags = read('sat-flags-v1', {});         // { id: true } 标记复查
  // 试点数据：这次打开做题页算「一组练习」；答题前双击查词的次数按题目记
  const SET_ID = 's-' + Date.now().toString(36);
  const lookups = {};           // { 题目id: 答题前查词次数 }
  let submittedId = null;       // 当前这道题已经提交过（之后的查词不算答题前）

  // 待复习的题（最近一次非空白作答是错的）：口径在 stats.js，每次作答后重算
  let review = window.Stats ? Stats.reviewSet() : new Set(Object.keys(progress).filter((id) => progress[id] && progress[id].lastCorrect === false));
  const isReview = (id) => review.has(id);
  function updateStats() {
    if (window.Stats) review = Stats.reviewSet();
    const s = window.Stats ? Stats.summary() : null;
    if (!s || !s.answered) { $('stats').textContent = t('还没有做题记录'); return; }
    $('stats').textContent = t('已做 {a} 题 · 答对 {b} 题 · 错题 {c} 道', { a: s.answered, b: s.answered - s.toReview, c: s.toReview });
  }

  // ---------- 工具 ----------
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  // 文章里写 __文字__ 会显示成下划线；figure 是题目配图（图片路径）
  // 同词同义题（“most nearly mean”）：文中考的词下划线并加粗，和 Bluebook 一致
  const wic = (q) => (/most nearly mean/i.test(q.question || '') ? ' wic' : '');
  const rich = (s) => esc(s).replace(/(?<!_)__([^_\n][^_]*?)__(?!_)/g, '<u>$1</u>');
  const fig = (q) => (q && q.figure ? `<figure class="qfig"><img src="${esc(q.figure)}" alt="${esc(q.figure_alt || 'Figure')}" loading="lazy"></figure>` : '');
  // 高亮和笔记：按题目 id 存在这台电脑的浏览器里
  const NOTES_KEY = 'sat-notes-v1';
  const NOTES = {
    get: (k) => { try { return (JSON.parse(localStorage.getItem(NOTES_KEY)) || {})[k]; } catch { return null; } },
    set: (k, v) => {
      let all = {}; try { all = JSON.parse(localStorage.getItem(NOTES_KEY)) || {}; } catch { /* 忽略 */ }
      if (v.length) all[k] = v; else delete all[k];
      try { localStorage.setItem(NOTES_KEY, JSON.stringify(all)); } catch { /* 忽略 */ }
    },
  };
  function renderMath(el) {
    if (window.renderMathInElement) {
      renderMathInElement(el, {
        delimiters: [{ left: '\\(', right: '\\)', display: false }, { left: '\\[', right: '\\]', display: true }],
        throwOnError: false,
      });
    }
  }
  const norm = (s) => String(s).replace(/\s+/g, '').toLowerCase();

  // ---------- 计时器（正计时，可以隐藏） ----------
  const started = Date.now();
  let timerHidden = false;
  setInterval(() => {
    const s = Math.floor((Date.now() - started) / 1000);
    $('timer').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, 1000);
  $('timer-btn').addEventListener('click', () => {
    timerHidden = !timerHidden;
    $('timer').style.visibility = timerHidden ? 'hidden' : '';
    $('timer-btn').textContent = t(timerHidden ? '显示' : '隐藏');
  });

  // ---------- 弹出面板 ----------
  function togglePanel(id, show) {
    const el = $(id);
    const open = show ?? el.hidden;
    document.querySelectorAll('.pop-panel, .menu').forEach((p) => { if (p !== el) p.hidden = true; });
    el.hidden = !open;
    $('more-btn').setAttribute('aria-expanded', String(!$('more-menu').hidden));
    $('qnav-btn').setAttribute('aria-expanded', String(!$('qgrid-panel').hidden));
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) e.target.closest('.pop-panel').hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { document.querySelectorAll('.pop-panel, .menu').forEach((p) => (p.hidden = true)); closePop(); }
  });
  $('more-btn').addEventListener('click', () => togglePanel('more-menu'));
  $('more-menu').addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]'); if (!b) return;
    if (b.dataset.go === 'filters') togglePanel('filters', true);
    if (b.dataset.go === 'lang') {
      I18N.setLang(I18N.lang() === 'en' ? 'zh' : 'en');
    }
  });
  $('qnav-btn').addEventListener('click', () => { renderGrid(); togglePanel('qgrid-panel'); });
  $('ref-btn').addEventListener('click', () => { renderRef(); togglePanel('ref'); });
  $('dir-btn').addEventListener('click', () => {
    const d = $('directions'); d.hidden = !d.hidden;
    $('dir-btn').setAttribute('aria-expanded', String(!d.hidden));
  });

  // ---------- 筛选 ----------
  function fillDomainOptions() {
    const sec = fSection.value;
    const groups = sec ? { [sec]: DOMAINS[sec] } : DOMAINS;
    let html = `<option value="">${esc(t('全部'))}</option>`;
    for (const g of Object.values(groups)) {
      for (const [code, name] of Object.entries(g)) html += `<option value="${code}">${esc(t(name))}</option>`;
    }
    fDomain.innerHTML = html;
  }
  // 模考里做错、题库里没有的题（比如 Practice Test 1 的题）：只在「只看错题」时加进来，可以在这里重做；
  // 平时练习不显示，免得还没做模考的同学提前看到模考题
  function mockWrongQuestions() {
    const have = new Set(allQuestions.map((q) => q.id));
    const out = new Map();
    for (const a of read('sat-mock-attempts-v1', [])) {
      for (const d of a.detail || []) {
        const q = d.q;
        if (!q?.id || have.has(q.id) || /^(demo-|q-)/.test(q.id) || !q.section) continue;
        if (isReview(q.id)) out.set(q.id, { ...q, fromMock: true });
      }
    }
    return [...out.values()];
  }
  function applyFilters() {
    const pool = fWrong.checked ? allQuestions.concat(mockWrongQuestions()) : allQuestions;
    list = pool.filter((q) =>
      (SHOW_DRAFTS || q.status === 'reviewed' || q.fromMock) &&
      (!fSection.value || q.section === fSection.value) &&
      (!fDomain.value || q.domain === fDomain.value) &&
      (!fDiff.value || q.difficulty === fDiff.value) &&
      (!fWrong.checked || isReview(q.id)) &&
      (!fFlag.checked || flags[q.id]) &&
      (!skillFilter || q.skill === skillFilter)
    );
    index = 0;
    if (jumpTo && allQuestions.length) {
      const i = list.findIndex((q) => q.id === jumpTo);
      // 已经重做对的题不在「只看错题」里：放宽到全部题再找
      if (i < 0 && fWrong.checked) { fWrong.checked = false; applyFilters(); return; }
      jumpTo = '';
      if (i >= 0) index = i;
    }
    showQuestion();
  }

  // ---------- 每道题的用时（离开页面时暂停） ----------
  const clock = { id: null, ms: 0, since: null };
  function startClock(id) {
    if (clock.id === id) return; // 同一道题重新画（比如排除选项）不重新计时
    clock.id = id; clock.ms = 0; clock.since = document.hidden ? null : Date.now();
  }
  function takeClock() {
    const ms = clock.ms + (clock.since ? Date.now() - clock.since : 0);
    clock.ms = 0; clock.since = document.hidden ? null : Date.now();
    return Math.min(900, Math.round(ms / 1000));
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (clock.since) clock.ms += Date.now() - clock.since; clock.since = null; }
    else if (clock.id) clock.since = Date.now();
  });

  // ---------- 显示题目 ----------
  function showQuestion() {
    picked = null;
    if (list[index]?.id !== submittedId) submittedId = null;
    if (list[index]) startClock(list[index].id);
    closePop();
    $('prev').disabled = index <= 0;
    $('next').disabled = index >= list.length - 1;
    $('pos').textContent = list.length ? t('第 {i} 题，共 {n} 题', { i: index + 1, n: list.length }) : '';

    if (!list.length) {
      setLayout(null);
      Annotate.attach({ roots: {}, key: '', store: { get: () => [], set() {} } });
      $('passage').innerHTML = '';
      card.innerHTML = `<p class="empty">${esc(t(fWrong.checked ? '没有错题，继续保持。' : skillFilter ? '这个技能还没有题目，题库会慢慢补上。' : '这个条件下还没有题目，换个筛选试试。'))}</p>
        <button type="button" class="blue" data-open-filters>${esc(t('选题和筛选'))}</button>`;
      return;
    }

    const q = list[index];
    setLayout(q);
    const isMath = q.section === 'math';
    const domainName = DOMAINS[q.section]?.[q.domain] || q.domain;

    // 阅读和写作：文章放左边；数学：题干和问题都在一栏
    $('passage').innerHTML = !isMath && (q.passage || q.figure) ? fig(q) + (q.passage ? `<p class="passage${wic(q)}">${rich(q.passage)}</p>` : '') : '';

    const s = struck[q.id] || (struck[q.id] = new Set());
    let html = `<div class="qbar">
        <span class="qnum">${index + 1}</span>
        <button type="button" class="flag${flags[q.id] ? ' on' : ''}" id="flag" aria-pressed="${!!flags[q.id]}">
          <span class="bm" aria-hidden="true"></span>${esc(t('标记复查'))}</button>
        <span class="qmeta">${esc(t(domainName))} · ${esc(t(DIFF_NAMES[q.difficulty] || q.difficulty))}${q.status !== 'reviewed' && !q.fromMock ? ` · <span class="draft">${esc(t('草稿'))}</span>` : ''}</span>
        ${q.type === 'multiple_choice' ? `<button type="button" class="abc${strikeMode ? ' on' : ''}" id="abc" aria-pressed="${strikeMode}" title="${esc(t('排除选项'))}">ABC</button>` : ''}
      </div>`;
    if (isMath) html += fig(q);
    if (isMath && q.passage) html += `<p class="stem">${rich(q.passage)}</p>`;
    html += `<p class="question">${rich(q.question)}</p>`;

    if (q.type === 'multiple_choice') {
      html += '<ul class="choices">' + q.choices.map((c) => `
        <li class="crow${s.has(c.label) ? ' struck' : ''}">
          <button type="button" class="choice" data-label="${esc(c.label)}">
            <span class="bubble">${esc(c.label)}</span><span class="ctext">${esc(c.text) || `<em>${esc(t('（不加标点）'))}</em>`}</span>
          </button>
          ${strikeMode ? `<button type="button" class="strike" data-strike="${esc(c.label)}" aria-label="${esc(t('排除选项'))} ${esc(c.label)}">${s.has(c.label) ? esc(t('撤销')) : `<span>${esc(c.label)}</span>`}</button>` : ''}
        </li>`).join('') + '</ul>';
    } else {
      html += `<div class="spr"><input type="text" id="spr-input" inputmode="decimal" placeholder="${esc(t('输入你的答案'))}" autocomplete="off"></div>`;
    }
    html += `<div class="actions"><button type="button" class="blue" id="submit" disabled>${esc(t('检查答案'))}</button></div><div id="result"></div>`;
    card.innerHTML = html;
    renderMath(card);
    renderMath($('passage'));
    $('pane-right').scrollTop = 0; $('pane-left').scrollTop = 0;
    Annotate.attach({
      roots: { passage: $('passage').querySelector('.passage'), stem: card.querySelector('.stem'), question: card.querySelector('.question') },
      key: q.id, store: NOTES,
    });

    card.querySelectorAll('.choice').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.closest('.crow').classList.contains('struck')) return;
        card.querySelectorAll('.choice').forEach((b) => b.classList.remove('picked'));
        btn.classList.add('picked');
        picked = btn.dataset.label;
        $('submit').disabled = false;
      });
    });
    card.querySelectorAll('[data-strike]').forEach((b) => b.addEventListener('click', () => {
      const l = b.dataset.strike;
      s.has(l) ? s.delete(l) : s.add(l);
      if (picked === l) picked = null;
      showQuestionKeepState();
    }));
    $('abc')?.addEventListener('click', () => { strikeMode = !strikeMode; showQuestionKeepState(); });
    $('flag').addEventListener('click', () => {
      if (flags[q.id]) delete flags[q.id]; else flags[q.id] = true;
      write('sat-flags-v1', flags);
      const f = $('flag'); f.classList.toggle('on', !!flags[q.id]); f.setAttribute('aria-pressed', String(!!flags[q.id]));
    });
    const input = $('spr-input');
    if (input) {
      input.addEventListener('input', () => { picked = input.value; $('submit').disabled = !input.value.trim(); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && input.value.trim()) submit(); });
    }
    $('submit').addEventListener('click', submit);
  }
  // 排除选项后重画，但保留已经选中的答案
  function showQuestionKeepState() {
    const keep = picked;
    showQuestion();
    if (keep && !struck[list[index].id].has(keep)) {
      const b = card.querySelector(`.choice[data-label="${keep}"]`);
      if (b) { b.classList.add('picked'); picked = keep; $('submit').disabled = false; }
    }
  }

  // 根据科目切换布局：阅读写作左右分栏；数学单栏，显示计算器和公式表按钮
  function setLayout(q) {
    const isMath = q?.section === 'math';
    const sec = q ? q.section : fSection.value;
    $('x-title').textContent = t(sec === 'math' ? '第 2 部分：数学' : sec === 'reading_writing' ? '第 1 部分：阅读和写作' : '练习');
    document.body.classList.toggle('math', isMath);
    document.body.classList.toggle('single', !q || isMath || !(q.passage || q.figure));
    $('calc-btn').hidden = !isMath;
    $('ref-btn').hidden = !isMath;
    if (!isMath) closeCalc();
  }

  // ---------- 检查答案 ----------
  function submit() {
    const q = list[index];
    const correct = q.type === 'multiple_choice'
      ? picked === q.answer
      : (q.acceptable_answers || [q.answer]).some((a) => norm(a) === norm(picked));

    const wasWrong = isReview(q.id);
    const sec = takeClock();
    const vl = lookups[q.id] || 0;
    delete lookups[q.id];
    submittedId = q.id;
    if (window.Goals) { Goals.log('questions'); if (wasWrong) Goals.log('reviews'); if (sec) Goals.log('minutes', sec / 60); }

    const rec = progress[q.id] || { tries: 0 };
    rec.tries += 1;
    rec.lastCorrect = correct;
    progress[q.id] = rec;
    write('sat-progress-v1', progress);
    // 试点账号登录时，同一条作答也放进上传队列（uid 是这条记录的唯一编号，防止重复上传）
    const now = Date.now();
    const uid = window.Pilot?.recordAttempt({
      // 重做一道还没做对的错题记成 review（错题复习记录）
      question_id: q.id, source: wasWrong ? 'review' : 'practice', section: q.section, domain: q.domain, skill: q.skill, difficulty: q.difficulty,
      selected_answer: picked == null ? null : String(picked).slice(0, 40), is_correct: correct, time_spent_seconds: sec,
      vocabulary_lookup_count: vl, attempt_kind: rec.tries > 1 ? 'retry' : 'original', set_id: SET_ID, created_at: new Date(now).toISOString(),
    }) || undefined;
    // 每次作答都记下来，学习看板用它算各题型正确率的变化
    try {
      const log = JSON.parse(localStorage.getItem('sat-answers-v1') || '[]');
      log.push({ uid, id: q.id, domain: q.domain, skill: q.skill, diff: q.difficulty, ans: picked, ok: correct, t: now, sec, vl });
      localStorage.setItem('sat-answers-v1', JSON.stringify(log)); // 不再只留最近 3000 条：旧记录悄悄删掉会让统计少算
    } catch { window.Pilot?.noteStorageFull?.(); console.warn('[practice] could not save this answer locally (storage full)'); }
    updateStats();

    $('submit').disabled = true;
    card.querySelectorAll('.choice').forEach((b) => {
      b.disabled = true;
      if (b.dataset.label === q.answer) b.classList.add('right');
      else if (b.dataset.label === picked) b.classList.add('wrong');
    });
    const input = $('spr-input');
    if (input) input.disabled = true;

    let html = `<div class="result ${correct ? 'ok' : 'bad'}">
      <h3>${correct ? esc(t('答对了')) : t('答错了，正确答案是 {x}', { x: esc(q.answer) })}</h3>`;
    // 解析按学习偏好的语言显示，每道题可以单独切换中英（prefs.js）。题目本身始终是英文
    html += window.Prefs ? Prefs.explain(q, { source: 'practice' }) : `<p>${esc(q.explanation)}</p>`;
    if (!correct) html += `<button type="button" class="pill similar" data-similar="${esc(q.id)}">${esc(t('再来一道同类题'))}</button>`;
    $('result').innerHTML = html + '</div>';
    renderMath($('result'));
    window.Prefs?.markShown($('result'));
  }

  // 做错以后再来一道同技能的题（没有同技能的就找同题型的），优先选还没做对过的
  function similarTo(q) {
    const pool = allQuestions.filter((x) => x.id !== q.id && (SHOW_DRAFTS || x.status === 'reviewed'));
    const fresh = (x) => !(progress[x.id] && progress[x.id].lastCorrect);
    return pool.find((x) => q.skill && x.skill === q.skill && fresh(x)) || pool.find((x) => q.skill && x.skill === q.skill)
      || pool.find((x) => x.domain === q.domain && fresh(x)) || pool.find((x) => x.domain === q.domain) || null;
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-similar]'); if (!b) return;
    const q = list.find((x) => x.id === b.dataset.similar) || list[index];
    const next = similarTo(q);
    if (!next) { b.replaceWith(Object.assign(document.createElement('p'), { className: 'muted', textContent: t('题库里暂时没有同类题。') })); return; }
    const at = list.indexOf(next);
    if (at >= 0) list.splice(at, 1);
    const cur = list.indexOf(q);
    list.splice(cur + 1, 0, next);
    index = cur + 1;
    showQuestion();
  });

  // ---------- 题目导航 ----------
  function renderGrid() {
    $('qgrid').innerHTML = list.map((q, i) => {
      const cls = [i === index ? 'cur' : '', progress[q.id] ? '' : 'todo', flags[q.id] ? 'flag' : ''].join(' ');
      return `<button type="button" class="qcell ${cls}" data-i="${i}" aria-label="${esc(t('第 {i} 题', { i: i + 1 }))}">${i + 1}</button>`;
    }).join('') || `<p class="empty">${esc(t('这个条件下还没有题目，换个筛选试试。'))}</p>`;
  }
  $('qgrid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    index = Number(b.dataset.i); showQuestion(); $('qgrid-panel').hidden = true;
  });

  // 公式表、Desmos 计算器、拖动分隔条在 exam-tools.js 里（做题页和模考页共用）
  const renderRef = () => ExamTools.renderRef();
  const closeCalc = () => ExamTools.closeCalc();
  ExamTools.init();

  // ---------- 双击生词查询 ----------
  let pop = null;
  function closePop() { if (pop) { pop.remove(); pop = null; } }
  document.querySelector('.xmain').addEventListener('dblclick', async (e) => {
    if (!e.target.closest('.passage, .question, .stem')) return;
    const word = String(window.getSelection() || '').trim();
    if (!/^[A-Za-z-]{2,}$/.test(word)) return;
    const cur = list[index];
    if (cur && submittedId !== cur.id) lookups[cur.id] = (lookups[cur.id] || 0) + 1;
    closePop();
    pop = document.createElement('div');
    pop.className = 'pop';
    pop.setAttribute('role', 'dialog');
    pop.innerHTML = `<p class="muted">${esc(t('正在查询…'))}</p>`;
    document.body.appendChild(pop);
    const thisPop = pop;
    const w = await WordKit.lookup(word);
    if (pop !== thisPop) return;
    if (!w) {
      const near = await WordKit.similar(word, 3);
      if (pop !== thisPop) return;
      pop.innerHTML = `<button type="button" class="x" aria-label="${esc(t('关闭'))}">×</button><p>${t('没有找到 “{w}”。', { w: esc(word) })}${
        near.length ? '<br>' + t('相近的词：') + near.map((n) => `<b>${esc(n.word)}</b> ${esc(n.zh)}`).join('；') : ''}</p>`;
    } else {
      const saved = WordKit.has(w.word);
      pop.innerHTML = `<button type="button" class="x" aria-label="${esc(t('关闭'))}">×</button>
        <span class="wword">${esc(w.word)}</span> <span class="pos">${esc(w.pos)}</span>
        ${window.Prefs ? Prefs.wordHtml(w, { source: 'practice', question_id: cur?.id }) : `${w.zh ? `<p class="zh">${esc(w.zh)}</p>` : ''}<p class="en">${esc(w.en)}</p>`}
        <button type="button" class="primary" ${saved ? 'disabled' : ''}>${esc(t(saved ? '已在单词本' : '加入单词本'))}</button>`;
      const addBtn = pop.querySelector('.primary');
      addBtn.addEventListener('click', () => { WordKit.add(w); addBtn.disabled = true; addBtn.textContent = t('已在单词本'); });
    }
    pop.querySelector('.x')?.addEventListener('click', closePop);
  });

  // ---------- 事件 ----------
  card.addEventListener('click', (e) => { if (e.target.closest('[data-open-filters]')) togglePanel('filters', true); });
  fSection.addEventListener('change', () => { fillDomainOptions(); applyFilters(); });
  [fDomain, fDiff, fWrong, fFlag].forEach((el) => el.addEventListener('change', applyFilters));
  $('f-skill-clear').addEventListener('click', () => { setSkill(''); applyFilters(); });
  $('prev').addEventListener('click', () => { if (index > 0) { index--; showQuestion(); } });
  $('next').addEventListener('click', () => { if (index < list.length - 1) { index++; showQuestion(); } });

  // 从别的页面进来时，网址后面带 #math、#reading-writing、#wrong 或考点名，比如 #algebra
  // 只练一个具体技能：#skill-words-in-context（从学习看板跳过来）
  let skillFilter = '';
  let jumpTo = ''; // #q-题目id：从错题本「重做这道题」跳过来，直接打开这道题
  function setSkill(code) {
    const sk = (window.SAT_SKILLS || []).find((x) => x.code === code);
    skillFilter = sk ? code : '';
    $('f-skill-note').hidden = !skillFilter;
    $('f-skill-name').textContent = sk ? t(sk.name) : '';
  }
  function applyHash() {
    const h = location.hash.slice(1);
    if (h.startsWith('q-')) {
      jumpTo = decodeURIComponent(h.slice(2));
      setSkill('');
      fSection.value = ''; fWrong.checked = true; fFlag.checked = false; fDiff.value = '';
      fillDomainOptions(); fDomain.value = '';
      return;
    }
    if (h.startsWith('skill-')) {
      const sk = (window.SAT_SKILLS || []).find((x) => x.code === h.slice(6).replace(/-/g, '_'));
      setSkill(sk ? sk.code : '');
      const sec = sk && Object.keys(DOMAINS).find((g) => DOMAINS[g][sk.domain]);
      fSection.value = sec || ''; fWrong.checked = false; fFlag.checked = false;
      fillDomainOptions(); fDomain.value = sk ? sk.domain : '';
      return;
    }
    setSkill('');
    const code = h.replace(/-/g, '_');
    const domainSection = Object.keys(DOMAINS).find((sec) => DOMAINS[sec][code]);
    fSection.value = h === 'math' ? 'math' : h === 'reading-writing' ? 'reading_writing' : domainSection || '';
    fWrong.checked = h === 'wrong';
    fFlag.checked = false;
    fillDomainOptions();
    fDomain.value = domainSection ? code : '';
  }
  window.addEventListener('hashchange', () => { applyHash(); applyFilters(); });

  applyHash();
  updateStats();
  fetch('questions.json')
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((data) => { allQuestions = data.questions || []; applyFilters(); })
    .catch(() => {
      card.innerHTML = `<p class="empty">${esc(t('题库加载失败。如果是直接双击打开的 index.html，请看 README 里的本地预览方法。'))}</p>`;
    });
}
