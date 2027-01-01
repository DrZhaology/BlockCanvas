# BlockCanvas · HTML 逆向与插件入口：现状与优先级

> 分析日期：2027-01-01。只读分析对象为仓库 `E:\Develop\BlockCanvas` 的源码、文档与测试；本文件是唯一写入产物，没有改动任何源码。
>
> **代码基线**：HEAD `fe18e38`（「选中框呼吸放慢到 2s / 纯橙色大三角箭头 / 隐藏淡出 / 入场动画改只淡入」）+ **分析进行时工作区里尚未提交的改动**：`src/renderer/components/canvas/ImportedRuntime.tsx`、`src/renderer/components/canvas/CanvasSelFrames.tsx`、`src/renderer/styles/63-v047-import.css`、`tests/e2e/probe-v047-finish.mjs`、`docs/需求清单-第23批-多页预览与素材精简.md`（该文档 §14 记录「第四轮反馈」：4px 边框、`bcSelEnter` 淡入、64px「↑」字符箭头、6px 边缘光晕）。同期 `README.md` / `README.en.md` 也在被并行修改，与本报告无关。工作区仍在被并行编辑，本报告读的是 2027-01-01 15:00 左右的状态；行号会随提交漂移，**函数名/常量名是更稳的锚点**。
>
> **验证口径**：现场复跑 `node tests/unit/html-import-url.test.mjs`（30/30）、`node tests/unit/inline-style.test.mjs`（27/27）；未重跑 electron 探针（全量一轮很长且有并发改动）。文中 e2e 通过数来自 `docs/需求清单-第23批-多页预览与素材精简.md` 的实施记录与探针源码断言，不等同于本次现场结果。

---

## 0. 结论摘要（给决策用）

1. **HTML 导入已过了「能不能导入」阶段**：C 模式（保留原样式表）+ `iframe srcdoc` 页面级运行时 + 方案 R 零复制素材。Vite 风格静态产物（根相对 `assets`、`<base href="/">`、module import、`new URL(..., import.meta.url)`、`fetch` JSON 里的图片路径）有专门探针覆盖（`probe-v047-import-url`，文档记录 24/24）。
2. **HTML 导入的最大缺口是「可编辑范围」，不是读取**：只有映射进 `SceneElement` 的常见标签能选中/编辑；SVG / Canvas / WebGL / 自定义元素、带未知属性（`data-*`、`aria-*`、`target`、`loading`…）的元素、混合内容整块成为 `type:'html'` 原始块；而原始块**没有 `data-bc-id`**（`exporter.ts` 的 `buildAttrsString` 只在 `node.type !== 'html'` 时输出；`ImportedRuntime.tsx` 与 `IMPORT_BRIDGE_SCRIPT` 只识别 `[data-bc-id]`）。结果是这些内容在编辑器里既不能点选也不能改，只能原样导出。文档写的「整块保留」没错，但很容易被读成「可编辑」。
3. **第二个缺口是性能模型**：每次编辑都整页重算 `exportHTML`（`ImportedRuntime` 的 `useMemo(exportHTML(...))` 依赖 `root / importedDoc / globalCss / quickCss / tokens / bodyExtra / viewportHeight`）再 morph 进 iframe。已经「不重载、不重跑脚本」，但序列化+解析是 O(整页)；且补丁只同步 `<head>` 里的 `<style>`，head 的其它节点（`<base>`/`<meta>` 等）不在同步范围（`importedMorph.ts` 的 `applyImportedPatch` 与桥接的 `morphDoc` 均如此）。
4. **第三个缺口是站点根假设**：本地导入的站点根固定为「所选 HTML 所在目录」。选 `pages/about.html` 时根相对 `/assets/...` 会去找 `pages/assets/...`（`docs/HTML逆向导入-兼容性与方案.md` §12.4 已承认）；运行时 `fetch('/api/...')` 在 srcdoc / `file://` 下也不可靠。这类页面必须导出后由本地服务器托管。
5. **素材侧三条承诺（零复制、源缺失自愈、冻结到项目）代码都已在**：`main/assetRegistry.ts`、`main/projectPack.ts`，`probe-v047-finish` 的 ③/④ 有覆盖。代价是新的依赖：`url` 源每次按需联网（60s 内存缓存；`assetSourceStatus` 对 `url` 恒返回 `ok:true`，不检测在线）、`html-inline` 源依赖原 HTML/CSS 文件仍在原地、`file` 源依赖原路径或按 hash 找回；**不冻结就换机/删源即丢**；旧 `.bcproj` 仍按内嵌模式读、不自动迁移。零复制是「省空间 + 可自愈」，不是「自包含」。
6. **一个需优先实机确认的疑点（P0 确认项）**：`siteExport` → `siteWriter` 这条路会去掉导入时补的 `<base href="file:///…">` 并把 `bc-img://` 重写成相对路径（`siteWriter.ts` 有明确逻辑）；而单页预览（`Toolbar.tsx` 的 `previewNow` → `exportHTML` → `preview:open`）是把 HTML 原样写进 `data/tmp/preview` 交给系统浏览器，桌面端 `preview:open`（`src/main/ipc/system.ts`）**没有**素材重写（只有网页版 adapter 的 `previewOpen` 会 `inlineAssetRefs`）。因此含 `bc-img://asset` 的导入项目走单页预览很可能断图。按代码判断成立，本次未实测。
7. **插件侧只有 T0 内容贡献点**：`element / property / export / command / css / hostApi` 六项（`PLUGIN_PERMISSIONS`，`PLUGIN_API_VERSION='1'`）。`docs/插件生态-高度可控方案.md` 里的 T1 场景读写、T2 UI slots、T3 事件、T4 存储、T5 宿主服务、T6 管线**全部未实现**；没有隔离（`new Function('Bc', source)` 同上下文），门禁只是「少给参数」，只防误用，不是安全边界。
8. **现有 T0 里还有未接线/半成品**：`registerExportHook` 的 `pre` 从未被调用（`exportHTML` 只调 `applyExportPostHooks`，`applyExportPreHooks` 在 `src` 里没有调用点）；`registerElement` 注册的只是一颗「插 `<type>` 标签的按钮」（`ElementPanel` 直接 `insertElement(it.type as ElementType)`，走 `createElement` 默认样式，没有插件自定义渲染/默认属性/行为）；`hostApi` 的注释写「只读子集」，实际 `api: window.bc` 是**完整预加载桥**，而插件的 `new Function` 本就可以摸 `window`（内置 dark-mode 插件就直接用了 `window.bc.setNativeTheme`）。
9. **插件生命周期有真 bug**：`refreshPlugins()` 只 `stop` 旧插件并清 `plg.*` 工具栏项，**不清** `pluginElements / pluginProperties / exportHooks` → 禁用插件后其元素按钮、属性、导出钩子仍留在宿主里，重新启用会再 push 一份（重复）。另外设置里实际使用的扩展中心（`Settings.tsx` 的 `EmbeddedExtensionsSection`）4 个导入按钮导入成功后**没有**派发 `bc:plugins-changed`（只有启停/删除派发），所以「导入后立即生效」在当前 UI 下不成立，需重启或拨一次开关。`ExtensionManager.tsx`（整页版）是**未挂载的死代码**（仓库里除自身外无引用）。
10. **文档漂移明显**：`docs/扩展规范.md`、`docs/使用手册.md` §12、`docs/功能规划.md`（「渲染进程沙箱 / 不做主进程 IO/网络」）与代码不符；`docs/需求清单-第23批-多页预览与素材精简.md` §3.2 的 HTML 矩阵是第 7 轮时点写的，§10–14 才是当前状态。建议先做「事实对齐」（P0），再谈开放 API（P1）。

---

## 1. 基线事实速查

| 项 | 事实 | 依据 |
| --- | --- | --- |
| 最近提交 | `4d7fa0e`（第 23 批第一批）→ `7f85dcf`（收尾）→ `cac7bad`（第二轮修复）→ `fe18e38`（第三轮视觉）；工作区另有第四轮视觉改动未提交 | `git log`；`docs/需求清单-第23批…` §10–14 |
| e2e 相关探针 | `probe-v047-import`、`probe-v047-import-url`、`probe-v047-multi-preview`、`probe-v047-finish`、`probe-plugin-perms`、`probe-v045-extdir` 均在 `tests/e2e/run-probes.mjs` 注册（清单约 96 条） | `tests/e2e/run-probes.mjs` |
| 单测入口 | `pnpm test:unit` 串跑 9 个文件，含 `html-import-url`、`inline-style`；`codec-probe` 仍是孤儿（依赖 `out/main/codecProbe.js`） | `package.json` |
| 本次复跑 | `html-import-url` 30/30、`inline-style` 27/27 通过 | 现场命令 |

---

## 2. HTML 逆向导入

### 2.1 入口与管线（按调用顺序）

