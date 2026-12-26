// 学习语言设置页（settings.html）的逻辑。
{
  const { $, t } = Kit;
  const draw = () => { $('settings-fields').innerHTML = PrefsUI.formHtml(Prefs.get(), 'zh'); };
  draw();
  // 登录的人：云端的设置同步完再显示一次
  Prefs.ready.then(draw);
  $('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const before = I18N.lang();
    const { prefs, saved } = Prefs.set({ ...PrefsUI.readForm($('settings-form')), onboarding_completed: true });
    const signedIn = !!Pilot.state.user;
    $('settings-status').textContent = t('正在保存…');
    const ok = await saved;
    if (prefs.ui_language !== before) { location.reload(); return; }
    // 只有服务器确认了才说「已保存到你的账号」
    $('settings-status').textContent = '';
    UI.toast(!signedIn ? t('已保存在这台设备上。')
      : ok ? t('已保存到你的账号，换设备登录也会用这些设置。') : t('已保存在这台设备上，联网后会同步到你的账号。'),
    { tone: !signedIn || ok ? 'ok' : 'info' });
  });
}
