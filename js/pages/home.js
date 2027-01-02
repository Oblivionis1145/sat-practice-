// 首页（index.html）的逻辑。
{
  const { $, esc, t } = Kit;
  const en = I18N.lang() === 'en';

  // 「为什么错」那句跟着界面语言
  if (en) $('why-text').textContent = '“Although … modest in size” signals a contrast, so the second half must mean the opposite of small. Cramped doesn’t fit.';

  // 诊断、模考里的题全部人工审核过才开放（eligibility.js）。没开放时首页不推荐
  if (Eligibility.anyOpen('full')) $('mock-closed').hidden = true;
  if (Eligibility.anyOpen('diagnostic')) { $('cta-second').textContent = t('先做一科诊断'); $('cta-second').href = 'mock.html'; }

  // 做过题的人：首屏换成居中的「欢迎回来」、三个数字和今日目标，故事照常在下面。
  // 数字来自 stats.js（空白作答不算、首次正确率），待复盘看 plan.js，和看板、错题本是同一个口径。
  const HERO = { title: $('hero-title').innerHTML, main: [$('cta-main').textContent, $('cta-main').getAttribute('href')], second: [$('cta-second').textContent, $('cta-second').getAttribute('href')], note: $('hero-note').textContent };
  let bank = {}; // 题库：用来找同技能的新题；没读到也能推荐，只是链接到按技能练习
  function renderHome() {
    const S = Stats.summary();
    const on = S.answered > 0;
    document.body.classList.toggle('returning', on);
    $('hero-sub').hidden = $('hero-tag').hidden = on;
    $('hero-stats').hidden = !on;
    $('today').hidden = true;
    if (!on) {
      $('hero-title').innerHTML = HERO.title;
      [$('cta-main').textContent] = HERO.main; $('cta-main').href = HERO.main[1];
      [$('cta-second').textContent] = HERO.second; $('cta-second').href = HERO.second[1];
      $('hero-note').textContent = HERO.note;
      return;
    }
    const acc = S.firstTry.pct;
    $('hero-title').textContent = t('欢迎回来');
    $('hero-stats').innerHTML = [
      [S.answered, t('已做题数')], [acc == null ? '—' : acc + '%', t('首次正确率')], [Plan.mistakes(bank).list.filter((x) => x.status === 'unreviewed').length, t('待复盘错题')],
    ].map(([n, l]) => `<span><b>${esc(n)}</b>${esc(l)}</span>`).join('');
    if (acc == null) $('hero-stats').title = t('做够 {m} 道人工审核过的题后显示（现在 {n} 道）', { m: S.minN, n: S.firstTry.n });
    else $('hero-stats').removeAttribute('title');
    // 主按钮就是下一步，下面一行写理由；和看板的任务是同一套规则（plan.js）
    const next = Plan.next(bank);
    const set = (id, text, href) => { $(id).textContent = text; $(id).href = href; };
    if (next) { set('cta-main', next.title, next.href); set('cta-second', t('继续练习'), 'practice.html'); }
    else { set('cta-main', t('继续练习'), 'practice.html'); set('cta-second', ...(Eligibility.anyOpen('full') ? [t('做一套模考'), 'mock.html'] : [t('背单词'), 'vocab.html'])); }
    $('hero-note').hidden = false;
    $('hero-note').textContent = next ? next.why : t('今天的任务都完成了');

    const daily = Goals.config().daily;
    if (daily.length) {
      const rows = daily.map((g) => {
        const info = Goals.info(g), n = Goals.today(g.id), pct = Math.min(100, Math.round((n / g.target) * 100));
        return { done: n >= g.target, html: `<div class="trow${n >= g.target ? ' done' : ''}"><span>${esc(t(info.name))}</span><div class="bar"><i style="width:${pct}%"></i></div><span class="gnum">${Math.round(n)}/${g.target}</span></div>` };
      });
      const done = rows.filter((r) => r.done).length;
      const card = $('today');
      card.hidden = false;
      card.innerHTML = `<div class="today-head"><span>${esc(t('今日目标'))}</span><span class="muted">${esc(t('完成 {d}/{n}', { d: done, n: rows.length }))}</span></div>`
        + rows.map((r) => r.html).join('')
        + `<span class="today-more">${esc(t('调整目标'))} →</span>`;
    }
  }
  renderHome();
  if (Stats.summary().answered) Content.questions().then((qs) => { bank = Object.fromEntries(qs.map((q) => [q.id, q])); renderHome(); }).catch(() => {});
  // 试点账号在新设备上：云端记录拉回来以后重画（不用刷新页面）
  addEventListener('sat:synced', renderHome);

  // 真实界面：三张截图用分段标签切换（左右方向键也能切）
  const SHOTS = {
    practice: { src: en ? 'img/home/practice-en.webp' : 'img/home/practice-zh.webp', alt: '练习页：做错一道阅读题后显示的中文解析，可以切换英文解析，还可以再做一道同类题。' },
    mock: { src: 'img/home/mock.webp', alt: '模考页：和 Bluebook 一样的计时、标记和题目导航。' },
    vocab: { src: en ? 'img/home/vocab-en.webp' : 'img/home/vocab-zh.webp', alt: '单词页：查单词，加入自己的单词本。' },
  };
  const tabs = [...document.querySelectorAll('.st-tabs [role=tab]')];
  const show = (b) => {
    tabs.forEach((x) => { const on = x === b; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; });
    const s = SHOTS[b.dataset.shot];
    $('shot-img').src = s.src; $('shot-img').alt = t(s.alt);
    $('shot').setAttribute('aria-labelledby', b.id);
  };
  tabs.forEach((b) => b.addEventListener('click', () => show(b)));
  document.querySelector('.st-tabs').addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
    const i = tabs.indexOf(document.activeElement); if (i < 0) return;
    e.preventDefault(); const b = tabs[(i + d + tabs.length) % tabs.length]; show(b); b.focus();
  });
  show(tabs[0]);

  // 滚动显现：每块第一次进入视野时淡入并上移 12px，只播一次；不劫持滚动；系统要求减少动效时直接显示
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
    const els = [...document.querySelectorAll('.rv-story')];
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        const sibs = [...e.target.parentElement.children].filter((x) => x.classList.contains('rv-story'));
        e.target.style.setProperty('--st-d', `${Math.min(sibs.indexOf(e.target), 5) * 70}ms`);
        e.target.classList.add('st-in');
      }
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.01 });
    document.documentElement.classList.add('st-anim');
    els.forEach((el) => io.observe(el));
  }
}