1. **入口**：标题栏「功能」→「导入 HTML」（`TitleBar.tsx` 的 `featureGroup` 里始终加入 `importHtml`）→ `ImportHtmlDialog.tsx` 的 `pickAndImport()`。
2. **选文件**：`window.bc.pickHtmlFile()` → 主进程 `html:pick`（`src/main/ipc/htmlImport.ts`）：单个 `html/htm/xhtml`，≤24MB，BOM/`<meta charset>`/`content-type` 嗅探解码，返回 `html/path/name/baseUrl`（`pathToFileURL` 已编码）。之后的外部资源都走 `html:fetch-resource`（25s 超时；`file:` 直读，http(s) 用 `net.fetch`；文本上限 24MB / 二进制 96MB）。导入只存在于桌面端：`pickHtmlFile` 等只在 preload/global.d.ts 里，`src/adapter/browser.ts` 没有实现。
3. **管线**：`importHtmlToScene()`（`src/renderer/lib/htmlImport.ts`）用 `DOMParser` 解析，再按顺序：外链 CSS 读取内联（`processCss` 递归 `@import` 深度<4、`url()` 读字节改 `bc-img://asset/<sha1>.<ext>`）→ 原有 `<style>` 同样处理 → 外链 `<script src>` 内联（去 `integrity/crossorigin/referrerpolicy`）→ module/内联脚本/importmap 依赖内联（`rewriteModuleSpecifiers`：`from`、`import "x"`、`import("x")`、`new URL("…", import.meta.url)`）→ 普通脚本字符串字面量资源追踪（`rewriteJsAssetLiterals` + `jsAssetMap`）→ HTML 资源属性（`img/src`、`srcset`、`video/audio src`、`poster`、`track`、`object data`、`embed src`、SVG `<image>`、`link rel=icon`、行内 style 的 `url()`；`iframe src` 只做解析不改写）→ 去掉 CSP/refresh 的 meta、处理 `<base>`（回写绝对地址，缺失则补一个）→ `collectImportedStyleRules` 收集原样式表。
4. **树映射**：`mapEl()` 把 `MAP_TAGS` 里且属性全部落在 `SAFE_ATTRS` 的标签映射成 `SceneElement`；`h1..h6/p/strong/em/mark/small/code/del/sup/sub/span/a/button/label` 这些文字类标签只要含元素子节点就整块 raw；有文本也有元素子节点的混合内容整块 raw；`input/textarea` 带 `value` 或非常规 `type` 的整块 raw；其余（SVG/Canvas/自定义元素/`<select>`/body 里的 `<script>/<style>` 等）整块 raw（`type:'html'`, `attrs.rawHtml`）。可编辑元素保留 `className/id`，原行内 style 用 `parseInlineStyleToScene` 解析进 `node.style`、模型表达不了的进 `attrs.rawStyle`，并打 `attrs.keepInline='1'` 和 `importedStyle` 只读基线。
5. **素材与结果**：每个素材按 sha1 命名，记录来源类别（`file / html-inline / url`）；默认零复制，导入时不写全局 `cache/assets`、不进全局库；结果 `scene.assetMode='ref'`、`embeddedAssets = projectAssets = assetEntries`、`importedDoc`（title/lang/htmlAttrs/bodyAttrs/headHtml/scripts/jsAssetMap/统计）；注册源用 `window.bc.registerAssetSources`（失败不影响导入，App 的 sweep 会再注册）。
6. **完成后**：`tabStore.newTab(name, scene)` + `markActiveTabDirty(true)`，只提示「按 Ctrl+S 保存为项目」；**不自动 saveProject、不进项目库**（`probe-v047-import` ③b 断言）。

### 2.2 画布运行时与导出层

- **渲染**：`Canvas.tsx` 在 `scene.importedDoc` 存在时整体换成 `ImportedRuntime`（不再渲染 `CanvasNode` 树，也不挂普通画布的 `CanvasSelFrames`）。`ImportedRuntime` 用 `srcDoc = exportHTML({...scene, selectedId:null, selectedIds:[]}, {title}, {bridge:true}).html` 放进 iframe；iframe 尺寸=画布可用区，页面内部自己滚（`.canvas-wrap.is-imported-wrap` 隐藏外层滚动）。
- **沙箱**：脚本开 `SANDBOX_RUN = allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-presentation`（无 `allow-same-origin`）；脚本关 `SANDBOX_OFF = allow-same-origin allow-forms allow-popups allow-modals`。脚本开关是 `src/renderer/lib/runScripts.ts` 的模块级状态（localStorage `bc-run-scripts`，默认开）。切换开关会因 sandbox 变化**重载一次** iframe。
- **脚本默认运行**：`IMPORT_RUNTIME_PRELUDE`（`exporter.ts`）提供内存版 `localStorage/sessionStorage` 并把报错通过 postMessage 回报，父窗口聚合成「脚本提示 N」。
- **桥接**：`IMPORT_BRIDGE_SCRIPT`（`exporter.ts`，仅 `bridge:true` 时注入）：点击最近的 `[data-bc-id]` 回报 `select`（带 Alt 时父层选父级）、mousedown 拦截、contextmenu 拦截、Alt/Esc 键盘转发、`ready`、rect 上报（ResizeObserver + scroll/resize）、`select/config/scrollTo/patch` 消息处理、`patch` 内执行 `morphDoc`（与 `importedMorph.ts` 算法一致）；导出的 `<head>` 还会按需注入 `data-bc-asset-runtime`（`importAssetRuntimeScript`，按 `jsAssetMap` 改 `img/media/source.src`、`setAttribute(src/href/poster)`、`fetch`、`XHR.open`）。
- **原地 patch**：首次与换项目才重设 `srcDoc`；之后 scene 变化 → 重算 `html` → 脚本开时 postMessage `patch`，脚本关时父窗口 `applyImportedPatch(doc, html)` 直接改 `contentDocument`；不重载 iframe。`applyImportedPatch` 只同步 head 里的 `<style>`（数量不同则整批替换，否则逐条比 `textContent`/`media`），然后 `syncAttrs(body)` + `morphChildren`。
- **导出**：`exportHTML` 的最终输出 = 自动样式块 + 原 `headHtml`（已内联 CSS/JS、改写资源）+ 原 `html/body` 属性 + body 树；`preserveText` 避免把导入文本的换行全变成 `<br>`。站点导出 `siteExport.exportSiteFolder` → 主进程 `siteWriter` 负责去 `<base>`、把 HTML 文本里的 `bc-img://(asset|file)/…` 改成相对路径并按目录落素材、写 `.bc-site.json` 清单。

### 2.3 能力矩阵（能做 / 部分 / 未做）

