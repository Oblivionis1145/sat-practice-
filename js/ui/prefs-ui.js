// 学习语言偏好的界面：设置表单（settings.html 用）、第一次来时问网站语言、顶栏的「设置」入口。
// 数据和云端同步在 prefs.js；解析和单词怎么显示在 explain.js。
window.PrefsUI = (() => {
  const { esc } = Kit;
  const { get, FIELDS, OPTIONS } = Prefs;
  // 不问网站语言的页面：登录页、设置页本身、模考、管理员后台（做题页没有顶栏导航，也不问）
  const NO_ASK = /(^|\/)(login|settings|mock|admin)\.html$/;

  // ---------- 设置页的表单 ----------
  // 用中文写，英文界面时由 i18n 翻译
  const COPY = {
    ui_language: {
      title: '网站语言',
      ask: '菜单、按钮和导航用哪种语言？',
      opts: { en: '英文', zh: '简体中文' },
    },
    explanation_language: {
      title: '解析语言',
      ask: '哪种语言最能帮你看懂解析？',
      opts: { en: '英文', zh: '中文', both: '双语（英文 + 中文）' },
    },
    vocabulary_language: {
      title: '单词学习',
      ask: '查单词时想看什么？',
      opts: {
        en: '英文释义和例句',
        both: '英文释义 + 中文意思',
        zh: '中文意思 + 英文例句',
      },
    },
  };
  function formHtml(p) {
    return FIELDS.map((f, i) => {
      const c = COPY[f];
      return `<fieldset class="pf-q" data-field="${f}">
        <legend><span class="pf-n">${i + 1}</span> ${esc(c.title)}</legend>
        <p class="pf-ask">${esc(c.ask)}</p>
        <div class="pf-opts">${OPTIONS[f].map((v) => `<label class="pf-opt"><input type="radio" name="pf-${f}" value="${v}" ${p[f] === v ? 'checked' : ''}><span>${esc(c.opts[v])}</span></label>`).join('')}</div>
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

  // ---------- 第一次来：只问网站语言 ----------
  // 页面最上面的一行，不挡内容，也不用先回答才能用。解析语言等第一次看到解析时再问（explain.js）
  function askUi() {
    const main = document.querySelector('main');
    if (!main || document.getElementById('pf-ask')) return;
    const box = document.createElement('section');
    box.id = 'pf-ask';
    box.className = 'pf-askbar';
    box.setAttribute('data-no-i18n', '');
    box.setAttribute('aria-label', 'Website language 网站语言');
    box.innerHTML = `<p>Website language <span class="pf-zh" lang="zh-CN">网站语言</span></p>
      <div class="pf-askbtns"><button type="button" data-l="en">English</button><button type="button" data-l="zh" lang="zh-CN">简体中文</button></div>`;
    main.before(box);
    box.addEventListener('click', (e) => {
      const l = e.target.closest('[data-l]')?.dataset.l;
      if (!l) return;
      Prefs.chooseUi(l);
      Prefs.log({ event: 'preferences_set', language: get().explanation_language, trigger: 'save', source: 'onboarding' });
      box.remove();
      applyUi();
    });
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
    if (!get().onboarding_completed && document.querySelector('.top .topnav') && !NO_ASK.test(location.pathname)) askUi();
  })();

  return { formHtml, readForm, applyUi };
})();
