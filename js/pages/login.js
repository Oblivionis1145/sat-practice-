// 登录页（学生用代号，管理员用邮箱）（login.html）的逻辑。
{
  const { $ } = Kit;
  const cfg = window.SAT_SUPABASE || {};
  const params = new URLSearchParams(location.search);
  const MSG = {
    inactive: 'This account has been deactivated. Please contact your teacher.',
    noaccess: 'This account is not part of the pilot.',
    signedout: 'You have signed out.',
    storage: 'This browser does not have enough storage space to switch accounts safely. Nothing has been deleted. Use another browser, or sign back in with the previous account.',
  };
  const say = (s, bad) => { $('l-status').textContent = s || ''; $('l-status').classList.toggle('bad', !!bad); };
  say(MSG[params.get('msg')], params.get('msg') && params.get('msg') !== 'signedout');

  // 只跳回本站页面，不跳去别的网站
  const next = () => {
    const n = params.get('next') || '';
    return /^[a-z0-9-]+\.html([?#].*)?$/i.test(n) && !/^login\.html/i.test(n) ? n : 'index.html';
  };

  // 访客入口：requireLogin 为 true（不允许访客）时隐藏
  if (cfg.requireLogin) $('guest-row').hidden = true;
  else $('guest-link').href = next();

  if (!Pilot.enabled) {
    say('Sign-in is not set up yet (supabase-config.js).', true);
    $('l-go').disabled = true;
  } else {
    // 已经登录的直接进去
    Pilot.client.auth.getSession().then(async ({ data }) => {
      if (!data.session || params.get('msg')) return;
      try { const r = await Pilot.completeLogin(data.session.user); if (r.role) location.replace(next()); } catch { /* 留在登录页 */ }
    });
  }

  // 字段：标签在框里，说明在下面，离开输入框时检查（登录页固定英文）
  const validId = (v) => v.includes('@') || /^p\d{2,3}$/i.test(v);
  UI.field($('l-id'), { label: 'Pilot ID', help: 'The ID your teacher gave you, like P01.', messages: { required: 'Enter your pilot ID.' },
    check: (v) => (validId(v) ? '' : 'Your pilot ID looks like P01.') });
  UI.field($('l-pass'), { label: 'Password', reveal: true, revealText: ['Show', 'Hide', 'Show password', 'Hide password'], messages: { required: 'Enter your password.' } });

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    say('');
    if (!UI.validate($('login-form'))) return;
    const raw = $('l-id').value.trim();
    const pass = $('l-pass').value;
    let email;
    if (raw.includes('@')) email = raw; // 管理员用邮箱登录
    else email = `${raw.toLowerCase()}@${cfg.pilotEmailDomain}`;
    $('l-go').disabled = true;
    say('Signing in…');
    try {
      const { data, error } = await Pilot.client.auth.signInWithPassword({ email, password: pass });
      if (error) {
        const m = /banned/i.test(error.message) ? MSG.inactive
          : /invalid login credentials/i.test(error.message) ? 'Pilot ID or password is incorrect.'
          : /fetch|network/i.test(error.message) ? 'Cannot reach the server. Check your internet connection.'
          : error.message;
        say(m, true);
        return;
      }
      const r = await Pilot.completeLogin(data.user);
      if (!r.role) { say(MSG[r.reason] || MSG.noaccess, true); return; }
      $('l-pass').value = '';
      location.replace(next());
    } catch (err) {
      say('Cannot reach the server. Check your internet connection.', true);
    } finally {
      $('l-go').disabled = false;
    }
  });
}
