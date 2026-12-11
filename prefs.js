// 学习语言偏好：网站界面语言、解析语言、单词学习语言，三项分开设置。
// 放在每个学生页面的 <head> 里，在 pilot.js 后面加载（login.html 也要加载，登录时同步偏好）。
//
// 规则（写进设计规范，不随设置改变）：
// - SAT 题目、选项、限时模考永远是英文。这里的设置只影响界面、解析和单词释义。
// - 偏好只用来个性化，不用来判断英语水平或能力。「是否点开中文解析」等使用记录只作为辅助证据。
//
// 存储：
// - 访客：存在浏览器 localStorage 的 sat-prefs-v1。
// - 试点学生（登录后）：同时存在 Supabase 的 user_preferences 表（RLS：只能读写自己那一行）。
//   换设备登录时以云端为准，不会被新设备上的本地设置覆盖；
//   第一次登录、云端还没有记录时，把这台设备上访客已经选好的偏好带上去。
// - 第一次进入网站（或登录后云端没有记录）时弹出一屏的设置引导；点「跳过」就全部用英文。
// 水墨晕染：解析出现时，文字先轻微模糊再变清楚，逐字（英文逐词）错开出场。
// 只拆纯文本，公式（KaTeX）和按钮不动；动画结束后还原成原来的文字节点，不影响选中和复制。
window.Ink = (() => {
  const SEG = /[　-〿㐀-鿿＀-￯]|[^\s　-〿㐀-鿿＀-￯]+\s*|\s+/g;
  const SKIP = '.katex, .MathJax, button, svg, code, input, select, textarea';
  function reveal(root) {
    if (!root || root.dataset.inking) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const nodes = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeValue.trim() && !n.parentElement.closest(SKIP) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    while (w.nextNode()) nodes.push(w.currentNode);
    if (!nodes.length) return;
    const parts = nodes.map((n) => n.nodeValue.match(SEG) || []);
    const total = parts.reduce((a, p) => a + p.length, 0);
    // 每个字错开约 24ms；字多时压缩间隔，整段最多约 1.1 秒出齐
    const step = Math.max(4, Math.min(24, 1100 / total));
    root.style.setProperty('--ink-step', step.toFixed(1) + 'ms');
    root.dataset.inking = '1';
    let i = 0;
    const wraps = nodes.map((n, k) => {
      const box = document.createElement('span');
      for (const seg of parts[k]) {
        if (!seg.trim()) { box.appendChild(document.createTextNode(seg)); continue; }
        const c = document.createElement('span');
        c.className = 'ink-c'; c.style.setProperty('--i', i++); c.textContent = seg;
        box.appendChild(c);
      }
      n.replaceWith(box);
      return [box, n];
    });
    setTimeout(() => {
      wraps.forEach(([box, n]) => box.isConnected && box.replaceWith(n));
      delete root.dataset.inking; root.style.removeProperty('--ink-step');
    }, step * i + 600);
  }
  return { reveal };
})();

