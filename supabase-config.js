// Supabase 连接设置。这里只放可以公开的 publishable（anon）key。
// 绝对不要把 service_role / secret key 或数据库密码写进网站代码。
window.SAT_SUPABASE = {
  url: 'https://kycjukhgbdqzrkwjbtrq.supabase.co',
  key: 'sb_publishable_2CbiM5e9cR4nF_rRROE4QA_bEt0X24m',
  // 试点账号：学生用代号（P01）登录，对应的内部邮箱是 p01@pilotEmailDomain。
  // 必须和云函数 pilot-admin 的 PILOT_EMAIL_DOMAIN 一样（没设置时两边默认值相同）。
  pilotEmailDomain: 'pilot.knowpathsat.com',
  // false：访客不登录也能浏览和做题（记录只存在浏览器里，不上传），试点学生登录后上传作答。
  // true：不允许访客，所有学生页面都要先登录。
  requireLogin: false,
};

// 功能开关（全站共用）。
// showScoreEstimates：网站模考和诊断算出来的估分还没有用真实成绩校准过，先不显示（2026-12-11 Gary 决定）。
// 只显示答对题数；学生自己填的正式考试 / Bluebook 成绩照常显示。
window.SAT_FLAGS = { showScoreEstimates: false };