| 维度 | 能做（稳） | 部分做到 | 未做 / 边界 |
| --- | --- | --- | --- |
| 入口 / 项目形态 | 「功能 → 导入 HTML」；单个 `.html` 导入成新会话标签；不自动保存；桌面端；编码嗅探（UTF-8/UTF-16 BOM、`<meta charset>`、GBK 等） | 单文件；单页 | 多 HTML 站点导入（方案 P6）；网页版；无声明非 UTF-8 的 HTML 需另存 |
| 路径解析 | 站点根=HTML 所在目录；`/assets/…`、`./`、`../`、`<base href="/">` 回写为绝对地址；`//cdn`→https；中文/空格/`#`/`?` 不二次编码（`src/shared/htmlImportUrl.ts` 的 `normalizeImportBaseUrl / siteRootOf / resolveImportRef`） | 仅当 HTML 位于站点根时根相对路径正确 | 子目录页（`pages/about.html`）的根相对会错；运行时 `fetch('/api/…')` 受 srcdoc/file 限制；`<base>` 指向外层会被补成 `file:///` |
| HTML 结构 | 常见块/行内/表单/表格标签映射为 `SceneElement`，保留 class/id、行内 style；`html/body` 属性保留；`text` 保留 | 仅 `SAFE_ATTRS`（class id style src alt href placeholder type colspan rowspan scope value）；`TEXT_ONLY_MAP` 标签含子元素、混合内容、`input value` 等 → 整块 raw | 带 `data-*`/`aria-*`/`target`/`loading`/`width`/`height` 等属性任一 → 整块 raw；SVG/Canvas/WebGL/自定义元素/`<select>`/body 内 `<script>/<style>` → 原始块；原始块不可选中/不可编辑（见 I1）；不能编辑块内元素 |
| CSS 读取 | 外链 CSS 内联（含 data:）；`@import` 递归（<4 层）；`url()` 读字节→`bc-img://asset/<hash>.<ext>` 并登记源；行内 `<style>`、行内 style 的 url 同样处理；`@media`/变量/伪类/动画保留；移除 CSP/refresh meta、modulepreload/preload/prefetch/preconnect/dns-prefetch | `@import` 只粗保留 media（layer/supports 丢）；只识别 `url()`（`image-set()` 等漏） | `@import` >4 层；`<link rel=manifest>` 等；sourceMappingURL；`@font-face local()` 不管 |
| CSS 可视化 | 行内 style 解析进 `node.style`（简写展开）；原样式表命中规则成为 `importedStyle` 只读基线（`collectImportedStyleRules` / `computeImportedBaseline`）；改动写 `node.style` 作行内覆盖，`keepInline` 不生成类规则；原 CSS 的 `@media`/伪类继续生效（import-url 断言 480px 下标题仍变红） | 基线只收直接命中的普通规则（无继承/`@media`/`@container`/伪类/伪元素/状态）；`!important` 不进基线；删除基线只从面板移显示、不改原 CSS（`removeVisibleProp` 会去基线项，原 CSS 仍生效） | 不能直接编辑原样式表规则；改 class/结构后原 CSS 可能失配；文字渐变可视化只认部分语法（conic/多背景 第 23 批已部分支持，var/calc/前缀不识别） |
| JS 读取 | `<script src>` 内联；内联/JSON-LD/importmap 保留；`type=module` 相对/根相对/绝对 import、动态 `import("…")` 递归转 `data:` URL；importmap 映射模块内联；`new URL("…", import.meta.url)` 静态资产转 data: URL；普通脚本/module 字符串字面量资源路径改写为 `bc-img` | 正则扫描 specifier/字面量：注释或字符串里的同名文本可能被误改/误报；`export * from` 非 `from` 形式可能漏 | 模板字符串/拼接动态 import；`import.meta.glob`；Worker（`new Worker(url)`）；Service Worker；module 内 fetch/XHR；CSS-in-JS 等动态资源（运行时桥只覆盖部分） |
| JS 资源追踪（第 23 批 #5） | 导入时扫脚本字符串字面量（≤400/500 字符、扩展名白名单）与 `fetch('*.json')` 里的本地资源，登记素材并写 `jsAssetMap`；导出/画布/预览注入 `data-bc-asset-runtime`，patch `src` setter、`setAttribute(src/href/poster)`、`fetch`、`XHR.open`；siteWriter 导出时把 HTML 文本里的 bc-img 改成相对路径 | 只映射字面量/JSON 内的字符串；只收 `file:` 源、按扩展名猜；映射键为原字符串与绝对 URL；运行时桥是 monkey-patch | 任意拼接 URL 的静态全追踪（方案文档明确不承诺）；Worker/WebGL 纹理/CSS-in-JS/`new Image()` 之外的加载器；Service Worker 绕过的请求；Canvas/WebGL 每帧内容 |
| JS 运行 / 沙箱 | 脚本开：opaque-origin iframe（无 `allow-same-origin`）+ 内存 storage 垫片 + 错误聚合；简单 DOM/Canvas 2D/模块可跑；工具栏开关；预览/导出不受开关影响 | 开关切换会重载一次 iframe；脚本关时 sandbox 含 `allow-same-origin`（父窗口直接读 contentDocument） | 依赖真实 origin/cookie/HttpOnly、Service Worker、SharedArrayBuffer、部分跨域、第三方登录/支付 SDK 的脚本；opaque origin 下部分库失败；关脚本后需要 JS 才能生成的 DOM 不存在 |
| 运行时原地 patch | 首次外只 patch；脚本开走桥接 `morphDoc`，脚本关由父窗口 `applyImportedPatch`；按 `data-bc-id` 键匹配、无键按 outerHTML/文本全等；不重载、脚本不重跑、滚动与 JS 状态保留（import-url 断言 boot=1） | 每次编辑整页重算 `exportHTML` 再 morph；morph 只同步 head 的 `<style>`，其它 head 节点不同步；text 节点全等匹配；原始块内部无键 | 增量 diff / 差量 postMessage（未做，需求清单 §11 已列待办）；head 其它节点同步；脚本关 patch 路径无专门探针（见盲区） |
| 画布选中 / 浮层（当前工作区） | 父层 `.bc-sel-overlay`（4px 橙 `#f97316` + 内白线）+ `.bc-sel-halo` 大光晕；`bcSelEnter` 淡入（.65s/.8s）后 2s 呼吸；自动隐藏：进入元素隐藏、外扩 50px 恢复、armed 待命（刚选中不隐藏）、隐藏期间 mousedown 不复活、父层 `.bc-sel-fade` .3s 淡出；越界箭头为 64px 纯橙「↑」字符（56px 字号、按方向 rotate，点击 `scrollIntoView`）+ 同侧 6px 橙边光晕；Alt/Esc 键盘转发、Alt+点击选父级；脚本开由桥接上报 rect（RO + scroll/resize） | 设置项 `bc-import-sel-autohide`（默认开）；脚本关由父窗口量并在 scroll/resize/选中变化时重测（编辑后 30ms 重测）；脚本开仅在选中/滚动/resize/RO 时上报 | 原始块不能选中（I1）；iframe 内页面 JS 自己改 DOM 时脚本关模式不会自动重测；没有悬停命中高亮（只有选中框） |
| 素材（零复制 / 自愈 / 冻结） | 导入只为素材算 sha1 并记录源（`file/html-inline/url`），不写全局 cache、不进全局库；`assetMode='ref'`、`embeddedAssets/projectAssets` 粘性；`registerAssetSources` 注册到主进程内存表；协议按源解析（file 读原路径；html-inline 从原 HTML/CSS 按 hash 重提取 data:；url 按需 `net.fetch` 60s 内存缓存）；`tryHealSource` 按 hash 搜原目录/工程目录/上次导出目录（限深 3/4、≤1400 文件、1.5s 节流）；同目录 `fs.watch` 160ms 重试；`assetsOnlyKeptInDir` 阻止删掉最后一份导出副本；「冻结到项目」写进 `.bcproj`（`projectPack.collectFrozenAssets` 只收 frozen），ref 工程保存不嵌素材字节、打开后从容器读 | `html-inline` 源要求原文件仍在；`url` 源离线即缺（`assetSourceStatus` 仍 `ok:true`）；`global` 源不参与 heal；registry 仅内存、重启靠重新注册；跨目录移动只靠触发式搜索（打开工程/查状态/协议取图）；旧全局缓存是 `legacy` 记录，需重新从源添加才升级 | 旧 `.bcproj` / 旧全局缓存自动迁移（未做）；html-inline / url 源的显式冻结未单测；registry 持久化 |
| 预览 / 导出 | 统一 `exportHTML`；站点导出 `siteExport.exportSiteFolder` → `siteWriter` 去 `<base>`、重写 `bc-img://(asset|file)/…` 为相对路径、按 `site.dirs` 落素材、写 `.bc-site.json`；多页预览只读已导出目录（127.0.0.1:4173 起、+1、Range、防穿越）；单页预览保持旧临时 HTML 逻辑 | 单页预览对导入项目的 `bc-img://`/`file:` base 是否处理需实机确认（见 0-6）；导入页的导出/预览无专门探针 | 多页站点导入；浏览器直接 `file://` 打开导出目录时的根相对 fetch；单页预览不显示脚本错误提示 |
| 性能 | 小/中静态页可用；`updateStyle` 改浅层结构复制（importedStyle/未激活页/素材名单共享引用，第 23 批收尾）；脚本开关才重载 iframe | 每次编辑整页 `exportHTML` + iframe 内 DOMParser + morph；导入阶段串行 fetch（每资源一次 IPC）；素材库从 projectAssets 合成 | 增量序列化 / 差量 patch；大页面 / 重型 JS / 数百素材的 profile 基线；`fetchHtmlResource` 25s 超时、24MB/96MB 上限 |

### 2.4 第 23 批变化（相对第 7 轮 `31df5e1`）

| 提交 | 与 HTML 导入/导出/素材相关的改动 |
| --- | --- |
| `4d7fa0e`（第一批） | 方案 R 素材零复制（`main/assetRegistry.ts`，file/html-inline/url/global 源）；导入不再写全局缓存；`.bcproj` 在 `assetMode==='ref'` 时跳过素材字节；`bc-img://` 协议按源解析；`siteWriter` 导出时把 html-inline/url 落成真实文件；`useAssetLibrary` 由 `projectAssets` 合成项目卡片；「嵌入/取消嵌入」在 ref 工程隐藏。多页预览本机服务器（`main/previewServer.ts`，4173 起 +1，只读导出目录）。导入运行时首次加载后改**原地 morph patch**（脚本开走桥接，脚本关父窗口直接 patch），不重载不重跑脚本；视口锁定；选中框改父层浮层；悬停自动隐藏/越界箭头（点击滚动）/Alt/Esc 键盘桥；JS 字符串字面量与 fetch JSON 资源追踪 + 运行时 `data-bc-asset-runtime` 桥；遮罩不可点关闭；动图悬停播放；渐变解析增强。 |
| `7f85dcf`（收尾） | 全局素材也零复制（`main/globalAssets.ts` + `data/global-assets.json`；删除只删记录不删源；旧缓存迁 `legacy`）；项目素材自愈（`assetRegistry` 带 `projectDir/exportDir/projectPath`；按 hash 搜；`assetsOnlyKeptInDir` 清理保护；重新定位校验 hash）；「冻结到项目」写入 `.bcproj`（`main/projectPack.ts`）；选中框统一父层 `.bc-sel-overlay`；设置里的面板板块顺序生效；项目库卡片网页顶部缩略图；术语改「单页项目/多页项目」；**导入 HTML 只 newTab + markDirty，不自动 saveProject**；`updateStyle` 浅层复制。 |
| `cac7bad`（第二轮） | 选中框入场动画期间逐帧跟量（不偏移）；新增大光晕层 `.bc-sel-halo`；自动隐藏加 armed 待命（普通画布/导入桥/离线三处）；项目库缩略图 3 并发；`assetRegistry` 加 `fs.watch` 同目录重命名 160ms 重连。 |
| `fe18e38`（第三轮） | 呼吸 .82s→2s；越界箭头改 56px 纯橙三角（clip-path）；隐藏改父层 `.bc-sel-fade` .3s 淡出；入场动画改只 opacity 淡入（保留逐帧跟量兜底）。 |
| 未提交（第四轮，工作区） | 选中框/光晕先 `bcSelEnter` 淡入（.65s/.8s）再 2s 呼吸；边框 2px→4px；越界提示改回 64px「↑」字符箭头 + 越界侧 6px 橙边光晕（`bcSelEdgePulse`）；`probe-v047-finish` 同步改断言（工作区版本）。 |

> 说明：这些变化中，代码侧我确认了 `ImportedRuntime`、`importedMorph`、`exporter`（bridge/prelude/asset runtime/head 拼装）、`assetRegistry`、`projectPack`、`siteWriter` 的关键逻辑；e2e 通过数来自需求清单的记录，本次未重跑。

### 2.5 测试覆盖与盲区

