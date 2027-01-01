// 首页的互动示例：同一道题，「没读懂英文」和「不会这个考点」得到的下一步不一样。
// 只是演示：不记作答、不记错因，也不根据选择判断学生的英语水平。题目始终是英文，说明跟着界面语言。
{
  const { $, esc, t } = Kit;
  const en = I18N.lang() === 'en';
  const ANSWER = 'B';
  const CHOICES = [['A', 'cramped'], ['B', 'expansive'], ['C', 'ordinary'], ['D', 'fragile']];
  const WORDS = {
    although: en ? 'even though; the second half goes the other way' : '虽然。后半句会和前半句相反',
    modest: en ? 'not large' : '不大的（这里说的是面积，不是「谦虚」）',
  };
  const word = (k, text) => `<button type="button" class="ed-word" data-word="${k}" lang="en">${text}</button>`;
  // 每条路三步：怎么弄懂、怎么用到这道题、接下来做什么
  const PATHS = {
    english: {
      steps: () => [
        [t('查卡住你的词'), `<p>${esc(t('点一点这两个词：'))}</p><p class="ed-words">${word('although', 'Although')}${word('modest', 'modest')}</p><p class="ed-gloss" id="ed-gloss" role="status"></p>`],
        [t('把长句拆短'), `<p class="ed-short" lang="en" data-no-i18n>The library was not large. But the tall windows made the reading room feel big.</p>`],
        [t('下一步'), `<p>${esc(t('把 modest 和原句一起存进单词本，再做一道同类题。'))}</p>`],
      ],
      link: ['vocab.html', '看看单词本'],
    },
    skill: {
      steps: () => [
        [t('先找句子的方向'), `<p>${esc(t('Although 表示转折：前半句说图书馆小，后半句就要说相反的感觉。'))}</p>`],
        [t('再排除选项'), `<p>${esc(t('cramped（狭窄）和「小」是同一个方向，排除。ordinary、fragile 和大小无关。只剩 expansive。'))}</p>`],
        [t('下一步'), `<p>${esc(t('练几道「语境词义」，以后再用一道没见过的新题确认真的会了。'))}</p>`],
      ],
      link: ['practice.html#skill-words-in-context', '练语境词义'],
    },
  };

  let picked = null, path = null;
  const box = $('ed-choices'), why = $('ed-why'), out = $('ed-path');
  box.innerHTML = CHOICES.map(([k, w]) => `<button type="button" class="st-choice" data-c="${k}" aria-pressed="false"><i>${k}</i><span lang="en">${w}</span></button>`).join('');

  function pick(k) {
    picked = k;
    const ok = k === ANSWER;
    box.querySelectorAll('button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.c === k));
      b.classList.toggle('bad', b.dataset.c === k && !ok);
      b.classList.toggle('good', b.dataset.c === ANSWER);
    });
    $('ed-result').textContent = ok ? t('答对了。假如做错，你最可能卡在哪里？') : t('正确答案是 B。你卡在哪里？');
    why.hidden = false;
  }
  function choose(k) {
    path = k;
    why.querySelectorAll('[data-path]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.path === k)));
    const p = PATHS[k];
    out.innerHTML = `<ol>${p.steps().map(([h, body]) => `<li><h3>${esc(h)}</h3>${body}</li>`).join('')}</ol>
      <a class="btn" href="${p.link[0]}">${esc(t(p.link[1]))}</a>`;
    out.hidden = false;
  }

  box.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) pick(b.dataset.c); });
  why.addEventListener('click', (e) => { const b = e.target.closest('[data-path]'); if (b && b.dataset.path !== path) choose(b.dataset.path); });
  out.addEventListener('click', (e) => {
    const b = e.target.closest('[data-word]');
    if (!b) return;
    out.querySelectorAll('[data-word]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    $('ed-gloss').textContent = `${b.textContent}: ${WORDS[b.dataset.word]}`;
  });
  $('ed-again').addEventListener('click', () => {
    picked = path = null;
    box.querySelectorAll('button').forEach((b) => { b.classList.remove('bad', 'good'); b.setAttribute('aria-pressed', 'false'); });
    why.querySelectorAll('[data-path]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    why.hidden = out.hidden = true;
    out.innerHTML = '';
    box.querySelector('button').focus();
  });
}
