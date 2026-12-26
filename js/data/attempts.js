// 一条作答记录怎么算：全站（统计、错题本、模考、云端同步）都用这里的判断，口径只写一次。
window.Attempts = (() => {
  // 空白作答：没答，或只有空格。空白不算「做过」，也不算「做错」
  const isBlank = (ans) => ans == null || (typeof ans === 'string' && ans.trim() === '');
  // 一条记录是不是空白。k 是存答案的字段；很早的记录没有这个字段，那些是真作答
  const blankRec = (r, k) => Object.prototype.hasOwnProperty.call(r, k) && isBlank(r[k]);
  // 演示模考的题，不进统计
  const isDemo = (id, file) => file === 'demo.json' || /^demo-/.test(String(id || ''));
  // 只在模考文件里、题库没有的题，不写进 sat-progress-v1
  const isMockOnly = (id) => /^(demo-|q-)/.test(id || '');
  return { isBlank, blankRec, isDemo, isMockOnly };
})();
