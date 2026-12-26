// 错题自动分类：一级 英语（阅读和写作）/ 数学，二级 SAT 考点（domain）。题目自带 domain 就直接用，
// 没有的（比如学生上传的错题）用 classify.js 按题干猜，并标「自动」。错题本和上传功能共用。
window.MistakeCats = (() => {
  const { t } = Kit;
  const SECTION = { reading_writing: '英语', math: '数学' };
  const DOMAINS = Catalog.BY_SECTION;
  const domainName = (d) => { for (const sec of Object.values(DOMAINS)) if (sec[d]) return t(sec[d]); return ''; };
  function skillNameOf(code) {
    const sk = SAT_SKILLS.find((x) => x.code === code);
    return sk ? t(sk.name) : '';
  }

  // 一道题属于哪一类：{ section, domain, skill, auto }
  function catOf(q) {
    let section = q.section || '', domain = q.domain || '', skill = q.skill || '', auto = false;
    if (!domain) {
      if (!section) {
        const rw = SATClassify.classify(q, 'reading_writing');
        const body = `${q.passage || ''} ${q.question || ''}`;
        if (rw.domain && rw.conf === 'high') section = 'reading_writing';
        else if (/\$|[=<>≤≥^√]|\d\s*[a-z]\b|\b(solve|equation|function|graph)\b/i.test(body)) section = 'math';
      }
      if (section) {
        const c = SATClassify.classify(q, section);
        domain = c.domain || ''; skill = c.skill || ''; auto = !!domain;
      }
    }
    if (!section && domain) section = Object.keys(DOMAINS).find((k) => DOMAINS[k][domain]) || '';
    return { section, domain, skill, auto };
  }
  const catLabel = (c) => [t(SECTION[c.section] || ''), domainName(c.domain), skillNameOf(c.skill)].filter(Boolean).join(' · ');

  return { SECTION, catOf, catLabel, domainName, skillNameOf };
})();
