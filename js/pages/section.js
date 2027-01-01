// 练习入口页（section.html）的逻辑。
{
  const { $, esc } = Kit;
  // 两个科目的介绍。domain 的 code 要和题库里的 domain 一致
  const SECTIONS = {
    'reading-writing': {
      code: 'reading_writing', name: '阅读和写作',
      lead: '每道题配一篇短文（一般 25 到 150 词），考你读懂、分析和修改文章的能力。题目按下面 4 个考点出，同一考点的题在试卷里排在一起。',
      facts: [['题数', '54 题'], ['时间', '64 分钟'], ['结构', '2 个模块，各 27 题 32 分钟'], ['正式考试', '第 2 模块难度取决于第 1 模块表现']],
      domains: [
        { code: 'information_and_ideas', name: '信息与观点', share: '约 26%', desc: '找文章主旨和细节，用文字或图表证据支持观点，做合理推断。',
          skills: ['中心思想与细节', '文本证据', '图表证据', '推断'] },
        { code: 'craft_and_structure', name: '写作手法与结构', share: '约 28%', desc: '根据语境判断词义，分析文章结构和作者目的，比较两篇文章的观点。',
          skills: ['语境词义', '文章结构与目的', '双篇对比'] },
        { code: 'expression_of_ideas', name: '观点表达', share: '约 20%', desc: '根据写作目的整合笔记信息，选择恰当的过渡词让文章更连贯。',
          skills: ['笔记整合', '过渡词'] },
        { code: 'standard_english_conventions', name: '标准英语规范', share: '约 26%', desc: '标点、句子边界、主谓一致、时态、代词等语法规则。',
          skills: ['句子边界与标点', '形式、结构与语义'] },
      ],
    },
    math: {
      code: 'math', name: '数学',
      lead: '大约 75% 是选择题，25% 是自己填答案的题。全程可以用计算器，考试软件里自带 Desmos 图形计算器，也会提供公式表。',
      facts: [['题数', '44 题'], ['时间', '70 分钟'], ['结构', '2 个模块，各 22 题 35 分钟'], ['计算器', '全程可用']],
      domains: [
        { code: 'algebra', name: '代数', share: '约 35%', desc: '一次方程、一次函数、方程组和不等式，以及用它们解决实际问题。',
          skills: ['一元一次方程', '二元一次方程', '一次函数', '一次方程组', '一次不等式'] },
        { code: 'advanced_math', name: '高级数学', share: '约 35%', desc: '二次函数、指数函数、多项式和有理式，等价表达式的变形。',
          skills: ['等价表达式', '非线性方程与方程组', '非线性函数'] },
        { code: 'problem_solving_data_analysis', name: '问题解决与数据分析', share: '约 15%', desc: '比例、百分比、单位换算，读懂图表和统计数据，概率。',
          skills: ['比例、比率与单位', '百分比', '单变量数据', '双变量数据', '概率', '抽样与误差范围'] },
        { code: 'geometry_trigonometry', name: '几何与三角', share: '约 15%', desc: '面积体积、角和三角形、直角三角形与三角函数、圆。',
          skills: ['面积与体积', '线、角与三角形', '直角三角形与三角函数', '圆'] },
      ],
    },
  };

  const hashOf = (code) => code.replace(/_/g, '-'); // practice.html#craft-and-structure

  // 做过、答对的口径在 stats.js、attempts.js：空白作答不算做过；答对看最近一次非空白作答
  const states = Stats.questions();
  let questions = [];

  function domainCard(d) {
    const qs = questions.filter((q) => q.domain === d.code);
    const done = qs.filter((q) => states.has(q.id));
    const right = done.filter((q) => states.get(q.id).last.ok).length;
    const stat = !qs.length ? I18N.t('还没有题目') : done.length ? I18N.t('{n} 道题 · 做过 {d} · 答对 {r}', { n: qs.length, d: done.length, r: right }) : I18N.t('{n} 道题 · 还没做过', { n: qs.length });
    return `<article class="dcard">
      <div class="dtop"><h3>${esc(d.name)}</h3><span class="share">${esc(d.share)}</span></div>
      <p class="ddesc">${esc(d.desc)}</p>
      <ul class="chips">${d.skills.map((k) => `<li>${esc(k)}</li>`).join('')}</ul>
      <div class="dfoot"><span class="dstat">${esc(stat)}</span>
        ${qs.length ? `<a class="btn small" href="practice.html#${hashOf(d.code)}">开始练习</a>` : ''}</div>
    </article>`;
  }

  // 两个科目放在同一页，用 #reading-writing 和 #math 跳到对应部分
  function render() {
    $('sections').innerHTML = Object.entries(SECTIONS).map(([key, s]) => `
      <section class="sec-block" id="${key}">
        <div class="sec-hero">
          <div>
            <h2 class="page-title">${esc(s.name)}</h2>
            <p class="lead">${esc(s.lead)}</p>
            <a class="btn primary small" href="practice.html#${key}">只练${esc(s.name)}</a>
          </div>
          <dl class="facts">${s.facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
        </div>
        <div class="dgrid">${s.domains.map(domainCard).join('')}</div>
      </section>`).join('');
  }

  render();
  Content.questions().then((bank) => { questions = bank; render(); if (location.hash) document.querySelector(location.hash)?.scrollIntoView(); }).catch(() => {});
}