| 探针（文档记录结果） | 覆盖 | 没覆盖 / 备注 |
| --- | --- | --- |
| `probe-v047-import` 20/20 | 功能菜单入口、弹窗、导入报告、新标签；不自动建项目（③b）；外链 CSS（含 @import）与 JS 内联；base64+普通图片进素材并带来源标记；SVG/Canvas 原始块；iframe 运行（外部 JS、CSS、module 相对 import）；点击选中回编辑器；项目素材 `is-html`/`is-html-inline` 徽标；删图后素材卡片粘性；脚本开/关的 sandbox；无 page 错误 | 原始块点击/选中（本来就不行）；导出/预览；html-inline/url 源重开；脚本关后编辑 |
| `probe-v047-import-url` 24/24（文件内 26 处 `check()`，其中 2 处是前置失败兜底） | Vite 风格 dist：`<base href="/">` 改写到 HTML 所在目录（中文/空格不 `%2520`）、根相对 CSS（@import）、根相对 module JS（chunk）、`new URL(..., import.meta.url)`、JS 动态 `img.src`、`fetch('/data.json')` 里的图片、行内 style 进 `node.style`、只带 class 的 `importedStyle` 基线、改属性后 iframe 不重载（boot=1）、选中浮层是父层且落在视口内、480px 下原 `@media` 仍生效 | 导出/预览；脚本关；多资源失败降级；超出白名单的 JS 资源 |
| `probe-v047-finish` 26/26（工作区版本 27 处 `check()`，含 1 处兜底） | 7 组：全局素材零复制（源引用/不写 cache/删库不删源）；项目导入隔离（不进全局、不复制）；源移动按 hash 找回；从上次导出副本找回；旧导出目录最后一份被保护；冻结后断源仍可读；卡片缩略图；术语；面板板块顺序；选中框单层/重合/2s 呼吸/4px/入场淡入/刚选中不隐藏/离入淡出/动画期间重合/越界「↑」箭头+边光晕；无 page 错误 | 不覆盖导入后的导出、原始块、插件贡献；`⑦c` 断言的是当前工作区的 64px「↑」+ 边光晕（工作区探针已同步改） |
| `probe-v047-multi-preview` 10/10 | 未导出拒绝预览；首次说明（4173/127.0.0.1/导出目录/不再提醒）；端口被占 +1；读导出文件、中文页名、图片 MIME、目录穿越拒绝、Range 206、勾选后不再弹 | 与导入无关；不验证导入页素材是否被 siteWriter 正确改址 |
| `probe-plugin-perms`（19 处 `check()`） | 未声明 permissions → 只有 `registerElement/registerProperty`；未声明的 `registerCss/registerCommand/registerExportHook/api` 不存在且调用抛 TypeError；`apiVersion=99` 拒绝加载并 console 警告；内置 dark-mode（css+command）的 CSS 与「⋯更多」命令生效；`__bcPermissionMeta` 能力清单存在 | 不覆盖插件贡献进入元素/属性面板、导出钩子实际生效、启停/重载生命周期、Settings 扩展中心 UI |
| `probe-v045-extdir` 6/6 | 仓库根无 `extensions/`（只有 `builtin-extensions/`）；`data/extensions/` 已创建；内置 dark-mode 与 showcase-templates 被种进去；插件清单可读；`scanExtensions` 能扫到内置插件 | 不覆盖导入/导出/启停；不覆盖用户扩展 |
| 单测（本次复跑） | `html-import-url` 30/30（路径规则）；`inline-style` 27/27（行内 style 解析/简写展开） | 无管线级单测（`importHtmlToScene` 只有 e2e） |

**明确的测试盲区**（建议补的探针见 §4）：
1. 脚本关闭模式下的原地 patch（`applyImportedPatch`）没有任何编辑后断言；只测了 sandbox 不含 `allow-scripts`。
2. 原始块（SVG/Canvas 等）的点击/选中行为没有断言。
3. 导入项目 → 导出到文件夹 → 导出文件不含 `bc-img://`/`file:` 基址、素材可访问，没有专门探针（只间接靠导出/素材回归）。
4. 导入项目 → 单页预览的素材是否可显示，没有探针。
5. `html-inline` / `url` 源的读取、找回、冻结没有探针；`probe-v047-finish` 的 ③/④ 用的是 `file` 源。
6. `refreshPlugins` 的清理、导入插件后刷新、Settings 扩展中心的启停/导入/删除没有探针。
7. 插件贡献（element/property/export pre+post）端到端生效没有探针（只有权限门和 dark-mode）。

### 2.6 具体缺口与风险（编号供排期引用）

| 编号 | 缺口 / 风险 | 事实依据 | 建议等级 |
| --- | --- | --- | --- |
| I1 | 原始块不可选中/不可编辑；用户「保真」的预期与编辑器可达性落差大 | `exporter.ts` `buildAttrsString` 的 `data-bc-id` 只给非 html；`htmlImport.ts` `mapEl` 的 raw 条件（`SAFE_ATTRS`、`TEXT_ONLY_MAP`、混合内容、`input value`、`MAP_TAGS` 外）；`ImportedRuntime`/桥接只认 `[data-bc-id]` | P1（若产品上要求「复杂内容也能碰」，提前到 P0 决策） |
| I2 | 每次编辑整页 `exportHTML` + iframe 内 DOMParser + morph；大页面卡顿 | `ImportedRuntime` 的 `useMemo` 依赖；`exporter.ts` 每次全量拼字符串；`importedMorph.ts` / `IMPORT_BRIDGE_SCRIPT` | P1 |
| I3 | 单页预览/其它直接消费 `exportHTML` 的路径可能残留 `bc-img://` 与 `file://` `<base>` | `Toolbar.tsx` `previewNow`；`main/ipc/system.ts` `preview:open` 只写文件；`siteWriter.ts` 的去除 `<base>` 只作用于站点导出；网页版 `previewOpen` 才 `inlineAssetRefs` | **P0（先实机确认，再修）** |
| I4 | 站点根固定为 HTML 所在目录；子目录页根相对会错；运行时根相对 `fetch` 不可靠 | `htmlImportUrl.ts` `siteRootOf`；HTML 方案 §12.4 已承认 | P1 |
| I5 | CSS 可编辑性边界：基线只收直接命中的普通规则、`!important` 不进基线、不能改原样式表、改 class/结构易失配 | `importedStyle.ts`；`htmlImport.ts` `collectImportedStyleRules/computeImportedBaseline`；`sceneStore.removeVisibleProp` | P2（文档已写明） |
| I6 | JS 追踪/运行边界：动态拼接 URL、Worker、Service Worker、module 内 fetch/XHR、WebGL 纹理、CSS-in-JS、第三方 SDK、opaque origin 限制 | `htmlImport.ts` 的字面量扫描/`rewriteModuleSpecifiers`/`rewriteJsAssetLiterals`；`exporter.ts` `importAssetRuntimeScript`；iframe sandbox | P2（方案文档已声明不承诺 100%） |
| I7 | 零复制素材的新依赖：`url` 源离线即缺且状态恒 `ok`；`html-inline` 依赖原 HTML/CSS 仍在；不冻结即不自包含；旧工程不迁移；registry 仅内存 | `assetRegistry.ts` `readRegisteredAssetBytes`/`assetSourceStatus`/`tryHealSource`；`projectPack.ts`；`project.ts` ref 判断 | P1（可携带性预检/批量冻结） |
| I8 | 脚本关模式依赖 `allow-same-origin` + 父窗口直接操作 iframe；依赖 JS 生成的 DOM/Canvas 会缺；开关会重载一次 | `ImportedRuntime.tsx` `SANDBOX_OFF`/`attachOffline`/脚本切换 effect | P2（用户可理解的行为边界，手册可写明） |
| I9 | 导入后的编辑操作（插入新元素、删除、拖拽、撤销）没有导入项目专项探针；`updateStyle` 有，但 `addElement` 等在 imported 场景下的表现需补验证 | `ImportedRuntime` 只处理 scene 变化 patch；`probe-*` 未见 import+addElement 断言 | P1（补探针） |
| I10 | 导入不自动保存（有意），但用户误以为已存成项目时关标签的丢失风险需看现有未保存保护 | `ImportHtmlDialog` 只 newTab+markDirty；需求清单 §11 明确要求 | P2（沿用/确认标签关闭保护，并加提示） |

---

## 3. 插件与扩展入口

### 3.1 标题栏「功能」菜单现状

- 「功能」菜单**常驻**：`TitleBar.tsx` 里 `featureGroup` 直接拼进 `view`（`[...(hasWin ? MENU_VIEW_DESKTOP : MENU_VIEW_WEB), featureGroup]`）。
- 菜单内容（`actions`）：标题「页面功能」→「导入 HTML」（始终 `disabled:false`）→ 条件项「网站结构」（`livePages > 1 && activeTabKind !== 'snapshot'`）→ 条件项「嵌入第三方应用」（`hasActiveTab && activeTabKind !== 'snapshot'` 可用；否则禁用并追加一条灰字「先打开或新建一个项目」）→ **`ADVANCED_FEATURES = []`**。当前没有可见的「高级功能」分区，也没有任何插件入口。
- 「嵌入第三方应用」不是插件，是元素类型 `iframe`（`EmbedDialog` → `addElement('iframe')`；`exporter.ts` 输出真 `<iframe>`，`src/srcdoc` 二选一、srcdoc 优先；画布上 `pointer-events:none` 以便选中，双击打开弹窗）。它是 HTML 方案 P0「整页原样嵌入」的落点，与「导入 HTML」（拆树+可编辑+运行时）是两条路。
- 插件的命令只进工具栏「⋯更多」（`registerCommand` 强制 `defaultDock:'more'`，用户可在「设置 → 工具栏管理」里手动移到主区/右侧）；**不会**出现在「功能」菜单。

### 3.2 扩展 / 插件运行链路

