// 学习目标页（goals.html）的逻辑。
{
  const { $, esc } = Kit;
  let editing = false;

  function goalRow(g, period, idx) {
    const info = Goals.info(g);
    const n = period === 'daily' ? Goals.today(g.id) : Goals.thisWeek(g.id);
    const pct = Math.min(100, Math.round((n / g.target) * 100));
    const done = n >= g.target;
    const manual = !info.auto && !editing ? `
      <div class="steps">
        <button type="button" data-step="-1" data-id="${esc(g.id)}" aria-label="减 1">−1</button>
        <button type="button" data-step="1" data-id="${esc(g.id)}" aria-label="加 1">+1</button>
      </div>` : '';
    const edit = editing ? `
      <div class="steps">
        <input type="number" min="1" value="${g.target}" data-target="${period}:${idx}" aria-label="${esc(I18N.t(info.name))}">
        <button type="button" class="del" data-remove="${period}:${idx}">删除</button>
      </div>` : '';
    return `<li class="goal${done ? ' done' : ''}">
      <div class="gtop">
        <span class="gname">${done ? '✓ ' : ''}${esc(I18N.t(info.name))}</span>
        <span class="gnum">${n} / ${g.target} ${esc(I18N.t(info.unit))}</span>
      </div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="gbottom"><span class="hint">${esc(I18N.t(info.hint))}</span>${manual}${edit}</div>
      ${info.link && !editing ? `<a class="go" href="${esc(info.link)}">${esc(I18N.t(info.go))} →</a>` : ''}
    </li>`;
  }

  function render() {
    const c = Goals.config();
    const d = new Date();
    $('today-date').textContent = I18N.t('{m} 月 {d} 日', { m: d.getMonth() + 1, d: d.getDate() });
    const wk = Goals.weekKeys();
    $('week-range').textContent = `${wk[0].slice(5).replace('-', '/')} – ${wk[6].slice(5).replace('-', '/')}`;

    $('daily').innerHTML = c.daily.length ? c.daily.map((g, i) => goalRow(g, 'daily', i)).join('') : '<li class="empty">还没有每日目标。</li>';
    $('weekly').innerHTML = c.weekly.length ? c.weekly.map((g, i) => goalRow(g, 'weekly', i)).join('') : '<li class="empty">还没有每周目标。</li>';

    // 本周 7 天：每天的每日目标是否全部完成
    const names = ['一', '二', '三', '四', '五', '六', '日'];
    const todayK = Goals.dayKey();
    $('days').innerHTML = wk.map((k, i) => {
      const cls = Goals.dayDone(k) ? 'on' : k > todayK ? 'future' : '';
      return `<span class="day ${cls}${k === todayK ? ' now' : ''}"><b>${names[i]}</b><i></i></span>`;
    }).join('');

    const s = Goals.streak();
    $('streak').textContent = s ? I18N.t('已经连续 {n} 天完成每日目标。', { n: s }) : '完成今天的全部每日目标，开始连续打卡。';

    $('edit-toggle').textContent = editing ? '完成' : '调整目标';
    $('addbox').hidden = !editing;
  }

  // 手动 +1 / −1，以及调整模式下改目标数、删除
  document.querySelector('main').addEventListener('click', (e) => {
    const step = e.target.closest('[data-step]');
    if (step) { Goals.log(step.dataset.id, Number(step.dataset.step)); render(); return; }
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      const [period, idx] = rm.dataset.remove.split(':');
      // 先删掉，给 6 秒撤销
      const c = Goals.config(), i = Number(idx), [gone] = c[period].splice(i, 1);
      Goals.saveConfig(c); render();
      if (gone) UI.undo(I18N.t('已删除目标「{n}」。', { n: I18N.t(Goals.info(gone).name) }), () => {
        const now = Goals.config(); now[period].splice(Math.min(i, now[period].length), 0, gone); Goals.saveConfig(now); render();
      });
    }
  });
  document.querySelector('main').addEventListener('change', (e) => {
    const t = e.target.closest('[data-target]');
    if (!t) return;
    const [period, idx] = t.dataset.target.split(':');
    const v = Math.max(1, Math.round(Number(t.value) || 1));
    const c = Goals.config(); c[period][Number(idx)].target = v; Goals.saveConfig(c); render();
  });

  $('edit-toggle').addEventListener('click', () => { editing = !editing; render(); });

  // 添加目标：周期只有两项，用分段按钮；名称、单位、目标数用统一的字段，错误写在框下面
  UI.segment($('a-period'));
  const kindField = UI.field($('a-kind'));
  UI.field($('a-name'), { help: I18N.t('自定义目标要自己点 +1 记录进度。'), check: (v) => (v ? '' : I18N.t('请填写目标名称。')) });
  UI.field($('a-unit'), { optional: true });
  UI.field($('a-target'), { check: (v) => (Number.isInteger(Number(v)) && Number(v) >= 1 ? '' : I18N.t('目标数要是 1 或更大的整数。')), messages: { range: I18N.t('目标数要是 1 或更大的整数。'), step: I18N.t('目标数要是 1 或更大的整数。') } });
  $('a-kind').addEventListener('change', () => kindField.show(''));
  const syncKind = () => document.querySelectorAll('.custom-only').forEach((el) => { el.hidden = $('a-kind').value !== 'custom'; });
  $('a-kind').addEventListener('change', syncKind);
  syncKind();
  $('add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!UI.validate($('add-form'))) return;
    const period = $('a-period').value, kind = $('a-kind').value;
    const target = Math.max(1, Math.round(Number($('a-target').value) || 1));
    const c = Goals.config();
    let goal;
    if (kind === 'custom') {
      const name = $('a-name').value.trim();
      if (!name) return;
      goal = { id: 'c-' + Date.now(), name, unit: $('a-unit').value.trim(), target };
    } else {
      if (c[period].some((g) => g.id === kind)) { kindField.show(I18N.t('这个项目已经有了，直接改目标数就行。')); $('a-kind').focus(); return; }
      goal = { id: kind, target };
    }
    c[period].push(goal);
    Goals.saveConfig(c);
    $('add-msg').textContent = '';
    $('a-name').value = ''; $('a-unit').value = '';
    ['a-name', 'a-unit', 'a-target'].forEach((id) => UI.fieldOf($(id))?.reset());
    render();
    UI.toast(I18N.t('已添加目标。'));
  });
  // 恢复默认会丢掉所有自定义目标，不能撤销，所以先在按钮旁边确认
  $('reset').addEventListener('click', async (e) => {
    const ok = await UI.confirm(e.currentTarget, { text: I18N.t('恢复默认目标？你加的目标和改过的目标数都会被清掉，做题记录不受影响。'), ok: I18N.t('恢复默认') });
    if (!ok) return;
    Goals.resetConfig(); render();
    UI.toast(I18N.t('已恢复默认目标。'));
  });

  render();
}
