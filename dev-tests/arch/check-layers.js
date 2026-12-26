// 检查分层规则有没有被打破。不需要安装任何东西：node dev-tests/arch/check-layers.js
// 加 --graph 会打印每个文件用到了哪些文件。规则说明见 ARCHITECTURE.md。
//
// 1. 只能往下用：pages → ui → services → data → core / config。同一层可以互相用，但不能成环
// 2. pages 里的文件互相不用（错题本的 review.js 用 uploads.js 是唯一的例外）
// 3. localStorage 只在 store.js 里碰（pilot.js 换人登录时要整体搬数据，例外）；键名只写在 store.js 里
// 4. 读题库、模考文件只走 content.js；HTML 里不写内联脚本
// 5. 每个页面都加载了它需要的文件，而且顺序正确
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const LAYERS = { config: 0, core: 0, data: 1, services: 2, ui: 3, pages: 4 };
const PAGE_DEPS = { 'js/pages/review.js': ['js/pages/uploads.js'] };
const RAW_STORAGE = ['js/core/store.js', 'js/services/pilot.js'];
const errors = [];
const fail = (where, msg) => errors.push(`${where}：${msg}`);

// 去掉整行注释和行尾注释（够用就行：代码里的行尾注释前面都有空格）
const strip = (s) => s.split('\n').map((l) => (/^\s*\/\//.test(l) ? '' : l.replace(/\s\/\/\s.*$/, ''))).join('\n');
const files = {};
for (const layer of Object.keys(LAYERS)) {
  for (const f of fs.readdirSync(path.join(ROOT, 'js', layer)).filter((x) => x.endsWith('.js'))) {
    const id = `js/${layer}/${f}`;
    files[id] = { id, layer, code: strip(fs.readFileSync(path.join(ROOT, id), 'utf8')) };
  }
}
for (const d of fs.readdirSync(path.join(ROOT, 'js'))) if (!(d in LAYERS)) fail(`js/${d}`, '不在任何一层里');

// 每个文件往外提供什么（window.X = …），用到了别人的什么
const owner = {};
for (const f of Object.values(files)) {
  for (const m of f.code.matchAll(/^\s*window\.([A-Z]\w*)\s*=(?!=)/gm)) {
    if (owner[m[1]] && owner[m[1]] !== f.id) fail(f.id, `window.${m[1]} 已经由 ${owner[m[1]]} 提供`);
    owner[m[1]] = f.id;
  }
}
for (const f of Object.values(files)) {
  f.hard = new Set(); f.soft = new Set();
  for (const [name, from] of Object.entries(owner)) {
    if (from === f.id) continue;
    // window.X 是「有就用」，不要求页面一定加载；直接写 X 是必须有
    if (new RegExp(`\\bwindow\\.${name}\\b`).test(f.code)) f.soft.add(from);
    if (new RegExp(`(?<![\\w.$'"\`/-])${name}(?=\\??\\.[a-zA-Z]|\\[|;| \\}|\\))`).test(f.code)) {
      const guarded = new RegExp(`window\\.${name}\\b`).test(f.code);
      (guarded ? f.soft : f.hard).add(from);
    }
  }
}

for (const f of Object.values(files)) {
  for (const dep of [...f.hard, ...f.soft]) {
    const d = files[dep];
    if (LAYERS[d.layer] > LAYERS[f.layer]) fail(f.id, `不能用上层的 ${dep}（改成发事件，或由上层把回调传进来）`);
    if (f.layer === 'pages' && d.layer === 'pages' && !(PAGE_DEPS[f.id] || []).includes(dep)) fail(f.id, `页面之间不能互相用：${dep}`);
  }
  if (/\blocalStorage\b/.test(f.code) && !RAW_STORAGE.includes(f.id)) fail(f.id, '直接用了 localStorage，请用 Store');
  if (f.id !== 'js/core/store.js' && /['"`]sat-[a-z-]+(-v\d+)?['"`]/.test(f.code)) fail(f.id, '自己写了 localStorage 键名，请加到 store.js 再用 Store.KEYS');
  if (f.id !== 'js/data/content.js' && /fetch\(\s*['"`](questions\.json|words\.json|tests\/)/.test(f.code)) fail(f.id, '直接读了题库或模考文件，请用 Content');
}
// 成环
const done = new Set();
function visit(id, trail) {
  if (trail.includes(id)) { fail(id, '循环依赖：' + [...trail.slice(trail.indexOf(id)), id].join(' → ')); return; }
  if (done.has(id)) return;
  for (const d of [...files[id].hard, ...files[id].soft]) visit(d, [...trail, id]);
  done.add(id);
}
Object.keys(files).forEach((id) => visit(id, []));

// 页面：需要的文件都加载了，而且在用它的文件前面
const used = new Set();
for (const page of fs.readdirSync(ROOT).filter((x) => x.endsWith('.html'))) {
  const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  if (/<script>|<script (?![^>]*src=)/.test(html)) fail(page, '有内联脚本，请放到 js/pages/');
  const list = [...html.matchAll(/<script src="(js\/[^"?]+)[^"]*"( defer)?/g)].map((m) => ({ id: m[1], defer: !!m[2] }));
  const order = [...list.filter((x) => !x.defer), ...list.filter((x) => x.defer)].map((x) => x.id);
  order.forEach((id, i) => {
    used.add(id);
    if (!files[id]) { fail(page, `加载了不存在的 ${id}`); return; }
    if (order.indexOf(id) !== i) fail(page, `${id} 加载了两次`);
    for (const d of files[id].hard) {
      const at = order.indexOf(d);
      if (at < 0) fail(page, `${id} 需要 ${d}，但这个页面没有加载`);
      else if (at > i) fail(page, `${d} 要放在 ${id} 前面`);
    }
  });
}
for (const id of Object.keys(files)) if (!used.has(id)) fail(id, '没有任何页面加载它');

if (process.argv.includes('--graph')) {
  for (const f of Object.values(files)) console.log(`${f.id}\n    ${[...f.hard, ...[...f.soft].filter((x) => !f.hard.has(x)).map((x) => x + '（可选）')].join('\n    ') || '（不依赖别的文件）'}`);
}
if (errors.length) { console.log(errors.map((e) => 'FAIL  ' + e).join('\n')); process.exit(1); }
console.log(`PASS  ${Object.keys(files).length} 个文件的分层、加载顺序都没问题`);