1. **目录与扫描**：运行时目录=`join(dataRoot(), 'extensions')`（`src/main/ipc/extensions.ts` 的 `extRoot()`），下分 `plugins/<id>/`（`manifest.json` + `main` 入口 JS）与 `resources/<id>/`（`manifest.json` + `templates[]`）；`.disabled` 空文件控制启停（不改 manifest）。`scanExtensions()` 只把 manifest 里的 `apiVersion` 与 `permissions` 带回渲染层，其它字段不回传；资源包只回模板元信息，正文点击时 `ext:read-template` 读取。
2. **内置与种子**：源码仓库根 `builtin-extensions/`（含 `plugins/dark-mode` 与 `resources/showcase-templates`）是种子；`src/main/userData.ts` 的 `seedExtensionsFromZip` / `syncDirOverwrite` 在启动时把它们拷进 `data/extensions/`，同名 id 覆盖。打包后源在 `resources/builtin-extensions`（`electron-builder.yml`）。
3. **加载**：渲染层 `src/renderer/lib/pluginHost.ts` 的 `refreshPlugins()`：停掉旧插件 → 清 `plg.*` 工具栏项 → `window.bc.scanExtensions()` → 对每个 `enabled` 的插件 `parseManifestPermissions(manifest)`（`apiVersion` 非法或高于本机支持 → `rejected` 跳过；未知能力进 `ignored`；不写 `permissions` → 最小集 `element+property`）→ `window.bc.getPluginSource(id)` 取入口源码字符串 → `startPlugin()`：`new Function('Bc', source)(gated)`，然后 `bindings.start?.()`。
4. **能力门**：`src/renderer/lib/pluginPermissions.ts` 的 `PLUGIN_PERMISSIONS` / `CAPABILITY_METHODS` / `applyPermissionGate`：未声明能力对应的方法**从 Bc 上 delete**（不是抛错空函数），所以越权调用是 `TypeError`。`PLUGIN_API_VERSION='1'`，只接受整数主版本。
5. **触发**：`App.tsx` 在启动时 `refreshPlugins()`，并监听 `bc:plugins-changed` 事件再刷新；设置里启停/删除会派发该事件。`Settings.tsx` 的深色模式切换也会派发（它复用插件系统切主题），但**导入插件按钮不派发**（见 §3.4）。
6. **内置插件样本**：`builtin-extensions/plugins/dark-mode/manifest.json`：`apiVersion:"1"`、`permissions:["css","command"]`、`main:"index.js"`；入口用 `Bc.registerCss(css)`（返回值作为卸载函数）、`Bc.registerCommand({…})`、`Bc.onStart/onStop`，并直接调用 `window.bc.setNativeTheme(...)`（证明同上下文与「api 非必需即可触达 window」）。
7. **网页版**：`src/renderer/lib/webBuiltins.ts` 把 `window.bc` 的 `scanExtensions / readTemplate / getPluginSource / setExtensionEnabled` 四条替换为内置数据版本（`webBuiltinData.ts` 用 `?raw` 在构建期内联 dark-mode 与 showcase-templates）；网页版导航不列「扩展与插件中心」，`src/adapter/browser.ts` 里的扩展写接口全部 `unavailable('…')` 空实现（`setExtensionEnabled` 除外，由 webBuiltins 接管）。即网页版只有内置 dark-mode 插件 + 内置模板，不能装第三方插件/资源包。

### 3.3 当前插件实际能力矩阵

| 能力 / 声明 | 当前能做 | 部分 / 限制 | 未做 |
| --- | --- | --- | --- |
| `element` → `Bc.registerElement({type,label,help})` | 在元素面板追加一颗带 `has-tag` 标与悬停讲解的按钮；点击 `insertElement(type)` → `addElement` → `createElement(type)`，type 即标签名，默认样式走 `defaultStyleFor` 的 `default: {width:'100%',minHeight:'40px'}`；`CanvasNode` 用 `node.type as keyof JSX.IntrinsicElements` 当标签渲染；导出输出该标签 | 无默认属性/类名/文本/自定义渲染器/事件钩子；type 是否必须是已知标签没有校验（`insertElement(it.type as ElementType)` 只是类型断言）；同一 type 多次注册会出现多颗同名按钮 | 元素级行为/渲染器（T6 的 `Bc.renderer.register`）；schema 校验 |
| `property` → `Bc.registerProperty(schema)` | 追加到 `getPluginProperties()`；`AddPropertyMenu`、`CanvasPropSearch`、`GhostPropCard`、`inspector/ElementPropsBody`（及 `ElementPropsBody` 另一份引用）会把插件 schema 并入 `SCHEMA` 供选择/搜索 | 只覆盖这 5 个消费点；未验证所有属性面板/行渲染都能处理插件 schema 的类型 | schema 冲突检测/命名空间；文档/d.ts |
| `export` → `Bc.registerExportHook({pre?,post?})` | `post(html)` 在 `exportHTML` 末尾由 `applyExportPostHooks` 依次执行（影响导出、预览、模板缩略图、导入画布渲染等所有 `exportHTML` 调用方） | **`pre` 从未被调用**（`applyExportPreHooks` 无调用点，`exportHTML` 只调 post）；钩子无插件归属，刷新不清理；钩子只能改字符串，拿不到 scene/元素 | 按元素/按页 hook；`pre` 语义与接线 |
| `command` → `Bc.registerCommand({id,label,icon,title,onClick,dock?})` | 加入 `useToolbar` 的 `plg.<插件id>.<id>` 项，强制 `defaultDock:'more'`，显示在「⋯更多」；用户可在设置→工具栏管理里手动移到主区/右侧；`label` 可为函数动态取值；刷新时所有 `plg.*` 会被清掉 | `dock` 字段已废弃但仍被类型接受；命令无快捷键声明；`onClick` 抛错无宿主级错误边界（只是同步调用） | 快捷键注册、命令面板、条件启用/禁用态 |
| `css` → `Bc.registerCss(css)` | 往 `document.head` 追加 `<style id="bc-plugin-css-<插件id>">`，返回移除函数；插件在 `onStop` 里调用移除函数即可撤销；内置 dark-mode 就是这么切换主题的（配合 CSS 变量） | 宿主只调插件自己的 `onStop`，插件不清理就残留；同一插件多次注册会叠多个同 id `<style>`（`id` 重复），刷新后旧 CSS 是否消失取决于插件；样式是全局 CSS，没有 scoped/shadow 隔离 | 作用域样式/主题 token 合并（方案里的深色插件化已用 CSS 达成，但不是声明式主题机制） |
| `hostApi` → `Bc.api` | `api: window.bc`（**完整预加载桥**：工程、导出、素材、文件对话框、系统主题等 IPC 都在上面）；声明 `hostApi` 即可用；`plugin-perms` 只断言未声明时 `api === undefined` | 注释与标签称「只读子集」，与事实不符；`new Function` 与宿主同上下文，插件即使不声明也能直接访问 `window`（`dark-mode` 即如此），门禁只是少给参数；没有任何授权 UI | 真隔离（iframe/Worker/隐藏窗口 + postMessage）；只读子集（若要收窄需改代码+文档） |
| 生命周期 / 启停 | 启动时载入全部启用插件；`bc:plugins-changed` 触发全量刷新：旧插件 `stop()` → 清 toolbar `plg.*` → 重载；`.disabled` 控制扫描后的 `enabled`；禁用时文件保留 | **贡献表不复位**：`pluginElements/pluginProperties/exportHooks` 在 `refreshPlugins` 里没有被清空 → 停用后元素按钮/属性/导出钩子仍在；重新启用重复 push；插件注册中途抛错时已注册的半成品无回滚；`stop` 抛错被吞 | 按插件粒度的贡献登记与卸载；错误边界；热重载（监听文件变化） |
| 权限展示 / 授权 | manifest 的 `permissions` 参与门禁；`PERMISSION_LABELS` 文案齐全并挂在 `window.__bcPermissionMeta` 供探针自查 | 设置页/扩展卡片**不显示**权限，也不在启用/安装前弹确认；`parseManifestPermissions` 只 console 警告未知能力/拒绝版本 | 首次授权 UI、逐项同意/撤销、审计日志 |
| 场景读写 | 无 | — | `scene:read/write`：读树/选中、insert/update/remove、`transact` 合并撤销、history（方案 T1） |
| 事件 | 无（只有宿主内部 `bc:plugins-changed` 等 DOM 事件，不是插件 API） | — | `scene:change / selection:change / page:switch / project:open/save / export:before/after` 等（T3） |
| UI 扩展点 | 仅元素面板按钮、属性 schema、工具栏命令三处 | — | 侧栏面板、属性段、画布浮层、功能菜单项、状态栏、弹窗、toast（T2） |
| 私有存储 / 设置 | 无（可用 localStorage，自带作用域） | — | 按插件 id 隔离的 KV、`settings.defineSchema` 自动渲染（T4） |
| 宿主服务（文件/网络/剪贴板/通知） | 无（除非声明 `hostApi` 直接拿完整 `window.bc`） | — | 经主进程 RPC、按域名/目录白名单、带审计的 `net.fetch / fs.readProject·writeProject / clipboard / notify`（T5） |
| 自定义导出器/导入器/元素渲染器/快捷键 | 无（只有 post 导出钩子改字符串） | — | `pipeline.addExporter/addImporter`、`renderer.register`、`commands.register` 带 keybinding（T6） |
| 开发体验 / 分发 | 导入插件文件夹/ZIP；启停；删除到回收站；打开扩展目录；内置 dark-mode 示例 | 没有 `bc.d.ts`、脚手架、开发热重载；`扩展规范.md` 列了 Bc 旧表 | 类型声明、`create-bc-plugin`、热重载、市场/签名/审核、semver 与弃用期 |

### 3.4 安装 / 管理入口与真实 UI（哪些是空壳）

