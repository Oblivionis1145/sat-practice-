# 代码分层

网站没有打包步骤：每个 HTML 按顺序加载 `js/` 里的普通脚本，每个文件往 `window` 上放一个对象（比如 `window.Stats`）给别人用。

## 五层，只能往下用

```mermaid
flowchart TD
  P["pages 页面<br/>每个页面自己的逻辑"] --> U["ui 界面组件<br/>提示、导航、导览、解析、计算器"]
  U --> S["services 服务<br/>账号和同步、学习偏好、读 PDF 和 Word"]
  S --> D["data 学习数据和规则<br/>统计、判分、目标、单词、题库"]
  D --> C["core 基础 + config 配置<br/>本地存储、翻译、深浅色、小工具"]
```

上层可以跳层用下层（页面可以直接用 `Store`），下层不能用上层。

| 层 | 文件 |
|---|---|
| `js/config` | `supabase-config` 网址、公开 key、功能开关 |
| `js/core` | `store` localStorage 唯一入口和全部键名 · `kit` `$`、`esc`、`t` · `i18n`、`i18n-en` 翻译 · `theme` 深浅色 |
| `js/data` | `catalog` 科目和 8 个大类 · `skills` 30 个技能 · `attempts` 空白、演示题怎么算 · `scoring` 判分和能力分 · `scores` 合并自己填的成绩 · `reviewed` 审核名单（自动生成）· `eligibility` 哪些题能进诊断、模考、验证和分析 · `stats` 统计口径和门槛 · `plan` 错题状态和今天的任务 · `goals` 学习目标 · `words` 单词 · `classify` 按题干猜考点 · `mistake-cats` 错题分类 · `content` 读题库、模考、词表 |
| `js/services` | `pilot` 账号、换人、上传和拉取 · `prefs` 学习偏好和同步 · `pdftext`、`docxread` 读文件 |
| `js/ui` | `ui` 提示和表单组件 · `nav` 顶栏 · `tour` 导览 · `account-status` 顶栏账号、待上传、断网提示 · `prefs-ui` 偏好表单和第一次来时的网站语言 · `question-view` 题目文字、配图、公式 · `explain` 解析和单词释义 · `ink`、`reveal` 动效 · `exam-tools` 计算器、公式表 · `annotate` 高亮和笔记 |
| `js/pages` | `home`（index.html）· `section` · `app`（practice.html）· `mock` · `dashboard`（dashboard.html 和 performance.html）· `review` + `uploads`（mistakes.html）· `vocab` · `goals-page` · `settings` · `login` · `admin` |

## 下层要通知上层时

发事件，不直接调用。都是同步触发的浏览器事件：

| 事件 | 谁发 | 谁听 |
|---|---|---|
| `sat:settings-changed` 目标、考试日期、成绩改了 | `goals`、`dashboard` | `pilot` 上传设置 |
| `sat:wordbook` 单词本变了一条 | `words` | `pilot` 记进上传队列 |
| `sat:words-added` 新加了 n 个词 | `words` | `goals` 记「新单词」 |
| `sat:synced` 云端数据拉回来了 | `pilot` | 首页、看板、错题本重画 |
| `pilot:status` 待上传条数等变了 | `pilot` | `account-status` |
| `pilot:sync` 传完一轮 | `pilot` | `account-status` |

需要等结果或只有一个接收方的，由上层把函数传进来：`I18N.onSetLang`、`Pilot.onLogin`、`Uploads.connect`。

## 常见改动

- **新加一个本地数据键**：写进 `store.js`。学生自己的数据放 `PERSONAL`，换人登录时会自动收起；放错会让下一个学生看到上一个人的记录。
- **换账号**：换人的步骤在 `pilot.js` 的 `adoptOwner`（先收好上一个人的，全部放回这个人的以后才删收起来的那份；中途关掉页面靠 `sat-swap-v1` 接着换完）。页面打开时登记自己是替谁开的（`Store.bindOwner`）；别的标签页换了账号，`store.js` 会拒绝这个旧页面再读写 `PERSONAL` 里的数据。所以学生数据一律经过 `Store`，不要直接用 `localStorage`。测试：`dev-tests/pilot/account-safety-e2e.js`。
- **学生自己填的成绩**：加和删只用 `js/data/scores.js` 的 `Scores.add` / `Scores.remove`（删除留墓碑），显示用 `Scores.live`。同步时按编号合并；考试日期、目标分、学习目标仍是较新的一份为准。
- **改统计或判分规则**：只改 `attempts.js`、`scoring.js` 或 `stats.js`。
- **新页面**：HTML 里不写内联脚本，逻辑放 `js/pages/`。
- **改了某个 js 文件**：把加载它的 HTML 里的 `?v=` 换成新的日期。

改完运行（不用安装任何东西，不到一秒）：

```
node dev-tests/arch/check-layers.js          # 检查分层、循环依赖、每个页面的加载顺序
node dev-tests/arch/check-layers.js --graph  # 打印每个文件依赖谁
```
