// 解析和单词释义怎么显示：按学习偏好选语言，每道题可以单独切换中英。做题页、模考、错题本、单词页共用。
// 显示了哪种语言会记一条使用记录（只记试点学生，只是辅助证据，见 pilot.js）。
window.Explain = (() => {
  const { esc } = Kit;

  // ---------- 解析：按偏好显示，每道题可以单独切换（不改全局设置） ----------
  const registry = new Map(); // 解析块 id → 题目
  let seq = 0;
  function explParts(q) {
    const en = { text: q.explanation_en || '', ch: q.choice_explanations_en || null };
    const zh = { text: q.explanation_zh ?? q.explanation ?? '', ch: q.choice_explanations_zh ?? q.choice_explanations ?? null };
    const has = (x) => !!(x.text || (x.ch && Object.keys(x.ch).length));
    return { en, zh, hasEn: has(en), hasZh: has(zh) };
  }
  function explBody(q, lang) {
    const P = explParts(q);
    const avail = { en: P.hasEn, zh: P.hasZh };
    let show = (lang === 'both' ? ['en', 'zh'] : [lang]).filter((l) => avail[l]);
    let note = '';
    if (!show.length || (lang === 'both' && show.length < 2)) {
      if (!show.length) show = ['en', 'zh'].filter((l) => avail[l]);
      if (show.length === 1) note = show[0] === 'zh' ? 'English explanation coming soon — showing 中文. / 这道题暂时只有中文解析。' : '中文解析还在准备 — showing English. / 这道题暂时只有英文解析。';
    }
    const block = (l) => {
      const x = P[l];
      const dl = x.ch && Object.keys(x.ch).length ? `<dl>${Object.entries(x.ch).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '';
      return `<div class="xl-lang" lang="${l === 'zh' ? 'zh-CN' : 'en'}">${show.length > 1 ? `<p class="xl-tag">${l === 'en' ? 'English' : '中文'}</p>` : ''}${x.text ? `<p>${esc(x.text)}</p>` : ''}${dl}</div>`;
    };
    return { html: (note ? `<p class="xl-note">${esc(note)}</p>` : '') + show.map(block).join(''), shown: show.length === 2 ? 'both' : show[0] || null };
  }
  // source：practice / mock / mistakes。返回 HTML 字符串；放进页面后数学公式照常渲染
  // lang：这一次先用哪种语言显示（比如错题本里学生说「没读懂英文」时先给英文），不改学生的偏好
  function explain(q, { source = 'practice', lang: first } = {}) {
    const P = explParts(q);
    if (!P.hasEn && !P.hasZh) return '';
    const id = 'xl' + (++seq);
    registry.set(id, { q, source });
    const lang = ['en', 'zh', 'both'].includes(first) ? first : Prefs.get().explanation_language;
    const body = explBody(q, lang);
    const both = P.hasEn && P.hasZh;
    const btn = (v, label) => `<button type="button" data-xl="${v}" aria-pressed="${lang === v}" ${both ? '' : 'disabled'}>${label}</button>`;
    return `<div class="xl" id="${id}" data-no-i18n data-shown="${body.shown || ''}">
      <div class="xl-head"><span class="xl-label">Explanation <span class="pf-zh">解析</span></span>
        <div class="xl-seg" role="group" aria-label="Explanation language for this question" title="${both ? 'Only changes this question. 只切换这道题。' : 'This question has only one language so far. 这道题暂时只有一种语言。'}">
          ${btn('en', 'EN')}${btn('zh', '中文')}${btn('both', 'EN + 中')}</div></div>
      <div class="xl-body">${body.html}</div></div>`;
  }
  // 记一次「看了解析」：用的是哪种语言。default = 按偏好自动显示；toggle = 学生自己切换
  function seen(el, trigger) {
    if (!el || !el.dataset.shown) return;
    if (trigger === 'default') { if (el.dataset.logged) return; el.dataset.logged = '1'; }
    const r = registry.get(el.id);
    Prefs.log({ event: 'explanation_view', language: el.dataset.shown, trigger, question_id: r?.q?.id, source: r?.source });
  }
  // 解析在页面上直接显示（做题页判分后）时调用；放在收起的 <details> 里的，展开时自动记录
  // 第一次看到解析时，在解析上面问一次用哪种语言。不回答也能照常看
  function ask(root) {
    const el = root && [...root.querySelectorAll('.xl')].find((x) => !x.closest('details:not([open])'));
    const q = el && registry.get(el.id)?.q;
    if (!q || !Prefs.needsExplain() || document.querySelector('.xl-ask')) return;
    const P = explParts(q);
    if (!P.hasEn || !P.hasZh) return; // 只有一种语言的题没得选，下一道再问
    const box = document.createElement('div');
    box.className = 'xl-ask';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Explanation language 解析语言');
    box.innerHTML = `<p><b>Which language helps you most here?</b> <span class="pf-zh" lang="zh-CN">看解析用哪种语言最清楚？</span></p>
      <div class="pf-askbtns"><button type="button" data-ask="en">English</button><button type="button" data-ask="zh" lang="zh-CN">中文</button><button type="button" data-ask="both">Both <span lang="zh-CN">双语</span></button></div>
      <p class="xl-asknote">Word lookups will follow. Change either in Settings. <span lang="zh-CN">查单词也会跟着用，都可以在设置里改。</span></p>`;
    el.querySelector('.xl-body').before(box);
    box.addEventListener('click', (e) => {
      const l = e.target.closest('[data-ask]')?.dataset.ask;
      if (!l) return;
      Prefs.chooseExplain(l);
      Prefs.log({ event: 'preferences_set', language: l, trigger: 'save', source: 'onboarding' });
      box.remove();
      const b = el.querySelector(`.xl-seg button[data-xl="${l}"]`);
      b.click(); b.focus({ preventScroll: true });
    });
  }
  function markShown(root) { ask(root); root?.querySelectorAll?.('.xl').forEach((el) => { if (!el.closest('details:not([open])')) { seen(el, 'default'); Ink.reveal(el.querySelector('.xl-body')); } }); }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.xl-seg button[data-xl]');
    if (!b || b.disabled) return;
    const el = b.closest('.xl');
    const r = registry.get(el.id);
    if (!r) return;
    const body = explBody(r.q, b.dataset.xl);
    el.querySelector('.xl-body').innerHTML = body.html;
    el.dataset.shown = body.shown || '';
    el.querySelectorAll('.xl-seg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    QuestionView.renderMath(el);
    Ink.reveal(el.querySelector('.xl-body'));
    seen(el, 'toggle');
  });
  document.addEventListener('toggle', (e) => {
    if (e.target.tagName === 'DETAILS' && e.target.open && e.target.querySelector('.xl')) ask(e.target);
    if (e.target.tagName === 'DETAILS' && e.target.open) e.target.querySelectorAll('.xl').forEach((el) => { if (!el.closest('details:not([open])')) { seen(el, 'default'); Ink.reveal(el.querySelector('.xl-body')); } });
  }, true);

  // ---------- 单词：按偏好显示中文意思和英文释义（例句始终是英文） ----------
  function wordHtml(w, { source = 'vocab', question_id } = {}) {
    const v = Prefs.get().vocabulary_language;
    let zh = !!w.zh && v !== 'en', en = !!w.en && v !== 'zh';
    if (!zh && !en) { zh = !!w.zh; en = !!w.en; } // 想看的那种没有，就显示有的
    Prefs.log({ event: 'vocab_view', language: zh && en ? 'both' : zh ? 'zh' : 'en', trigger: 'default', source, question_id, word: w.word });
    return `${zh ? `<p class="zh">${esc(w.zh)}</p>` : ''}${en ? `<p class="en">${esc(w.en)}</p>` : ''}${w.example ? `<p class="ex">${esc(w.example)}</p>` : ''}`;
  }

  return { explain, markShown, wordHtml };
})();
