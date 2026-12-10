// Supabase 连接设置。这里只放可以公开的 publishable（anon）key。
// 绝对不要把 service_role / secret key 或数据库密码写进网站代码。
window.SAT_SUPABASE = {
  url: 'https://kycjukhgbdqzrkwjbtrq.supabase.co',
  key: 'sb_publishable_2CbiM5e9cR4nF_rRROE4QA_bEt0X24m',
  // 试点账号：学生用代号（P01）登录，对应的内部邮箱是 p01@pilotEmailDomain。
  // 必须和云函数 pilot-admin 的 PILOT_EMAIL_DOMAIN 一样（没设置时两边默认值相同）。
  pilotEmailDomain: 'pilot.oblivionis1145.github.io',
  // true：学生页面要先登录（试点期间）。改成 false 就恢复成不用登录的公开网站，作答只存在浏览器里。
  requireLogin: true,
};