- **唯一实际入口**：`设置 → 扩展与插件中心`（`Settings.tsx` 的导航项 `id:'extensions'`，仅桌面端导航列出；内容渲染 `EmbeddedExtensionsSection`）。能力：重新扫描、打开扩展文件夹、4 个导入按钮（模板包文件夹 / 模板包 ZIP / 插件文件夹 / 插件 ZIP）、新建模板包结构、资源包列表（模板数、启停、删除）、插件列表（启停、删除）。删除走 `deleteExtension` → `shell.trashItem`（回收站）；启停是 `.disabled`。
- **实际 UI 里缺失的**：导入单个模板 JSON（IPC `ext:import-json` 有，组件没按钮）；导出资源包 zip/folder（IPC `ext:export-resource` 有，组件没按钮）；插件的导出/打包；权限展示；错误列表展示（`scan.errors` 没有渲染，出错只会在 console/扫描结果里）。`PortraitBars` 菜单有「扩展与插件」，点是打开设置页。
- **`ExtensionManager.tsx`（407 行）是死代码**：整页版扩展管理（含单模板 JSON 导入、导出 zip/文件夹、模板展开预览、网页版隐藏导入按钮等），但 `src` 里除自身外无任何 import/挂载点；实际页面用 `Settings.tsx` 内嵌组件。两套实现的按钮集合与行为已经分叉。
- **空壳 / 预留**：
  - `TitleBar.tsx` 的 `ADVANCED_FEATURES = []`：注释说是给「高级功能」留的，目前无任何项、也不会渲染分区。
  - 插件「element」：只是标签按钮（见 §3.3），不是可编程元素。
  - `registerExportHook` 的 `pre`：注册后不产生任何效果。
  - `PERMISSION_LABELS`：只给探针/自查，不进 UI。
  - `webBuiltinData` / `browser.ts` 扩展写接口：网页版有意只读内置（空实现），不是 bug，但使用手册未区分。
  - `docs/插件生态-高度可控方案.md` 的 T1–T6 / P0–P7：全部是方案，未落地。
  - `docs/扩展规范.md` 的「`id` 与目录名一致才通过」「导入同名自动改名」：代码里都不存在（见 §3.5）。

### 3.5 现有文档与代码的真实差距

| 文档 / 位置 | 文档说法 | 代码事实 | 处理建议 |
| --- | --- | --- | --- |
| `docs/扩展规范.md` §总纲、§目录结构、§使用入口；`docs/使用手册.md` §12、§目录说明 | 扩展一律放**程序目录** `extensions/`（`app.getAppPath()\extensions`） | `extRoot() = join(dataRoot(), 'extensions')`（默认 `<便携目录>/data/extensions`，不可写时回退用户目录；`BC_DATA_DIR` 可覆盖） | 更新文档为 `data/extensions/{plugins,resources}/` 与种子机制 |
| `docs/扩展规范.md` §宿主对象 Bc | 表里只有 `onStart / onStop / registerCss / registerCommand / api / log` | 还有 `registerElement / registerProperty / registerExportHook`（`pluginHost.makeBc`） | 补表；注明 `pre` 未接线、`api` 为完整 `window.bc` |
| `docs/扩展规范.md` §资源包规范、`src/main/ipc/extensions.ts` 文件头 | `id` 必须与目录名一致、不一致会被扫描器标记错误；导入同名自动改名（`name-2`） | `scanExtensions()` 用 `mf.id ?? entry.name`，不校验目录名；`ext:import-folder` / `ext:import-zip` 遇同名直接返回「已存在同名扩展/已存在」错误 | 二选一：写代码实现，或把文档改为「不一致不阻止、以 manifest.id 为准」「同名导入拒绝」 |
| `docs/扩展规范.md` §生命周期与刷新；`docs/使用手册.md` §12 | 启用/禁用/导入/删除后派发 `bc:plugins-changed` → 重新执行已启用插件，导入后立即生效 | `Settings.tsx` 的 `EmbeddedExtensionsSection` 只在启停/删除后 `pluginsChanged()`；4 个导入按钮只 `run(...)`，不派发 → 导入插件后不生效（除非重启/拨开关）。`ExtensionManager.tsx`（死代码）才有在导入后派发 | 修 UI 或改文档（P0） |
| `docs/使用手册.md` §12「设置 → 扩展与插件中心可导入 / 导出 / 启停扩展」 | 可导出扩展 | 设置页没有导出按钮（`exportResource` IPC 只服务资源包，且 UI 未接）；插件没有导出 IPC；只有 `ExtensionManager.tsx`（未挂载）有导出 | 补 UI 或改文档；并清理死代码 |
| `docs/功能规划.md` 阶段 3-3 | 「渲染进程沙箱，安全红线：不做主进程 IO/网络/任意文件读写」 | `new Function('Bc', source)` 同上下文，不是沙箱；声明 `hostApi` 即拿完整 `window.bc`（含文件/网络/对话框 IPC）；即使不声明，同上下文也能访问 `window`（内置 dark-mode 直接调 `window.bc.setNativeTheme`） | 必须更正（P0）；真正的沙箱见方案路线 B |
| `docs/插件生态-高度可控方案.md` §1 现状 | 插件只能加按钮/属性/改导出字符串/注 CSS，碰不到场景数据；没有隔离 | 大体正确；需补：`pre` 钩子未接线、`hostApi=完整 window.bc`（不是只读子集）、没有权限同意 UI；其 T0–T6/P0–P7 均未落地 | 标为「方案，非现状」；§1 加三点修正后再引用 |
| `docs/需求清单-第23批-多页预览与素材精简.md` §3.2 | HTML 矩阵写着「导入成新项目并自动保存」「JS 引用资源 #5 待做」「Alt/Esc 不穿透」「悬停/滚动跟随浮层未做」「多页无本地服务器预览」等（第 7 轮时点） | 均已被同文档 §10–11 改写：不自动保存；#5 已做（字符串字面量+JSON+运行时桥）；键盘已桥接；选中浮层/自动隐藏/越界箭头已做；多页预览服务器已做（`probe-v047-multi-preview` 10/10） | 在 §3.2 顶部加「历史快照，现状见 §10–14」或在文首说明，避免误读 |
| `docs/待办与已知问题.md` §3 深色模式 | 「计划改成插件化（`extensions/theme-dark/`）… 属于架构调整」 | 已经是内置插件 `builtin-extensions/plugins/dark-mode`（manifest: css+command；通过 CSS 变量+`Bc.registerCss` 实现），不是待办；设置里另有内建深色偏好复用同一 local storage/事件 | 标为已完成/删除该待办 |
| `docs/HTML逆向导入-兼容性与方案.md` §11–12 | 记录到第 7 轮（`31df5e1`）的落地与边界 | 第 23 批的零复制素材、原地 patch、选中浮层、JS 资源追踪、多页预览未回写此文档（只在需求清单 §10–14） | 补一节「第 23 批变更」或从需求清单链接（P2 文档） |
| `docs/使用手册.md` §7.3 | 不自动保存、零复制、自动找回/冻结、脚本默认运行 | 与当前代码一致（第 23 批收尾已同步） | 保持；可补「脚本关后 patch 行为」「原始块不可编辑」说明 |
| `docs/嵌入第三方应用.md` / `docs/多页工程.md` 等 | — | 本次未逐段核对；嵌入实现与 `iframe` 元素类型一致 | 需确认（不在本报告范围） |

---

## 4. 后续优先建议（P0 / P1 / P2）与可自动验证的验收点

> 原则：先修「事实/承诺与代码不一致」和「现有能力被 bug 抵消」的项（P0），再补能显著扩大能力面的功能（P1），最后做平台化（P2）。每条验收点都尽量落到现有探针/单测框架（`tests/e2e/probe-*.mjs`、`tests/unit/*.test.mjs`、`pnpm test:unit`、`tests/e2e/run-probes.mjs`）。

### P0（先做，1–2 周内应可落地；不改产品承诺也能先补测试）

