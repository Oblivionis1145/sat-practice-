// 免费的题目自动分类：按题干的固定说法和数学关键词猜考点（domain）、技能（skill）和难度。
// 不联网、不花钱，结果只是建议：后台会标「自动」，管理员确认或修改。
// Digital SAT 阅读和写作的题干很固定（比如 "most logical and precise word or phrase"），所以考点和技能比较准；
// 难度只能粗估（看文章长度、用词、计算步骤），准一点的办法是用 Claude 校对，或者等学生做题后看正确率。
window.SATClassify = (() => {
  const RW_RULES = [
    // [技能, 考点, 正则（匹配问题和文章）, 把握]
    ['cross_text_connections', 'craft_and_structure', /\btext 1\b[\s\S]*\btext 2\b|\bauthor of text 2\b|\btext 2\b.*\btext 1\b/i, 'high'],
    ['words_in_context', 'craft_and_structure', /most logical and precise word|as (it is )?used in the text|closest in meaning|word or phrase/i, 'high'],
    ['text_structure_purpose', 'craft_and_structure', /main purpose of the text|overall structure|best describes the function|function of the (underlined|first|last|second)|purpose of the underlined/i, 'high'],
    ['rhetorical_synthesis', 'expression_of_ideas', /the student wants to|relevant information from the notes|while researching a topic/i, 'high'],
    ['transitions', 'expression_of_ideas', /most logical transition/i, 'high'],
    ['boundaries', 'standard_english_conventions', /conventions of standard english/i, 'medium'], // 下面再根据选项分 boundaries / form_structure_sense
    ['command_of_evidence_quantitative', 'information_and_ideas', /data (from|in) the (table|graph|chart|figure)|uses data from|the (table|graph|chart) (shows|supports)|according to the (table|graph|chart)/i, 'high'],
    ['command_of_evidence_textual', 'information_and_ideas', /which (quotation|quote|finding)|most directly (support|weaken|undermine|illustrate)|most strongly (support|weaken|undermine)|illustrates the claim|would most directly/i, 'high'],
    ['inferences', 'information_and_ideas', /most logically completes the text/i, 'high'],
    ['central_ideas', 'information_and_ideas', /main idea|central idea|best summarizes|based on the text|according to the text|what does the text (indicate|suggest)/i, 'medium'],
  ];

  // 数学：按从具体到一般的顺序试，先匹配到的算
  const MATH_RULES = [
    ['circles', 'geometry_trigonometry', /\bcircle\b|radius|diameter|circumference|\barc\b|central angle|radians?\b/i],
    ['right_triangles_trig', 'geometry_trigonometry', /\b(sin|cos|tan)\b|sine|cosine|tangent of|hypotenuse|right triangle|pythagorean/i],
    ['area_volume', 'geometry_trigonometry', /\barea\b|volume|surface area|cube|cylinder|sphere|cone|prism|pyramid|perimeter/i],
    ['lines_angles_triangles', 'geometry_trigonometry', /\bangle|triangle|parallel lines|transversal|congruent|similar triangles|degrees?\b|∠|△/i],
    ['probability', 'problem_solving_data_analysis', /probability|at random|randomly (selected|chosen)|chosen at random|selected at random/i],
    ['sample_inference', 'problem_solving_data_analysis', /margin of error|random sample|sample of|surveyed|survey|population|estimate.*proportion/i],
    ['statistical_claims', 'problem_solving_data_analysis', /random(ly)? assign|experiment|conclusion|causal|study (found|was)|appropriate inference/i],
    ['one_variable_data', 'problem_solving_data_analysis', /\bmean\b|\bmedian\b|\bmode\b|\brange\b|standard deviation|data set|dot plot|histogram|box plot|frequency/i],
    ['two_variable_data', 'problem_solving_data_analysis', /scatterplot|line of best fit|best fit|model(s|ed)? the (data|relationship)|predicted value/i],
    ['percentages', 'problem_solving_data_analysis', /percent|%/i],
    ['systems_linear', 'algebra', /system of (linear )?equations|systems? of|intersect(s|ion)? .*line|lines? .* intersect|no solution|infinitely many solutions/i],
    ['linear_inequalities', 'algebra', /inequalit|≤|≥|<|>|at least|at most|no more than|no less than|maximum number|minimum number/i],
    // 比例和单位换算放在后面：很多代数应用题也有 "per hour"，但不是考比例
    ['rates_and_units', 'problem_solving_data_analysis', /\bratio\b|proportional|\bconvert|density|\bunits?\b|\b(miles|kilometers|feet|meters|inches|grams|liters|gallons) per\b|\bper (square|cubic)\b/i],
  ];
  // 非线性：平方、指数、根号、多项式等
  const NONLINEAR = /\^\s*[2-9]|[a-z)]\s?[²³]|squared|quadratic|parabola|vertex|exponential|polynomial|√|sqrt|radical|\bfactor|\b[a-z]\s?2\s*[+−-]|growth|decay|doubles|halves|\(1\s*[+−-]\s*0?\.\d+\)/i;
  const FUNCTION = /\bf\s*\(|\bg\s*\(|\bh\s*\(|function|graph|y-intercept|x-intercept|xy-plane|vertex/i;
  const EQUIV = /equivalent|which expression|rewrite|simplif|in the form/i;

  const text = (q) => [q.passage, q.question, ...(q.choices || []).map((c) => c.text)].join(' ');
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  function classifyRW(q) {
    const t = `${q.passage || ''}\n${q.question || ''}`;
    for (const [skill, domain, re, conf] of RW_RULES) {
      if (!re.test(skill === 'cross_text_connections' ? t : q.question || t)) continue;
      if (domain === 'standard_english_conventions') {
        // 选项去掉标点后都一样：考标点（句子边界）；否则考词形、主谓一致、代词等
        const ch = (q.choices || []).map((c) => norm(c.text)).filter(Boolean);
        const samewords = ch.length >= 2 && ch.every((x) => x === ch[0]);
        return { domain, skill: samewords ? 'boundaries' : 'form_structure_sense', conf: ch.length >= 2 ? 'high' : 'medium', why: samewords ? '“conventions of Standard English”，选项只差标点' : '“conventions of Standard English”，选项的词形不同' };
      }
      return { domain, skill, conf, why: `题干：${(t.match(re) || [''])[0].slice(0, 50)}` };
    }
    return null;
  }

  function classifyMath(q) {
    const t = text(q);
    for (const [skill, domain, re] of MATH_RULES) {
      const m = t.match(re);
      if (m) return { domain, skill, conf: domain === 'geometry_trigonometry' || skill === 'probability' ? 'high' : 'medium', why: `关键词：${m[0].trim()}` };
    }
    if (NONLINEAR.test(t)) {
      const skill = EQUIV.test(q.question || '') ? 'equivalent_expressions' : FUNCTION.test(t) ? 'nonlinear_functions' : 'nonlinear_equations';
      return { domain: 'advanced_math', skill, conf: 'medium', why: `有平方、指数或根号（${(t.match(NONLINEAR) || [''])[0].trim()}）` };
    }
    if (EQUIV.test(q.question || '')) return { domain: 'advanced_math', skill: 'equivalent_expressions', conf: 'low', why: '问等价表达式' };
    if (/which equation (represents|models|gives|could be used|shows)/i.test(q.question || '')) return { domain: 'algebra', skill: 'linear_equations_two_variables', conf: 'low', why: '用方程表示情境' };
    if (FUNCTION.test(t) || /slope|linear function|rate of change/i.test(t)) return { domain: 'algebra', skill: 'linear_functions', conf: 'medium', why: '一次函数、斜率或图像' };
    if (/\bx\b[\s\S]*\by\b|\by\b[\s\S]*\bx\b/.test(t)) return { domain: 'algebra', skill: 'linear_equations_two_variables', conf: 'low', why: '有 x 和 y 两个变量' };
    if (/=|solve|value of/i.test(t)) return { domain: 'algebra', skill: 'linear_equations_one_variable', conf: 'low', why: '一元方程' };
    return null;
  }

  // 难度粗估：0 分左右为中等
  function guessDifficulty(q, section, skill) {
    const t = text(q);
    const words = (q.passage || '').split(/\s+/).filter(Boolean);
    let s = 0;
    const why = [];
    if (section === 'reading_writing') {
      const long = words.filter((w) => w.replace(/[^a-z]/gi, '').length >= 10).length / Math.max(1, words.length);
      if (words.length > 130) { s += 1; why.push('文章长'); } else if (words.length < 60) { s -= 1; why.push('文章短'); }
      if (long > 0.12) { s += 1; why.push('长词多'); } else if (long < 0.05) { s -= 1; why.push('用词简单'); }
      if (['cross_text_connections', 'inferences', 'command_of_evidence_textual'].includes(skill)) { s += 0.5; why.push('题型偏难'); }
      if (['transitions', 'boundaries'].includes(skill)) s -= 0.5;
    } else {
      const ops = (t.match(/[=+−\-×*/^√]/g) || []).length;
      if (q.type === 'student_produced_response') { s += 0.5; why.push('填空题'); }
      if (/constant|in terms of|infinitely many|no solution|for which value|positive constants?|\bk\b|\bc\b is a constant/i.test(t)) { s += 1; why.push('含参数 / 解的个数'); }
      if (ops > 14 || t.length > 420) { s += 1; why.push('式子或题目长'); } else if (ops < 5 && t.length < 160) { s -= 1; why.push('题目短'); }
    }
    return { difficulty: s >= 1 ? 'hard' : s <= -1 ? 'easy' : 'medium', diffWhy: why.join('、') || '没有明显特征' };
  }

  function classify(q, section) {
    const c = section === 'math' ? classifyMath(q) : classifyRW(q);
    const d = guessDifficulty(q, section, c?.skill);
    return c ? { ...c, ...d } : { domain: '', skill: '', conf: 'low', why: '没认出来', ...d };
  }
  return { classify };
})();
