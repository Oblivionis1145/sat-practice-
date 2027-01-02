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
// reviewedTestsOnly：true 时，诊断、模考和演示里的题全部人工审核过才开放。false：先开放，页面会写明还有题没审核。
// 只管能不能开始做。没审核的题不管开关怎样，都不算进掌握验证和能力分析。
window.SAT_FLAGS = { showScoreEstimates: false, reviewedTestsOnly: false };

// 错题本「从 Google Drive 选文件」（可选）。两项都填了才显示按钮，没填不影响别的功能。
// 在 Google Cloud Console 建项目 → 启用 Google Picker API 和 Google Drive API → OAuth 同意屏幕 →
// 「OAuth 客户端 ID」（Web 应用，已获授权的 JavaScript 来源填 https://knowpathsat.com）→「API 密钥」（限制为上面两个 API 和这个网址）。
// appId 是项目编号（Project number），可不填。这些都是公开在网页里的值，不是密钥。
window.SAT_GOOGLE = {
  clientId: '',
  apiKey: '',
  appId: '',
};