| 编号 | 建议 | 依据 | 可自动验证的验收点 |
| --- | --- | --- | --- |
| P0-1 | **先实机确认，再修「单页预览 / 非 siteWriter 导出路径」的素材与基址**：抽出统一 `finalizeStandaloneHtml(html)`（去掉 `file://` 的 `<base>`、把 `bc-img://(asset|file)/…` 转成 data: 或临时目录可读的路径），让 `preview:open` 与任何「导出单个 HTML」都走它；`siteExport` 继续走 `siteWriter` | 0-6、I3：`Toolbar.previewNow` → `preview:open` 原样写 `data/tmp/preview`；`siteWriter.ts` 才去 base/改 ref；网页版 adapter 才 `inlineAssetRefs` | 单测 `finalizeStandaloneHtml`：输入含 `bc-img://asset/x.png`、`<base href="file:///C:/a/">` 的 HTML，输出不含两者；新增 `probe-v047-import-preview`（或并入 import-export 探针）：导入夹具 → 触发单页预览 → 读取 `data/tmp/preview` 最新文件，断言无 `bc-img://`、无 `file:` 基址；回归 `probe-v047-import-url` 24/24、`probe-v047-export` 17/17 |
| P0-2 | **插件贡献生命周期修复**：`refreshPlugins` 开始时清空 `pluginElements`/`pluginProperties`/`exportHooks`（或按插件 id 登记后只清该插件）；`stop` 后确保该插件的 CSS/命令/元素/属性/钩子都卸载；导入插件后派发 `bc:plugins-changed`（修 `EmbeddedExtensionsSection`）；注册中途抛错要回滚 | 0-9、§3.3：`pluginHost.refreshPlugins` 只清 toolbar；`Settings.tsx` 导入按钮未派发；`ExtensionManager.tsx` 死代码反而有派发 | 新 `probe-plugin-lifecycle`（注册进 `run-probes.mjs`）：种一个声明全部能力的 fixture → 启动后元素按钮/属性/导出 post/CSS/命令都在；在设置页把插件开关关掉 → 元素按钮、属性项、`<style id="bc-plugin-css-…">`、`plg.*` 命令全部消失，`exportHTML` 不再含其 post 修改；再开 → 各只 1 份（无重复）。若给 `ext:import-folder/zip` 加可选路径参数（参考 `html:pick` 的 filePath 用法），探针可直接走导入按钮断言「导入即生效」 |
| P0-3 | **权限真相**：要么收窄 `Bc.api` 为文档化的只读白名单（如仅 `scanExtensions/getPluginSource/…`），要么把注释、`PERMISSION_LABELS`、文档、方案统一改为「完整 `window.bc`，高危」；并把 `PERMISSION_LABELS` 接进设置页插件卡片（先展示，不强制授权也行） | 0-8、§3.3 `hostApi`：`pluginHost.makeBc` 返回 `api: window.bc`；`pluginPermissions.ts` 注释「只读子集」；`PERMISSION_LABELS` 无 UI 引用 | 扩 `probe-plugin-perms`：加一个声明 `hostApi` 的 fixture，断言 `Bc.api` 对象上的键 == 文档列出的白名单（若收窄，断言 `saveProject`/`fetchHtmlResource` 等写方法不存在；若保留全量，断言与 `__bcPermissionMeta`/README 清单一致）；再断言设置页插件卡片渲染了权限文案（查 DOM 文本含 `PERMISSION_LABELS` 的 label） |
| P0-4 | **文档事实修正**：`扩展规范.md`（目录、Bc 表、id/目录名校验、同名导入、导入后刷新）、`使用手册.md` §12（目录/导出按钮）、`功能规划.md` 3-3（去掉「沙箱/不做 IO」）、`待办与已知问题.md` 深色模式、`需求清单-第23批` §3.2 顶部加「历史快照，现状见 §10–14」、`HTML逆向导入-兼容性与方案.md` 加第 23 批回写 | §3.5 全表 | 新增 `tests/unit/docs-consistency.test.mjs`（并入 `pnpm test:unit`）或扩 `probe-v045-docmark`：断言 `docs/扩展规范.md`、`使用手册.md`、`功能规划.md` 不含「程序目录 `extensions/`」「自动改名（name-2）」「渲染进程沙箱」「不做主进程 IO」等到期语句；必须含 `data/extensions`、`registerElement`、`registerProperty`、`registerExportHook`、「pre 未接线」/已接线、hostApi 真实语义；`需求清单-第23批` 含「历史快照」提示。纯字符串检查，保证不会再漂 |
| P0-5 | **补 3 个关键盲区探针（先写测试不改产品也能做）**：①`probe-v047-import-offline`：导入夹具 → 工具栏关脚本 → 改一个样式（如 `letterSpacing`）→ 断言 contentDocument 计算值变了、iframe 未二次加载、选中浮层仍在、滚动位置保留；再断言点击 SVG/Canvas 的当前命中（记录 I1 行为）。②`probe-v047-import-export`：导入夹具（含 file 源、data: 源、根相对、`<base href="/">`）→ `exportSiteFolder()` 到临时目录 → 断言 HTML 无 `bc-img://`、无 `file:` base、素材文件存在且 MIME 正确、`.bc-site.json` 含清单；本地起 4173 或读文件校验图片可访问。③`probe-plugin-contrib`：插件注册 element+property+export post+css+command → 断言元素面板按钮、属性可选、`exportHTML` 含 post 修改、命令在「⋯更多」 | 2.5 盲区 1–4、7；I2/I9 | 三个脚本各自输出 `X/X 通过` 并接入 `tests/e2e/run-probes.mjs`；与现有 `probe-v047-import`/`import-url` 一起跑全绿；`probe-v047-import-export` 需在临时 `BC_DATA_DIR`/临时导出目录运行，不碰用户数据 |

### P1（能力扩展主线，按价值排序）

| 编号 | 建议 | 依据 | 可自动验证的验收点 |
| --- | --- | --- | --- |
| P1-1 | **让原始块可达**：仅 bridge 模式给 `type:'html'` 块输出可定位标记（如 `data-bc-raw-id` 或给块内/外层加可点锚点），桥接/离线点击选到该块；右侧显示 rawTag + 源码（只读或简单编辑，需拍板），并加「原始块不可逐元素编辑」的说明 | I1；`exporter.ts` 的 data-bc-id 只给非 html；`ImportedRuntime`/桥接只认 `[data-bc-id]` | 扩 `probe-v047-import` 或新探针：点击 SVG/Canvas 区域 → `scene.selectedId` 为对应 raw 块 id，右侧出现原始块源码面板（含 `rawTag`）；导出前后与基线快照逐字节一致（只读时）；脚本关也成立 |
| P1-2 | **增量 patch**：把「整页 `exportHTML` → 整页 morph」改成只生成/传输变化的 body 子树（或至少抽 `diffImported(doc, scene)` 只更新受影响节点）；head 只处理样式变化；同时把 `postMessage` 负载按需压缩（只发改动元素 HTML） | I2；`ImportedRuntime` 的 `useMemo` 依赖；`importedMorph.ts`/桥接 `morphDoc` | 单测 `diffImported`：改一个节点 style 只产出该节点补丁；探针在 1000 节点夹具上编辑一次，断言 patch 负载 < 5KB（或 < 整页 10%）、iframe 不重载、脚本 boot 仍 1、编辑到新样式可见 < 当前基线的一半（阈值先测再定） |
| P1-3 | **站点根可配置/自动探测**：导入子目录 HTML 时可选「站点根 = HTML 目录 / 上一级 / 手动指定」，或按引用资源存在性自动上溯；把结果写进 `importedDoc.baseUrl`/base | I4；`htmlImportUrl.ts` `siteRootOf`；方案 §12.4 | 单测 `resolveImportRef` 组合（深层 HTML + 根相对 + `<base>`）；e2e 夹具 `pages/about.html` + 根目录 `/assets/style.css`：导入选/自动判根后 CSS 读取成功、`<base>` 指向根；原 `dist/index.html` 场景回归 `probe-v047-import-url` 仍 24/24 |
| P1-4 | **`pre` 导出钩子接线或移除**：若保留，`exportHTML` 在拼装完成后按 pre→post 顺序执行（语义写进文档）；若不保留，从类型/README 删除 `pre` | 0-8、§3.3 export | `probe-plugin-contrib`：fixture 同时注册 pre 与 post，导出结果同时含两者修改且顺序为 pre 先 post 后；禁用后都不生效；若删除 pre，`probe-plugin-perms` 断言 `registerExportHook({pre:…})` 的行为有明确报错或文档一致 |
| P1-5 | **T1 场景读写**：`Bc.scene.getTree()/getSelection()/select(ids)/insert(parentId, element)/update(id, patch)/remove(ids)/transact(fn)` + `Bc.history.undo()/redo()`；权限 scope 升级为 `scene:read` / `scene:write`（v2 兼容 v1） | 方案 §3 T1、§6 P1；当前插件完全没有场景 API（§3.3） | 新 fixture 插件 `scene-writer`：命令插入一个 h2 并修改当前选中元素颜色；探针点击命令 → 场景树出现节点、选中元素样式变更、`history` 一步撤销后两者同时回退、redo 恢复；未声明 `scene:*` 的插件 `Bc.scene === undefined`（TypeError）；`transact` 内多次修改只压一条撤销 |
| P1-6 | **T3 事件总线**：`Bc.on('scene:change'|'selection:change'|'page:switch'|'project:open'|'project:save'|'export:before'|'export:after', cb)` 返回取消函数 | 方案 §3 T3；当前无任何插件事件 | fixture 插件记录事件到 `window.__probeEvents`：探针依次选中/编辑/切页/保存/导出，断言事件名与顺序；取消订阅后再操作不再新增；`scene:change` 高频节流（单测或探针计数上限） |
| P1-7 | **补齐 T0 元素贡献**：`registerElement` 支持默认属性/类名/文本/样式或 `render` 钩子（至少给默认 className/style 与插入回调）；提供 `bc.d.ts` + 示例插件 +（可选）脚手架 | 方案 §3 T0；§3.3 element 只是标签按钮 | 扩 `probe-plugin-contrib`：注册带 `defaults:{className:'x',style:{...}}` 的元素 → 点击按钮插入的节点 `attrs.className`/`style` 符合，导出 `<tag class=… style=…>`；`tsc` 对一个示例插件（用 `bc.d.ts`）0 错误（独立脚本/CI 步骤） |
| P1-8 | **权限同意 UI**：在扩展中心插件卡片展示 manifest 权限（用 `PERMISSION_LABELS`），首次启用/安装时要求确认（可逐项勾选），拒绝则不启用不加载 | §3.3、§3.4；`PERMISSION_LABELS` 现在仅探针用 | 探针：在设置页种一个 `permissions:["export","hostApi"]` 的 fixture，断言卡片显示两条权限文案；点击「启用」先出确认框，取消 → `.disabled` 仍在/未加载；确认 → 加载且命令出现；撤销/停用 → 卸载贡献（与 P0-2 用例衔接） |
| P1-9 | **导入性能基线**：建一个 1000+ 节点、20+ 素材、带小脚本的夹具，测导入耗时、单次编辑 morph 耗时与 postMessage 负载、内存；把阈值写进探针 | I2；§2.3 性能行 | 新探针打印指标并设上限（如导入 < N 秒、单次编辑 < N 毫秒、负载 < N KB，首版以本机实测为基线）；`probe-perf-select`/`probe-v045-perf` 风格复用 |
| P1-10 | **素材可携带性**：导出/换机前的素材预检（列出缺失/仅在线/未冻结项）+ 一键「全部冻结到项目」；`url` 源离线明确显示缺失（`assetSourceStatus` 不要恒 `ok`）；`html-inline` 源缺失提示「原 HTML 已移动，重新定位」 | I7；`assetRegistry.ts` 的 `assetSourceStatus`/`readRegisteredAssetBytes`；`projectPack.collectFrozenAssets` | 探针：删掉所有源与导出副本（不冻结）→ 素材卡显示缺失而非静默空白、预检返回 N 个；「全部冻结」后换 `BC_DATA_DIR`/搬目录打开工程，图片仍可读、`.bcproj` 只含冻结素材；`url` 源断网时 `assetSourceStatus` 返回 `ok:false`（需新行为） |

