# AI 接手说明 · v0.4.7 进行中（2026-12-05 交接 · 第 4 批后）

> 这份文档写给**下一个接手的 AI**。上一个模型在 v0.4.7 做到第 2 批时交接；
> 第 3 批（发行说明 + 打包镜像）与**第 4 批（多页工程）**之后又更新过一遍。
> 读完这页就该知道：现在在哪、哪些已验证、下一步做什么、别踩哪些坑。
>
> 更完整的历史背景见 `docs/归档/AI-接手说明-MiniMax.md`（那份写于 v0.4.6，仍然有效，
> 讲的是项目定位、目录结构、能力矩阵）。**本文件只讲"v0.4.7 此刻的状态"，
> 两份冲突时以本文件为准。**

---

## 一、30 秒状态摘要

| 项 | 值 |
| --- | --- |
| 版本 | `version.json` = **0.4.7**（阶段文案：阶段 6 · 缺陷收口与体验打磨（开发版）） |
| 当前分支 | **alpha**（开发线）。`main` 是发布台账，见 §六 |
| 工作区 | 干净（本文档所在提交之后） |
| alpha 最新提交 | 见 `git log --oneline -5`；第 4 批 = 多页工程（`docs/参考/多页工程.md`） |
| 探针 | **73/73 通过**（新增 `probe-v047-pages` / `probe-v047-export`） |
| 单测 | `pnpm test:unit` 全绿：表格 36 + 场景逻辑 + **多页 42** + 更新脚本 12 |
| 打包 | **已完成**：`dist/BlockCanvas-0.4.7-win64.zip`（121 MB，顶层 `BlockCanvas\`，无 debug.log） |
| 网页版 | **已构建**：`dist-web/index.html` + `dist-web/BlockCanvas-0.4.7.html`（2.2 MB / 830 KB gzip） |

**一句话**：v0.4.7 的"缺陷收口"已完成（探针全绿 + 更新器根因修复 + 打包镜像），
并且**已开做新功能：多页工程（数据层 + 页栏 + 多页导出全通）**。
剩下：真机验一次更新 → 页间链接选择器 / 损坏工程入口 → 深色模式语义变量化。

---

## 二、先说结论：这版已经做完了什么

### 2.0 第 4 批：多页工程（现在一个工程能放多页 = 一个小网站）

完整设计在 **`docs/参考/多页工程.md`**（数据模型 / 三条硬约束 / 界面 / 导出 / 验证 / 改动清单）。
这里只留四条最容易踩的：

1. **单页工程的文件形状一个字节都不许变**：只有 ≥2 页、或用户改过唯一那页的名字/路径时，
   `scene.json` 才写 `pages`。否则每次保存都把根节点存两遍（体积翻倍），
   而且 `probe-projectfile` 的「读回场景一致」当场变红。
2. **容器 `schemaVersion` **不升**（仍是 2）**：`pages` 只是 `scene.json` 的可选字段，
   老程序忽略它、用 `root` 渲染首页。升成 3 只会让 `migrateProjectFile` 对每个老文件
   报"暂无升级路径"，纯噪音。
3. **`scene.root` 永远是"当前页的权威副本"**：页内编辑只改它；只在切页 / 保存 / 导出时
   用 `collectPages()` 写回页表。**要读页表就先 `collectPages()`**，别直接读 `pages[i].root`。
4. **切页会清撤销栈**（撤销不跨页，刻意如此）；**加页 / 删页 / 改名入撤销栈**（能 Ctrl+Z）。
   切页走 `tabStore.loadSceneSilently()`，所以不会误点亮"未保存"圆点。

顺带补掉一个**一直都在的老窟窿**：`appConfirm()` 的宿主组件 `<ConfirmHost />`
从来没被创建过 → 全程序十几处确认框实际弹的都是系统原生框。本批已补
（`components/ConfirmHost.tsx`），现在才是真正的程序内弹窗。

### 2.1 三条长期"红探针"全部转绿 —— 而且**都是探针自己的错**

v0.4.6 发版时留了三条"基线也失败、不阻塞发版"的遗留。v0.4.7 查清了，**没有一条是产品问题**。
（详细成因见 `docs/归档/v0.4.7-发行说明.md` §三，这里只列要点，避免你再花一遍时间）

| 探针 | 真因（别再怀疑产品） | 修法 |
| --- | --- | --- |
| `probe-touch-canvas` ③④ | ② 的合成 `pointermove` 全在一个 JS 回合派发 → `dt≈0` → 甩动速度无穷大 → 惯性 rAF 跑 2 秒+，把探针写的 `scrollTop=0` 覆盖回去 → 长按坐标落到屏幕外（`y=-1015`），按在空白处清空了选区 | 合成移动每帧 `sleep(16)`；归零前轮询等惯性停稳并断言 `scrollTop===0` |
| `probe-touch-canvas` ⑤⑥ | "空白点"取 `canvas-wrap` 右下角，实际命中情境栏 `SPAN.pt-ctx-label`（画布外）→ 手势层**正确**忽略该按下 | 新增 `findBlankPoint()`：网格扫描 + 必须无 `[data-bc-id]` |
| `probe-session-thumb` | 探针在 412px 竖屏窗口跑，`activeBreakpoint=mobile`，样式写进 `responsive.mobile`；缩略图 iframe ~1116px 按**桌面档**渲染 → mobile 覆盖不生效 | 三处 `updateStyle` 显式传 `'desktop'` |
| `probe-alt-interact` | 探针用 `.canvas` **边框盒**算中心，产品 `finishAltDrag` 用**父容器内容盒**；且 Alt 拖动有 6px 吸附 | 按产品算法取中心 + 迭代 3 次补残差（≤2px） |
| `probe-v045-docmark` | 文档页平滑滚动，固定 `sleep(1600)` 不够（差 37px） | 轮询到 `scrollTop` 两帧不动 |

**教训（务必带走）**：探针红 ≠ 产品坏。先复现、再归因，再决定改哪边。
这次五条里五条都是测试的错 —— 如果当时"按红改产品"，会把好的行为改坏。

### 2.2 更新器「能下载但不会替换、不会重启」——根因是 BOM，已修

- **真因**：生成 `apply-update.ps1` 时用普通 `writeFileSync(..., 'utf-8')`，**没有 BOM**。
  PowerShell 5.1 对无 BOM 文件按 GBK 解码，脚本里的中文把解析带偏 →
  实测 `powershell -File script.ps1` **退出码 0 却一行都没执行**。
  主进程以为脚本已拉起便 `app.exit(0)` 交锁 → 用户看到"下载完成，然后什么都没发生"。
- **改法**：新增零依赖 `src/main/updateScript.ts`：
  `buildWindowsUpdateScript(opts)` 生成文本、`writeScriptWithBom()` 强制 BOM 落盘；
  `updater.ts` 改为调用（734 → 660 行，脚本逻辑未变）。
  抽出来的原因：`updater.ts` 顶部 `import { app } from 'electron'`，单测进不去。
- **回归保护**：`tests/unit/updater-script.test.mjs`（12 项，秒级，不启 Electron）
  在临时目录造"旧版安装目录 + 解压好的新版"，**真的跑一遍脚本**，断言 BOM / 覆盖 /
  新增 / PURGE / `data` 保留 / `.update` 清理 / **自动重启**（`.cmd` 替身写 marker）/ 日志。

---

## 三、下一步做什么（按建议顺序）

### 3.1 第一件事：真机验一次自动更新（这是本版最该验的）

> 打包本身已经通了（见 §五的镜像说明），下面直接验更新链路。

本版的修复只在单测里验过"脚本能执行"。**真实链路要真机走一遍**：

1. 用 v0.4.6 的便携包（`dist\BlockCanvas-0.4.6-win64.zip`，如果还在）解压到一个目录；
2. 用 v0.4.7 的 zip 作为"新版本"，放在能被更新器下载到的地方
   （最省事：临时把它上传到自己能访问的 URL，或用本地 http 服务 + 改镜像顺序不行就直连）；
3. 用旧版点「检查更新 → 更新」，然后看：
   - `data/logs/update-YYYYMMDD.log` 里应有 `robocopy 退出码: 0-7`、`文件替换完成`、`重新启动`；
   - 程序目录里 `BlockCanvas.exe` 的版本变了；
   - 程序**自己起来了**；
   - `.update/` 目录被清掉；
   - `data/` 里的工程还在。

如果还是"不替换"，下一个怀疑对象是：**robocopy 找不到**（PATH 问题）或
**脚本被安全软件拦**。可以让脚本失败时把 `robocopy` 的 stderr 也写进日志（目前没写）。

### 3.2 第二件事：剩余待办（见 `docs/参考/待办与已知问题.md`）

| 优先级 | 项 | 说明 |
| --- | --- | --- |
| 中 | 多页的"链接到某页" | 页栏已能多页（v0.4.7 第 4 批），但页间跳转还得手写 `<a href="../about.html">`。做法见 `docs/参考/多页工程.md` 第四节末尾 |
| 中 | 损坏工程处理 | ZIP 读不出来时只报"不是有效的工程文件"。**后端 `salvageProject` 与 ProjectsCenter 卡片那条路已有**，缺的是「菜单打开 / 双击 .bcproj / 首页最近打开」几个入口 + 直接列出该工程的历史快照 |
| 大 | 深色模式插件化 | 现状是全局 CSS 变量 + 10 个文件里的 31 处 `data-bc-dark` 覆盖。设计已拆到可执行粒度：`docs/归档/v0.4.5-待实施-多页与深色插件化.md` 第一节（第 1 步纯新增、零视觉变化、风险为 0，建议从它开始） |
| 待真机 | macOS / Linux 更新分支 | `writePosixScript`（rsync/tar）逻辑有、没实测 |
| 暂缓 | 安装程序 / 三端安装脚本 | 用户明确要求暂缓 |

---

## 四、仓库规矩与硬约束（**先读这一节再动手**）

### 4.1 版本号

- 唯一来源是根目录 `version.json`（`version` + `stage`）。改完跑 `node tools/sync-version.mjs`
  同步进 `package.json`（`bcStage`）；`pnpm build` 的 prebuild 会自动跑一次。
- **不要擅自改版本号**。当前是用户拍板的 **0.4.7**。

### 4.2 分支

- `alpha` = 开发线，**每轮提交都在这**。动手/提交前先 `git branch --show-current`
  （用户会用 GitHub Desktop 切分支，曾误切 main）。
- `main` = 发布台账，**一个小版本一条 commit**，只放"大版本提交"。
  v0.4.6 时已把 main 重写成干净账本（9 条：v0.3.0 → v0.4.6），
  当时删掉了一条非版本提交 `459eab6`（build: 打包产物清掉 debug.log 残留），
  它只是 `build-exe.ps1` 里 4 行改动，内容早已在 alpha 里。
- **`origin/main` 仍指向被删掉的旧提交**，所以：
  - 推送 main 必须 `git push --force-with-lease origin main`；
  - GitHub Desktop 的 `git pull` 会把旧提交合并回来并制造 `build-exe.ps1` 冲突
    （交接时刚发生过一次，用 `git merge --abort` 处理即可 —— 本地版本是外来版本的超集）。
- **AI 不擅自合并 / push / tag**。
- 备份分支：`backup/main-before-v046`（重写 main 前的状态，确认不需要后可删）。
- 还有两个历史 stash **没动过**，别擅自 drop：
  `stash@{0}`＝`On alpha: tmp-bisect`（5 个源文件的二分残留）、
  `stash@{1}`＝`On main: !!GitHub_Desktop<main>`（6 张生成截图）。

### 4.3 生成物不入库

- 规矩写在两处：`.gitignore` + `.git/info/exclude`（后者对**所有分支**生效）。
- 体检：`pnpm git:doctor` / `node tools/git-ignore-doctor.mjs --fix`。
- `tests/e2e/shots*/`、`report*.txt`、`dist/`、`dist-web/`、`*.log` 都不入库。

### 4.4 编码陷阱（这版就栽在这上面）

- **所有 `.ps1` 必须 UTF-8 带 BOM**（PS 5.1 否则按 GBK 解码）。
  `build-exe.ps1` 用的是 `write` 工具改，改完要用字节确认 BOM 还在：
  `$b=[IO.File]::ReadAllBytes($p); "{0:X2} {1:X2} {2:X2}" -f $b[0],$b[1],$b[2]` 应为 `EF BB BF`。
- **更新的替换脚本也必须带 BOM** —— 这是 v0.4.7 修的核心 bug，用
  `writeScriptWithBom()` 落盘，别改回 `writeFileSync`。
- `docs/开发历程.md` 是 **CRLF**、时间倒序。
- PowerShell 对中文/引号很敏感：**别用 `pwsh -Command` 内联长中文或 here-string**，
  写成一次性 `.mjs` 脚本更稳（本版所有批量改动都是这么做的）。
  用 `node -e` 时也不要内联中文。
- **绝对不要用 `Get-Content -Raw` + `-replace` + `Set-Content` 改源码**（第 7 批真踩了）：
  这条链路会按系统 ANSI 解码、把整份中文变成乱码，还会把部分多字节字符截断
  （表现是 TS 报一串 `',' expected`）。改源码一律用 `edit` 工具；
  真要批量改，写 `.mjs` 用 `fs.readFileSync/writeFileSync` + `'utf8'`。
- 用 node 改 **CRLF 文件**（如 `docs/开发历程.md`）时注意别把 `\r\n` 变成 `\r\r\n`：
  只对**新插入的片段**做 `\r?\n → \r\n`，不要对拼好的全文再 replace 一遍。
  改完用 `(s.match(/\r\r\n/g)||[]).length === 0` 自检。

### 4.4b 界面文案不许写 Markdown

用户明确要求：程序界面里的说明文案不要出现 `**加粗**` 之类 —— 程序不渲染，会原样显示星号。
要强调就用 `<b>` 或中文引号「」。帮助气泡（`HelpButton`）里的 `content` 同样算界面文案。

### 4.4c 浮层一律 Portal 到 body（第 8 批踩了两次）

从**被裁切 / 带独立层叠上下文的容器**里点出来的全屏浮层（素材预览、单→多弹层），
如果直接渲染在原地：

- `position: fixed` 会因为祖先的 `transform`/`filter` 退化成"相对祖先"，
  表现是"弹窗只有左半边露在画布上、右半边被属性面板盖住"；
- 从滚动容器（`.asset-gallery`）里插入 fixed 元素还会触发**滚动锚定**，
  容器立刻抛一次 `scroll` —— 如果菜单有"滚动就关"的逻辑，它会被自己关掉。

规矩：全屏浮层 / 右键菜单都用 `createPortal(..., document.body)`；
右键菜单的"点别处关闭"必须用 **capture** 且**判断目标在不在菜单里**
（capture 比 React 的 onClick 早，无条件关会让菜单项在 click 前消失）。

### 4.5 测试

```bash
pnpm typecheck      # 必须零错误
pnpm test:unit      # 表格 36 + 场景逻辑 + 多页 42 + 整站备份 55 + 更新脚本 18
node tests/e2e/run-probes.mjs          # 全量 75，约 17~20 分钟
node tests/e2e/run-probes.mjs <filter> # 只跑名字含 filter 的
```

- 探针清单在 `tests/e2e/run-probes.mjs` 的 `PROBES` 数组，**加新探针要登记进去**。
- 整站备份：`probe-v047-backup`（桌面端 58 条）、`probe-web`（含网页端 49 条）。
  主进程留了 `BC_AUTO_BACKUP_PATH` / `BC_AUTO_BACKUP_OPEN` 两个自动化出口（与 `BC_AUTO_EXPORT_PATH` 同一套约定）。
- 素材库 + 多页标识：`probe-v047-assets`（27 条）。素材靠"启动前往 `data/cache/assets` 塞几十张小 PNG"来预置。
- **跑探针别用 `| Select-Object -First N` 截断输出**：node 会被提前杀掉、Electron 变孤儿进程占住 IndexedDB，
  下一次运行整个 App 会卡在 `.app.bc-booting`（看起来像"新建工程进不去编辑器"）。要落日志就读文件。
- 跑之前先清残留 Electron（单实例锁会让新实例直接退出）：
  `Get-Process electron | Where-Object { $_.Path -like '*BlockCanvas\node_modules*' } | ForEach-Object { $_.Kill() }`
  ——**只杀这个路径下的**，别动用户自己的程序。
- 探针全量跑时偶有"单跑绿、全量红"的时序抖动，先单跑复核。

---

## 五、交接时的那一刻，仓库里到底是什么样

```
alpha HEAD = v0.4.7 第 4 批：多页工程（页表 + 页栏 + 逐页导出）+ 顺手补上 ConfirmHost
             709fe08  v0.4.7 第 3 批：v0.4.7 发行说明 + AI 接手说明 + 打包镜像修复
             9d46086  v0.4.7 第 2 批：修好"更新能下载但不会替换、不会重启"——根因是脚本缺 UTF-8 BOM
             0fb92cd  v0.4.7 第 1 批：版本号推进 + 三条"历史红"探针全部转绿（全是探针缺陷）
             2d66557  v0.4.6 第 48 批：图片比例 / 边框可见 / 属性卡片删不掉 + 宣传页工程生成器
