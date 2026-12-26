// 学习语言偏好的界面：设置表单（settings.html 用）、首次引导、顶栏的「设置」入口。
// 数据和云端同步在 prefs.js；解析和单词怎么显示在 explain.js。
window.PrefsUI = (() => {
  const { esc } = Kit;
  const { get, FIELDS, OPTIONS } = Prefs;
  // 不弹引导的页面：登录页、设置页本身、限时模考、管理员后台
  const NO_ONBOARDING = /(^|\/)(login|settings|mock|admin)\.html$/;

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
    if (!forced && I18N.lang() !== get().ui_language) { location.reload(); return true; }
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
      Prefs.set({ ...partial, onboarding_completed: true });
      Prefs.log({ event: 'preferences_set', language: get().explanation_language, trigger: how, source: 'onboarding' });
      box.remove();
      applyUi();
    };
    box.querySelector('#pf-form').addEventListener('submit', (e) => { e.preventDefault(); done(readForm(box), 'save'); });
    box.querySelector('#pf-skip').addEventListener('click', () => done({ ui_language: 'en', explanation_language: 'en', vocabulary_language: 'en' }, 'skip'));
    box.querySelector('input')?.focus();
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
  (async () => {
    if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
    addLink();
    const synced = await Prefs.ready;
    if (synced === 'pulled' && applyUi()) return;
    if (!get().onboarding_completed && !NO_ONBOARDING.test(location.pathname)) showOnboarding();
  })();

  return { formHtml, readForm, applyUi, showOnboarding };
})();