### P2（平台化，按方案分阶段）

| 编号 | 建议 | 依据 | 可自动验证的验收点 |
| --- | --- | --- | --- |
| P2-1 | **T2 UI slots**：`Bc.ui.addPanel/addInspectorSection/addCanvasOverlay/addMenu/addStatusItem/openDialog/toast`（受控容器，宿主负责挂载/卸载/错误边界） | 方案 §3 T2 | fixture 插件加一个侧栏面板 + 一个「功能」菜单项 + toast；探针断言 DOM 出现、文案正确、点击回调生效、停用后全部卸载、插件 CSS 不泄漏到宿主主界面（容器作用域类） |
| P2-2 | **T4 存储/设置 + T5 受控宿主服务 + T6 管线 + 路线 B 沙箱**：按方案的 P4–P6 逐项做；高危能力强制独立运行时 + 权限作用域 + 审计日志 + 首次授权 | 方案 §3–§6 | 每项一个 fixture + 探针：`Bc.storage` 读写按插件 id 隔离（同名 key 互不影响）；`Bc.settings.defineSchema` 自动渲染到「设置→插件」；`Bc.net.fetch` 仅在白名单域名成功、越界域名被拒并记审计；`Bc.fs.readProject('../x')` 被拒；沙箱插件崩溃不影响编辑器（宿主仍可交互） |
| P2-3 | **JS 资源追踪补全**（方案已声明不承诺 100%，按收益做）：Worker/module worker、动态 `fetch`/XHR 的新 URL（运行时桥已 patch，但需验证）、CSS-in-JS 注入的 `url()`、`<base>` 被脚本改写、`new URL` 拼接可静态判定的部分 | I6；`htmlImport.ts` 字面量白名单/`rewriteModuleSpecifiers`；`exporter.ts` `importAssetRuntimeScript` | 每类一个夹具页面 + 断言：Worker 加载本地脚本/图片可工作；CSS-in-JS 插入的背景图进项目素材；明确列入「不承诺」清单的用例写成文档而非探针 |
| P2-4 | **多页站点导入**（方案 P6）：选目录或根 HTML，按同站链接抓取多页并生成 `pages[]`、改写页间链接、资源去重；与 `siteMap`/`siteExport` 对接 | HTML 方案 §7 P6；使用手册 §7.3「先不做多页面站点」 | 夹具站点（index/about/共享 assets/根相对链接）导入：`pages.length>=2`、每页路径经 `normalizeRelPath`、两页图片都能显示、链接重写后导出回到互链正确、`probe-v047-site` + `probe-v047-pages` 回归 |
| P2-5 | **扩展管理 UI 收口**：删掉 `ExtensionManager.tsx` 死代码或把它接回路由；设置页补「导入单个模板 JSON」「导出资源包 zip/文件夹」（IPC 已有）；`scan.errors` 渲染到 UI；网页版按 `isWeb` 明确提示 | §3.4 | 探针：设置页按钮存在；点击导出资源包在临时目录生成 zip/文件夹且含 manifest；inject 一个坏 manifest 的扩展 → UI 显示错误文本；`probe-arch`/grep 禁止未引用的 `ExtensionManager` 导出（或直接删除后确认无编译错误） |
| P2-6 | **开发者体验与分发**：`bc.d.ts`、`create-bc-plugin` 脚手架、开发目录热重载（`refreshPlugins` + 文件监听）、`apiVersion` semver 与弃用期、市场/签名/审核（后期） | 方案 §4、§6 P7 | 示例插件 `tsc` 通过；脚手架生成的最小插件可被扫描并加载；改动插件入口文件后自动重载（探针写文件后断言命令 label 变化）；`apiVersion:'2'` 被拒（已有 probe 断言）与兼容策略文档一致 |
| P2-7 | **文档回写**：`HTML逆向导入-兼容性与方案.md` 补第 23 批（零复制/补丁/浮层/JS 追踪/多页预览）；`需求清单-第23批` §3.2 标历史；`开发历程` 追加；`README` 文档导航加本报告 | §3.5 | `docmark`/`docs-consistency` 断言文档存在与关键句；`pnpm test:unit` 通过 |

---

## 5. 需要确认 / 拍板的问题（缺口，不编造答案）

1. **单页预览与导入素材**：含 `bc-img://asset` 的导入项目在单页「预览」（系统浏览器）里是否断图？按代码判断会；请实机验证后再定 P0-1 的修法（改为导出式预览还是内联）。
2. **原始块的产品定位**：SVG/Canvas/WebGL/自定义元素是「只保留不做编辑」（那就在导入报告/手册明确写，并让点击至少选中块或给出提示）还是「要能选中并改源码」？（决定 P1-1 的优先级与交互）
3. **`hostApi` 的承诺**：是对外说「完整 `window.bc`，高危」还是收回成只读子集？影响 manifest 文档、权限 UI、后续沙箱路线。
4. **扩展规范里的旧约定**：`id` 与目录名一致校验、同名导入自动改名（`name-2`）是废弃还是待实现？`extensions.ts` 文件头注释也还写着自动改名，与实现矛盾。
5. **插件元素 type 的范围**：允许任意标签（当前 `insertElement(it.type as ElementType)` 无校验）还是只允许白名单/自定义元素（带 `-` 的 tag）？需要默认样式/渲染器吗？
6. **旧数据迁移**：旧 `.bcproj`（内嵌素材）保持只读兼容不迁移（Q3 已略过）是否继续？旧全局缓存 `legacy` 记录是否提供一次性升级入口？
7. **`importedDoc.scripts` 字段**：目前只被收集、没有任何消费者（导出走 `headHtml` 与原位 body 脚本）；保留作信息字段还是清理/接上「脚本管理」？
8. **单页项目/多页项目的 HTML 导入**：导入后是否允许用户把它转成多页（另存页面、复制页）？现在只 newTab 单页，`pages` 未生成（需确认与多页工程/站点导出的兼容路径）。

---

## 6. 关键文件索引（便于核对，不含源码）

- 导入入口与管线：`src/renderer/components/ImportHtmlDialog.tsx`、`src/renderer/lib/htmlImport.ts`、`src/shared/htmlImportUrl.ts`、`src/shared/inlineStyle.ts`、`src/renderer/lib/importedStyle.ts`
- 导入运行时/选中/补丁：`src/renderer/components/canvas/ImportedRuntime.tsx`、`src/renderer/lib/importedMorph.ts`、`src/renderer/lib/runScripts.ts`、`src/renderer/lib/exporter.ts`（`IMPORT_BRIDGE_SCRIPT` / `IMPORT_RUNTIME_PRELUDE` / `importAssetRuntimeScript` / `buildAttrsString`）
- 画布/导出/预览：`src/renderer/components/Canvas.tsx`、`src/renderer/components/Toolbar.tsx`、`src/renderer/lib/siteExport.ts`、`src/main/siteWriter.ts`、`src/main/ipc/system.ts`、`src/main/ipc/htmlImport.ts`
- 素材：`src/main/assetRegistry.ts`、`src/main/globalAssets.ts`、`src/main/projectPack.ts`、`src/main/project.ts`、`src/main/ipc/assetSources.ts`、`src/renderer/components/assets/useAssetLibrary.ts`
- 插件/扩展：`src/renderer/lib/pluginHost.ts`、`src/renderer/lib/pluginPermissions.ts`、`src/main/ipc/extensions.ts`、`src/main/userData.ts`（`seedExtensionsFromZip`）、`src/renderer/components/Settings.tsx`（`EmbeddedExtensionsSection`）、`src/renderer/components/ExtensionManager.tsx`（未挂载）、`src/renderer/lib/webBuiltins.ts`、`src/renderer/lib/webBuiltinData.ts`、`src/adapter/browser.ts`、`builtin-extensions/plugins/dark-mode/*`
- 菜单/入口：`src/renderer/components/TitleBar.tsx`、`src/renderer/App.tsx`、`src/renderer/components/EmbedDialog.tsx`
- 测试：`tests/e2e/probe-v047-import.mjs`、`probe-v047-import-url.mjs`、`probe-v047-finish.mjs`、`probe-v047-multi-preview.mjs`、`probe-plugin-perms.mjs`、`probe-v045-extdir.mjs`、`tests/unit/html-import-url.test.mjs`、`tests/unit/inline-style.test.mjs`、`tests/e2e/run-probes.mjs`
- 文档：`docs/HTML逆向导入-兼容性与方案.md`、`docs/需求清单-第23批-多页预览与素材精简.md`、`docs/使用手册.md`、`docs/扩展规范.md`、`docs/插件生态-高度可控方案.md`、`docs/功能规划.md`、`docs/待办与已知问题.md`、`docs/开发历程.md`、`docs/嵌入第三方应用.md`
