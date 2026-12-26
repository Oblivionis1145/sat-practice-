// SAT 的科目和 8 个大类（题型）。每个大类下面的具体技能在 skills.js。
window.Catalog = (() => {
  const SECTION_NAMES = { reading_writing: '阅读和写作', math: '数学' };
  // w：占这一科的比例，qs：每次考试大约几道题（College Board 公布的考试结构）
  const DOMAINS = [
    { code: 'information_and_ideas', short: '信息与观点', sec: 'reading_writing', name: '信息与观点', w: 0.26, qs: '12–14' },
    { code: 'craft_and_structure', short: '写作手法', sec: 'reading_writing', name: '写作手法与结构', w: 0.28, qs: '13–15' },
    { code: 'expression_of_ideas', short: '观点表达', sec: 'reading_writing', name: '观点表达', w: 0.20, qs: '8–12' },
    { code: 'standard_english_conventions', short: '英语规范', sec: 'reading_writing', name: '标准英语规范', w: 0.26, qs: '11–15' },
    { code: 'algebra', short: '代数', sec: 'math', name: '代数', w: 0.35, qs: '13–15' },
    { code: 'advanced_math', short: '高级数学', sec: 'math', name: '高级数学', w: 0.35, qs: '13–15' },
    { code: 'problem_solving_data_analysis', short: '数据分析', sec: 'math', name: '问题解决与数据分析', w: 0.15, qs: '5–7' },
    { code: 'geometry_trigonometry', short: '几何三角', sec: 'math', name: '几何与三角', w: 0.15, qs: '5–7' },
  ];
  // 按科目分组的名称：{ reading_writing: { 代码: 名称 }, math: { … } }
  const BY_SECTION = { reading_writing: {}, math: {} };
  for (const d of DOMAINS) BY_SECTION[d.sec][d.code] = d.name;
  return { SECTION_NAMES, DOMAINS, BY_SECTION };
})();
