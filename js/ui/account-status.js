// 账号和联网状态：顶栏的代号 / 访客标记、待上传条数、退出按钮，以及断网、上传失败的提示。
// 状态都来自 pilot.js：Pilot.state、Pilot.status()，变化时它发 pilot:status，传完一轮发 pilot:sync。
(() => {
  const { t } = Kit;

  // ---------- 顶栏：代号、待上传条数、退出 ----------
  const { state } = Pilot;
  function addBadge() {
    // 没登录时很快就走到这里：等页面主体出来再放
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', addBadge, { once: true }); return; }
    if (document.getElementById('pilot-badge')) return;
    const box = document.createElement('span');
    box.id = 'pilot-badge';
    box.className = 'pilot-badge';
    box.setAttribute('data-no-i18n', '');
    if (state.user) {
      const label = state.pilotId || (state.role === 'admin' ? 'Admin' : state.user.email);
      box.innerHTML = '<b class="pilot-id"></b> <span class="pilot-sync muted"></span> <button type="button" class="pilot-out">Sign out</button>';
      box.querySelector('.pilot-id').textContent = label;
      box.querySelector('.pilot-out').addEventListener('click', Pilot.signOut);
    } else {
      // 访客：做题记录只存在这台电脑上
      const next = location.pathname.split('/').pop() + location.search + location.hash;
      box.innerHTML = '<span class="pilot-guest muted" title="Your answers are saved on this device only.">Guest</span> <a class="pilot-in" href=""></a>';
      const a = box.querySelector('.pilot-in');
      a.href = `login.html?next=${encodeURIComponent(next || 'index.html')}`;
      a.textContent = 'Pilot sign in';
    }
    const top = document.querySelector('.top .topnav') || document.querySelector('.top');
    const menu = document.getElementById('more-menu');
    if (top) top.appendChild(box);
    else if (menu) menu.appendChild(box);
    else { box.classList.add('floating'); document.body.appendChild(box); }
    showPending();
  }
  function showPending() {
    const el = document.querySelector('#pilot-badge .pilot-sync');
    if (!el) return;
    const { pending: n, rejected: bad, storageFull, blocked } = Pilot.status();
    const parts = [];
    if (n) parts.push(`${n} to upload`);
    if (bad) parts.push(`${bad} not accepted`);
    if (storageFull) parts.push('storage full');
    if (blocked === 'inactive') parts.push('uploads paused');
    el.textContent = parts.length ? '· ' + parts.join(' · ') : '';
    el.classList.toggle('bad', !!(bad || storageFull || blocked));
    el.title = [
      n ? 'These records are saved on this device and will upload when you are online.' : '',
      bad ? 'Some records were refused by the server. They are kept on this device for your teacher to check.' : '',
      storageFull ? 'This browser is out of storage space. New answers may not be saved. Free some space.' : '',
      blocked === 'inactive' ? 'This account cannot upload right now. Records stay on this device.' : '',
    ].filter(Boolean).join(' ');
  }

  // ---------- 联网和上传结果 ----------
  // 断网时页面顶部常驻提示；恢复后收起。做题记录本来就先存在本机，所以说清楚「没丢」
  const watchNetwork = () => {
    const ALERT = 'offline';
    const signedIn = () => !!state.role;
    const update = () => {
      if (navigator.onLine) { UI.clearAlert(ALERT); return; }
      UI.alert(signedIn()
        ? t('网络已断开。做题记录会先保存在这台设备上，联网后自动上传。')
        : t('网络已断开。做题记录会保存在这台设备上；查词和扫描版 PDF 识别需要联网。'), { tone: 'warning', id: ALERT, closable: true });
    };
    addEventListener('online', update);
    addEventListener('offline', update);
    update();

    // 试点账号的上传结果（pilot.js 在服务器确认后发 pilot:sync）
    const SYNC = 'sync-failed';
    let fails = 0;
    addEventListener('pilot:sync', (e) => {
      const { uploaded, backlog, failed, pending } = e.detail || {};
      if (failed && navigator.onLine) {
        // 连续三次都传不上去才提示，偶尔一次网络抖动不打扰
        if (++fails >= 3) UI.alert(t('有 {n} 条学习记录还没上传。它们保存在这台设备上，网站会自动重试。', { n: pending }), { tone: 'error', id: SYNC });
        return;
      }
      if (uploaded || !pending) { fails = 0; UI.clearAlert(SYNC); }
      if (backlog) UI.toast(t('已上传 {n} 条离线时保存的学习记录。', { n: backlog }));
    });
  };

  if (Pilot.enabled && !Pilot.onLoginPage) Pilot.ready.then(addBadge);
  addEventListener('pilot:status', showPending);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchNetwork, { once: true });
  else watchNetwork();
})();