```

工作区**干净**，上面的文档（`docs/归档/AI-接手说明-v0.4.7.md` / `docs/归档/v0.4.7-发行说明.md` /
`docs/参考/待办与已知问题.md` / `docs/参考/多页工程.md`）都已随第 4 批提交入库。

提交信息风格（照这个写）：

```
v0.4.7 第 N 批：<一句话说清改了什么>
```

正文用中文，列"根因 / 改法 / 回归保护 / 验证"。

> ⚠ 提交信息**不要写 BOM**：`Out-File -Encoding utf8` 在 PS 5.1 下会带 BOM，
> 用它 `git commit -F` 会让提交标题开头出现一个不可见字符（本批踩过，已 amend 修掉）。
> 要写中文多行提交信息，用 `write` 工具先落一个文件再 `git commit -F`，然后删掉那个文件。

---

## 六、产物位置

| 产物 | 路径 | 状态 |
| --- | --- | --- |
| 桌面便携包 | `dist/BlockCanvas-0.4.7-win64.zip` | **第 3 批产物**（121 MB，116 条目，无 debug.log）。**解压后第一层直接是 `BlockCanvas.exe`**（v0.4.7 第 5 批去掉了 `BlockCanvas\` 那层壳），但**不含第 4/5 批改动** —— 要出新包得重跑 `build-exe.ps1` |
| 桌面旧版包 | `dist/BlockCanvas-0.4.6-win64.zip` | 121 MB，v0.4.6 的最终产物（真机验更新时拿它当"旧版"） |
| 网页单文件 | `dist-web/index.html` + `dist-web/BlockCanvas-0.4.7.html` | **已按第 4 批重新构建**（2.2 MB / 835 KB gzip） |
| 宣传页工程 | `data/projects/BlockCanvas 宣传页.bcproj` | v0.4.6 交付，133 元素、导出 0 行内样式 |
| 更新日志 | `data/logs/update-YYYYMMDD.log` | 验更新时看这里 |

### 打包踩的坑（已修，别重踩）

`build-exe.ps1` 在 `[3/5] electron-builder` 曾失败：

```
⨯ Timeout awaiting 'request' for 600000ms
```

原因不是代码，而是 **electron-builder 的工具缓存（`winCodeSign`）丢了**，
它要去 GitHub 下载，本机直连超时 10 分钟。修法：在 `build-exe.ps1` 里给
`ELECTRON_BUILDER_BINARIES_MIRROR` 设成 npmmirror 镜像（已加，且不覆盖用户手动设置）。
镜像实测可达：

```
https://npmmirror.com/mirrors/electron-builder-binaries/
```

打包产物自检（每次都做，10 秒）：

```powershell
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z=[System.IO.Compression.ZipFile]::OpenRead((Resolve-Path 'dist\BlockCanvas-0.4.7-win64.zip'))
$names=$z.Entries | ForEach-Object { $_.FullName }; $z.Dispose()
"条目: $($names.Count)"                                    # ≈116
"第一层: " + (($names | ForEach-Object { ($_ -split '\\')[0] } | Select-Object -Unique) -join ',')  # 应是 BlockCanvas.exe / resources / data…（**没有外层 BlockCanvas 文件夹**）
"debug.log: " + (($names | Where-Object { $_ -like '*debug.log' }).Count)          # 必须 0
```

---

## 七、项目里已经踩过的坑（改了会立刻复发的，别碰）

这一节只列**最容易复发**的，完整清单在 `docs/归档/AI-接手说明-MiniMax.md` 和项目记忆里。

- **`<img>` 默认 `display: inline`**：判断"行内碎片"不能只看 `display==='inline'`，
  必须 `getClientRects().length > 1` 且排除替换元素，否则**选中图片没有橙框也不闪**（v0.4.7 修过）。
- **`border-style` 初始值是 `none`**：只写 `border-*-width` 浏览器不画。
  `simplifyStyle()` 里已有兜底（有宽度没样式就补 `solid`），别删。
- **删属性卡片要清"断点层"**：`removeVisibleProp` 只清 `node.style` 不够，
  值可能写在 `responsive.tablet/mobile`，否则**行会立刻回来**（表现为"删不掉"）。
- **图片空 src 没有内在尺寸**：默认给 `minHeight` 当占位；一旦解码成功要写真实 `height`
  **并清掉占位 `minHeight`**，否则 16:9 的图被 120px 兜住会变形 6%。
- **`.pos-edges` 是两列网格**：`relative`/`sticky` 只有一行输入，需要 `grid-column: 1 / -1`。
- **CSS `overflow` 两轴会退化**；Chromium 下 `scrollbar-width` 非 auto 会忽略 `::-webkit-scrollbar`。
- **工具栏横向滚动区里的 `position:absolute` 弹层会被裁切** → 一律 Portal 到 body + fixed。
- **zustand 选择器必须返回稳定值**（`(s)=>({a,b})` 会无限重渲染白屏），分开取。
- **`useMemo(...,[])` 里别闭包 state**，可用性一律 `useScene.getState()` 现取。
- **robocopy 判"文件没变"用「大小 + 秒级时间戳」**：写测试数据时新旧内容要长度不同。
- **多页工程：`scene.root` 只是"当前页的权威副本"**，`scene.pages[i].root` 在编辑期间是过期的。
  要读页表**先 `collectPages(scene)`**，否则你拿到的是切页那一刻的旧树。
- **单页工程的 scene.json 不许出现 `pages` 字段**：这是"文件形状一个字节都不变"的红线，
  `toStoredScene()` 负责剥掉；绕过它手写 `pages` 会让 `probe-projectfile` 的往返断言变红。
- **帮助中心"落点标黄"会被重建 innerHTML 冲掉**：开发态打开帮助中心会异步读三份文档的
  磁盘版 → `mdMap` 变 → `html` 变 → `innerHTML` 重建 → 60ms 后打的 `.bc-doc-hit` 连同滚动
  一起没了（文档越大越容易命中，开发历程 5000 行必中）。已在 `[query, html]` effect 里
  用 `lastJump`（2.5 秒内、且 html 真的换了）补标；**任何新增的重建路径都要走这同一套补标**。
- **`appConfirm` 现在真的有宿主了**（`components/ConfirmHost.tsx`，v0.4.7 第 4 批补的）。
  以前它一直兜底成系统原生 `window.confirm` —— 别再按"弹的是系统框"去写探针
  （系统框要靠 playwright 的 `dialog` 事件点掉，程序内弹窗是 DOM：`.bc-confirm` + `.bc-confirm-btn`）。
- **竖屏（`data-shell="stack"`）的"正好铺满一屏"断言要算上页栏**：
  `wrap + pageBar + bar1 + bar2 === appH`。加一行栏体忘了改这条，会稳定差那一行的高度。

---

## 八、给下一个 AI 的一句话

这是一个**用户对"看起来能用但手感不对"极其敏感**的项目。他的验收方式是
**自己上手点**，所以：能用硬指标（探针断言、尺寸数值、截图）证明的，就别只用文字说"改好了"；
声称修好之前，先跑一遍对应的探针或单测；红了先怀疑测试，再怀疑产品。