window.Prefs = (() => {
  const KEY = 'sat-prefs-v1';
  const OPTIONS = {
    ui_language: ['en', 'zh'],
    explanation_language: ['en', 'zh', 'both'],
    vocabulary_language: ['en', 'both', 'zh'],
  };
  const FIELDS = Object.keys(OPTIONS);
  const DEFAULTS = { ui_language: 'en', explanation_language: 'en', vocabulary_language: 'en', onboarding_completed: false, updated_at: null };
  // 不弹引导的页面：登录页、设置页本身、限时模考、管理员后台
  const NO_ONBOARDING = /(^|\/)(login|settings|mock|admin)\.html$/;

  const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // 只保留合法的值，其余用默认值
  function clean(p) {
    const out = { ...DEFAULTS };
    if (!p || typeof p !== 'object') return out;
    for (const f of FIELDS) if (OPTIONS[f].includes(p[f])) out[f] = p[f];
    out.onboarding_completed = !!p.onboarding_completed;
    out.updated_at = p.updated_at || null;
    return out;
  }
  const raw = () => readJSON(KEY, null);
  const get = () => clean(raw());
  const time = (p) => Date.parse(p?.updated_at || 0) || 0;

  // 改偏好：存本地（标记「待上传」），登录的人再上传到云端
  function set(partial) {
    const next = { ...get(), ...partial, updated_at: new Date().toISOString(), _dirty: true };
    const c = clean(next);
    writeJSON(KEY, { ...c, _dirty: true });
    try { localStorage.setItem('sat-lang', c.ui_language); } catch { /* 忽略 */ }
    const p = push();
    return { prefs: c, saved: p };
  }

  // ---------- 云端同步（只对登录的人） ----------
  const pilot = () => window.Pilot;
  const signedIn = () => !!(pilot()?.enabled && pilot().client && pilot().state.user);
  async function push() {
    if (!signedIn()) return false;
    const r = raw();
    if (!r || !r._dirty) return true;
    const c = clean(r);
    const row = { user_id: pilot().state.user.id, ...c, updated_at: c.updated_at || new Date().toISOString() };
    const { error } = await pilot().client.from('user_preferences').upsert(row, { onConflict: 'user_id' });
    if (error) { console.warn('[prefs] upload failed, will retry later:', error.message); return false; }
    // 上传期间又改过的话，保留「待上传」
    const now = raw();
    if (now && now.updated_at === c.updated_at) writeJSON(KEY, c);
    return true;
  }

  // 登录后调用：云端有记录就用云端的（本地有更新的未上传修改时除外）；云端没有就把本地或访客的偏好带上去
  async function sync() {
    if (!signedIn()) return 'guest';
    const { data: row, error } = await pilot().client.from('user_preferences')
      .select('ui_language,explanation_language,vocabulary_language,onboarding_completed,updated_at')
      .eq('user_id', pilot().state.user.id).maybeSingle();
    if (error) return 'offline';
    const local = raw();
    if (row) {
      if (local?._dirty && time(local) > time(row)) { await push(); return 'pushed'; }
      writeJSON(KEY, clean(row));
      try { localStorage.setItem('sat-lang', clean(row).ui_language); } catch { /* 忽略 */ }
      return 'pulled';
    }
    // 云端还没有：先看这个账号在本机的偏好，再看访客在本机选好的偏好（登录时被收起来了）
    let src = local?.onboarding_completed ? local : null;
    if (!src) {
      const guest = readJSON('sat-stash-v1:' + (pilot().GUEST || 'guest'), {})[KEY];
      try { const g = guest ? JSON.parse(guest) : null; if (g?.onboarding_completed) src = g; } catch { /* 忽略 */ }
    }
    if (!src) return 'none';
    writeJSON(KEY, { ...clean(src), _dirty: true });
    await push();
    return 'migrated';
  }

  // ---------- 使用记录（辅助证据，只记试点学生） ----------
  function log(e) {
    try { return window.Pilot?.recordLanguageEvent?.(e) || null; } catch { return null; }
  }

  // ---------- 表单（引导和设置页共用） ----------
  // 引导页是双语的（还不知道用户要什么语言）；设置页用中文写，英文界面时由 i18n 翻译
  const COPY = {
    ui_language: {
      title: ['Website language', '网站语言'],
      ask: ['Menus, buttons and navigation', '菜单、按钮和导航用哪种语言？'],
      opts: { en: ['English', '英文'], zh: ['简体中文', '简体中文'] },
    },
    explanation_language: {
      title: ['Explanations', '解析语言'],
      ask: ['Which language helps you understand explanations best?', '哪种语言最能帮你看懂解析？'],
      opts: { en: ['English', '英文'], zh: ['中文', '中文'], both: ['Both (English + 中文)', '双语（英文 + 中文）'] },
    },
    vocabulary_language: {
      title: ['Vocabulary', '单词学习'],
      ask: ['How do you want to learn new SAT words?', '查单词时想看什么？'],
      opts: {
        en: ['English definitions and examples', '英文释义和例句'],
        both: ['English + Chinese meaning', '英文释义 + 中文意思'],
        zh: ['Chinese meaning + English examples', '中文意思 + 英文例句'],
      },
    },
  };
  // mode: 'bi'（引导，双语）| 'zh'（设置页，交给 i18n 翻译）
  function formHtml(p, mode) {
    const txt = (pair) => (mode === 'bi' ? `${esc(pair[0])}${pair[0] !== pair[1] ? ` <span class="pf-zh">${esc(pair[1])}</span>` : ''}` : esc(pair[1]));
    return FIELDS.map((f, i) => {
      const c = COPY[f];
      return `<fieldset class="pf-q" data-field="${f}">
        <legend><span class="pf-n">${i + 1}</span> ${txt(c.title)}</legend>
        <p class="pf-ask">${txt(c.ask)}</p>
        <div class="pf-opts">${OPTIONS[f].map((v) => `<label class="pf-opt"><input type="radio" name="pf-${f}" value="${v}" ${p[f] === v ? 'checked' : ''}><span>${txt(c.opts[v])}</span></label>`).join('')}</div>
      </fieldset>`;
    }).join('');
  }
  function readForm(root) {
    const out = {};
    for (const f of FIELDS) { const el = root.querySelector(`input[name="pf-${f}"]:checked`); if (el) out[f] = el.value; }
    return out;
  }

  // 界面语言变了就重新打开页面（固定英文的做题页、模考页不用）
  function applyUi() {
    const forced = document.documentElement.dataset.lang;
    if (!forced && window.I18N && I18N.lang() !== get().ui_language) { location.reload(); return true; }
    return false;
  }

  // ---------- 首次引导 ----------
  function showOnboarding() {
    if (document.getElementById('pf-onboard')) return;
    const p = get();
    const box = document.createElement('div');
    box.id = 'pf-onboard';
    box.className = 'pf-overlay';
    box.setAttribute('data-no-i18n', '');
    box.innerHTML = `<div class="pf-dialog" role="dialog" aria-modal="true" aria-labelledby="pf-title">
      <p class="pf-kicker">KnowPath SAT · Setup <span class="pf-zh">设置</span></p>
      <h2 id="pf-title">Personalize your learning <span class="pf-zh">选择你的学习方式</span></h2>
      <p class="pf-lead">You can change these anytime in Settings. <span class="pf-zh">以后可以随时在「设置」里修改。</span></p>
      <form id="pf-form">${formHtml(p, 'bi')}
        <p class="pf-rule">SAT questions, answer choices and timed tests always stay in English, like the real exam.
          <span class="pf-zh">SAT 题目、选项和限时模考始终是英文，和真实考试一样。</span></p>
        <div class="pf-actions">
          <button type="submit" class="primary" id="pf-save">Save <span class="pf-zh">保存</span></button>
          <button type="button" class="ghost" id="pf-skip">Skip — use English <span class="pf-zh">跳过（全部英文）</span></button>
        </div>
      </form>
    </div>`;
    document.body.appendChild(box);
    const done = (partial, how) => {
      set({ ...partial, onboarding_completed: true });
      log({ event: 'preferences_set', language: get().explanation_language, trigger: how, source: 'onboarding' });
      box.remove();
      applyUi();
    };
    box.querySelector('#pf-form').addEventListener('submit', (e) => { e.preventDefault(); done(readForm(box), 'save'); });
    box.querySelector('#pf-skip').addEventListener('click', () => done({ ui_language: 'en', explanation_language: 'en', vocabulary_language: 'en' }, 'skip'));
    box.querySelector('input')?.focus();
  }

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
    const lang = ['en', 'zh', 'both'].includes(first) ? first : get().explanation_language;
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
    log({ event: 'explanation_view', language: el.dataset.shown, trigger, question_id: r?.q?.id, source: r?.source });
  }
  // 解析在页面上直接显示（做题页判分后）时调用；放在收起的 <details> 里的，展开时自动记录
  function markShown(root) { root?.querySelectorAll?.('.xl').forEach((el) => { if (!el.closest('details:not([open])')) { seen(el, 'default'); Ink.reveal(el.querySelector('.xl-body')); } }); }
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
    window.ExamTools?.renderMath?.(el);
    Ink.reveal(el.querySelector('.xl-body'));
    seen(el, 'toggle');
  });
  document.addEventListener('toggle', (e) => {
    if (e.target.tagName === 'DETAILS' && e.target.open) e.target.querySelectorAll('.xl').forEach((el) => { if (!el.closest('details:not([open])')) { seen(el, 'default'); Ink.reveal(el.querySelector('.xl-body')); } });
  }, true);

  // ---------- 单词：按偏好显示中文意思和英文释义（例句始终是英文） ----------
  function wordHtml(w, { source = 'vocab', question_id } = {}) {
    const v = get().vocabulary_language;
    let zh = !!w.zh && v !== 'en', en = !!w.en && v !== 'zh';
    if (!zh && !en) { zh = !!w.zh; en = !!w.en; } // 想看的那种没有，就显示有的
    log({ event: 'vocab_view', language: zh && en ? 'both' : zh ? 'zh' : 'en', trigger: 'default', source, question_id, word: w.word });
    return `${zh ? `<p class="zh">${esc(w.zh)}</p>` : ''}${en ? `<p class="en">${esc(w.en)}</p>` : ''}${w.example ? `<p class="ex">${esc(w.example)}</p>` : ''}`;
  }

  // ---------- 顶栏加「设置」入口 ----------
  function addLink() {
    if (document.querySelector('a[href="settings.html"]')) return;
    const nav = document.querySelector('.top .topnav');
    const menu = document.getElementById('more-menu');
    const a = document.createElement('a');
    a.href = 'settings.html';
    a.textContent = '设置';
    if (/(^|\/)settings\.html$/.test(location.pathname)) a.setAttribute('aria-current', 'page');
    if (nav) nav.appendChild(a);
    else if (menu) { a.textContent = 'Language settings'; a.setAttribute('data-no-i18n', ''); menu.insertBefore(a, menu.querySelector('#pilot-badge')); }
  }

  // ---------- 启动 ----------
  const ready = (async () => {
    if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
    addLink();
    if (window.Pilot) {
      await Pilot.ready;
      if (signedIn()) {
        const r = await Promise.race([sync().catch(() => 'offline'), new Promise((res) => setTimeout(() => res('timeout'), 4000))]);
        if (r === 'pulled' && applyUi()) return;
      }
    }
    if (!get().onboarding_completed && !NO_ONBOARDING.test(location.pathname)) showOnboarding();
  })();

  return { get, set, sync, push, applyUi, explain, markShown, wordHtml, formHtml, readForm, showOnboarding, OPTIONS, DEFAULTS, KEY, ready };
})();
