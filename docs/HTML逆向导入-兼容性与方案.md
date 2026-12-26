# HTML 逆向导入 · 兼容性清单与方案（深度分析）

> 目标：把“现成的网页（HTML/CSS/JS）”导回 BlockCanvas，变成一个**可继续编辑**的工程，
> 并且**画布、预览、导出三处行为一致**。
>
> 结论先行：
> 1. **静态排版**（HTML 结构 + CSS 外观）可以做到 70~90% 保真，剩下的 10~30% 主要丢在
>    “响应式 / 伪元素 / 复杂层叠”上；
> 2. **JavaScript 不建议“丢掉”**，而是分两层：`页面脚本` 与 `第三方嵌入`。前者必须在
>    **隔离运行时**里跑（否则会写坏编辑器），后者就是 `<iframe>`；
> 3. 最稳的落地顺序是：**先做“整页原样嵌入（iframe）”** → 再做“静态结构导入（内联快照）”
>    → 最后做“脚本运行时（沙箱）”。

---

## 1. BlockCanvas 现有模型（决定了兼容边界）

| 方面 | 现状 | 对导入的影响 |
|---|---|---|
| 文档模型 | 树形 `SceneElement`（type/style/attrs/children/text/runs） | 只能表达“元素树”，表达不了“文档级 CSS 层叠 / 脚本 / 文档元信息” |
| 样式 | 每元素一份 `ElementStyle`（≈ 行内样式）＋ 可选类名规则 ＋ 全局 CSS | 导入时要么**把 computed 样式拍平**，要么**把 CSS 原样塞进全局** |
| 布局 | 普通流 + 行内样式（支持 flex/grid 属性） | 绝对定位、sticky、复杂 grid 会失真 |
| 页面 | 多页 `pages[]`，每页 root | 一个 HTML 文件 ≈ 一页；多文件站点需要映射成多页 |
| 脚本 | **当前不执行页面脚本**（编辑器只注入 CSS） | 这是 JS 支持的关键缺口，见第 5 节 |
| 导出 | 场景树 → HTML（类名/自动 hash 类 + `<style>`） | 导入保真度直接影响导出结果 |

---

## 2. 三种导入模式（建议都提供，默认第 2 种）

| 模式 | 做法 | 能编辑 | 保真 | 适用 |
|---|---|---|---|---|
| **A. 整页原样嵌入** | 把整个 HTML 放进 `<iframe srcdoc>`（就是“嵌入第三方应用”元素） | ❌ 只能整体换 | 100%（浏览器原样渲染） | 只想“挂上去”，不打算改 |
| **B. 静态结构导入（内联快照）** | DOM → 场景树；每个节点写 **computed 样式** | ✅ 逐元素可改 | 70~90% | 常规落地页 / 文章页 |
| **C. 风格化导入（保留 CSS）** | DOM → 场景树；保留 `class/id`，把 `<style>` 收进全局 CSS | ✅ 但改一处可能牵动全局 | 80~95% | 有设计系统、类名规范的页面 |

> 建议：默认 **B**；给一个勾选“保留原 CSS（C）”；A 作为“只读引用”入口。

---

## 3. HTML 能力清单（能不能导、怎么导）

### 3.1 直接支持（结构 + 外观都能落到场景树）

`div section header nav footer main article aside figure blockquote
h1~h6 p span strong em mark small code del sup sub
ul ol li table caption thead tbody tfoot tr th td
img video audio a button label input textarea form pre hr br figcaption`

导法：标签 → 元素类型；`class/id/style` → 属性；文本 → `text`/`runs`；
`img` 的 `src/alt`、`a` 的 `href`、`input` 的 `type/placeholder` 直接映射。

### 3.2 需要“转换”的

| HTML | 问题 | 处理方案 |
|---|---|---|
| `picture > source` | 多分辨率源 | 取当前 `srcset` 里最匹配的一张 → `<img>`；其余丢弃并记录警告 |
| `video > source` + `track` | 多源/字幕 | 取第一个可用 `source` 写 `src`；`track` 暂不支持（导出丢失，列警告） |
| `table > colgroup/col` | 列宽定义 | 把 `col` 的宽度合进对应 `td/th` 的 style；其余列属性丢弃 |
| `details/summary` | 折叠交互 | 展开的 `details` 当普通块导入（丢掉折叠行为）；或整体作为原始 HTML 块 |
| `dialog` | 弹层 | 当作普通块导入（不自动打开） |
| `noscript` | 无 JS 兜底 | 丢弃（导入时 JS 是开的） |
| `svg`（内联） | 矢量图 | **当作“原始 HTML 块”整块保留**（不拆成元素）；标注不可逐元素编辑 |
| `canvas` | 需要脚本绘制 | 同 `svg`：原始块保留；脚本若存在则靠第 5 节运行时 |
| `iframe/embed/object` | 第三方内容 | 直接转成「嵌入第三方应用」元素 |
| `math`（MathML） | 数学公式 | 原始块保留（浏览器原生渲染）；后续可接 KaTeX |
| `template/slot/自定义元素` | Web Components | 原始块保留 + 尝试 `customElements` 渲染；不可编辑内部 |
| `map/area` | 图片热区 | 暂不支持（警告 + 丢弃） |
| `ruby/rt/rp`、`bdi/bdo` | 注音 / 双向文本 | 作为行内文本导入（保留文字，丢语义） |
| `base`、`meta`、`link` | 文档级 | `<link rel=stylesheet>` 拉取后进全局 CSS；`meta` 只取 `description`（→ 页面描述） |
| 表单控件高级属性 | `select/option`、`datalist`、`input[type=file/date/range]` | 场景模型只有 `input/textarea`；**方案**：新增 `select/option` 元素类型，其它类型先按 `input` 导入并保留 `type` 属性（浏览器会按类型渲染） |

### 3.3 完全不支持（只能降级）

- **内联事件属性** `onclick="…"` / `javascript:` 链接：**代码执行**，必须进第 5 节运行时，不能当样式导入；
- **Shadow DOM**（开放/闭合）：不可序列化成场景树，只能原始块；
- **WebGL / 3D**、流媒体（HLS/DASH）：原始块或 `<iframe>`；
- **跨域 iframe 内容**：只能原样嵌入，不能读取内部 DOM。

---

## 4. CSS 能力清单（这是保真度的主战场）

### 4.1 导入策略选择

- **内联快照（B）**：在隐藏 iframe 里按目标宽度（如 1440px）渲染，逐节点 `getComputedStyle`
  后写行内样式。优点：所见即所得、可逐元素改；缺点：**固化一个断点**、体积大、规则语义丢失。
- **保留 CSS（C）**：把 `<style>` 与外链 CSS 收进全局样式，元素保留原 `class/id`。
  优点：保真高、体积小；缺点：类是全局的，“改一个元素”容易改到一片。

### 4.2 逐项兼容表

| CSS 能力 | 内联快照（B） | 保留 CSS（C） | 建议 / 备注 |
|---|---|---|---|
| 普通属性（颜色/边框/圆角/阴影/字体/间距/背景） | ✅ 直接拍平 | ✅ 原样保留 | 主路径 |
| 盒模型 / `box-sizing` | ✅ | ✅ | 导入时统一补 `box-sizing:border-box` 判定 |
| **flex 布局** | ⚠️ 拍平后仍靠子元素 style 表达 | ✅ | 场景支持 flex 属性；但 `flex-basis` 百分比链易失真 |
| **grid 布局**（含 `auto-fit/minmax/subgrid`） | ⚠️ 部分 | ✅（subgrid 浏览器兼容差） | 复杂网格建议整块原始 HTML |
| **定位** `absolute/fixed/sticky` | ⚠️ 相对包含块会变 | ✅ | B 模式需重建包含块；sticky 直接丢（导出后另补） |
| `z-index` / 层叠上下文 | ⚠️ 部分 | ✅ | `transform/filter/isolation` 造的新层叠上下文无法还原 |
| **伪元素** `::before/::after` | ❌ 拍平拿不到内容 | ✅ | B 模式把 `content` 渲染成一个装饰 span（尽量）；复杂图形建议原样 |
| 伪类 `:hover/:focus/:active` | ❌（静态态） | ✅ | 场景有 `pseudoStyles`，C 模式可映射常见四种 |
| `:nth-child/:has/:is/:where` | ❌ | ✅ | 保留 CSS 模式由浏览器算 |
| **CSS 变量** `var(--x)` | ⚠️ 拍平成解析值 | ✅ | B 模式丢“改一处全变”的能力 |
| `@media` 响应式 | ❌ 只保留当前断点 | ✅ | B 模式明确“固化 1440/768/375 三档之一” |
| `@supports` / `@container` / `@layer` | ❌ | ⚠️ 现代浏览器可用 | 导入时原样放进全局 |
| `@font-face` | ✅ 下载字体进 assets | ✅ | 注意字体版权 |
| **动画** `@keyframes/animation/transition` | ❌ 只留初始态 | ✅ | B 模式丢动画；如需保留，整块原始 HTML |
| `transform`（2D/3D） | ⚠️ 拍平成矩阵值 | ✅ | 3D/透视在画布上可能开销大 |
| `filter/backdrop-filter` | ⚠️ 拍平 | ✅ | 性能敏感（见设计语言第十一节） |
| `clip-path/mask` | ⚠️ 拍平 | ✅ | 兼容性差异大 |
| 渐变（linear/radial/conic） | ✅ 字符串拍平 | ✅ | 注意浏览器前缀 |
| `object-fit/aspect-ratio` | ✅ | ✅ | |
| 多列 `columns`、`writing-mode`、`scroll-snap` | ❌ | ⚠️ | 原始 HTML 兜底 |
| `content-visibility`、容器查询单位 | ❌ | ⚠️ | |

> **一句话**：B 模式优先保证“看得像 + 改得动”，C 模式优先“像原站”。两者都做，交给用户选。

---

## 5. JavaScript：不能“降级不用”，必须在三处都能跑

用户口径：「只让 JavaScript 降级不用？不，我要画布上、导出、预览都能用，因为 JavaScript 编程迟早要做，所以画布上要渲染 JS。」

这是**架构级**需求，必须先把“脚本放哪、在哪跑”定清楚：

### 5.1 数据模型：脚本是**页面级**的，不是元素级

```ts
interface ScenePage {
  // …现有字段
  /** 页面脚本（导入时整段收进来；用户也可在“页面 → 脚本”里编辑） */
  scripts?: { id: string; src?: string; code?: string; defer?: boolean }[];
  /** 页面级样式表（导入的 <style> / 外链 CSS 原文） */
  styles?: { id: string; href?: string; code?: string }[];
}
```

- 导出：`<script src>` / `<script>code</script>` 按原顺序放到 `</body>` 前；`styles` 放 `<head>`。
- 预览：预览本来就是“整页 HTML”，天然可以跑脚本（现有预览已经是真实浏览器渲染）。
- 画布：**不能把脚本直接注入编辑器文档**（脚本会操作编辑器的 DOM、绑全局事件、弹窗、死循环）。
  必须换成下面 5.2 的隔离方案。

### 5.2 画布渲染 JS 的三种架构

| 方案 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| **① 页面 iframe 化（推荐）** | 当页面有脚本（或用户开“脚本运行”）时，画布用 `<iframe srcdoc=整页导出>` 渲染这一页；编辑时临时切回“元素层” | 隔离彻底；与导出 100% 一致；JS 无副作用 | 编辑态与运行态要切换；跨 iframe 的选中/拖拽需要桥接 |
| ② 沙箱 Worker + 自绘 | 脚本在 Worker 里跑，DOM 操作转发 | 不碰主文档 | 需要自实现 DOM/BOM 代理，成本极高，不建议 |
| ③ Shadow DOM 隔离 | 把页面树挂进 shadow root，脚本在 shadow 内跑 | 样式隔离 | 脚本仍能访问 `window`/`document`，隔离不彻底 |

**建议落地 ①**：
- 画布右上角/页面栏给一个 **「运行脚本」开关**（默认关，避免打开别人页面时自动执行）；
- 打开后，该页渲染为：`<iframe class="bc-page-runtime" srcdoc={exportHTML(page)}>`，
  外部再叠一层“选中框/工具栏”（只读覆盖层），点元素时通过 `postMessage` 把 id 交给编辑器选中；
- 关闭时回到普通元素渲染（可编辑）。
- 安全：iframe `sandbox="allow-scripts"`（**不加 allow-same-origin**，避免脚本摸到编辑器存储）；
  需要联网资源再按需放开。

### 5.3 导入时的 JS 处置

| 脚本类型 | 导入建议 |
|---|---|
| 页面业务脚本（`<script src>` / 内联） | 收进 `page.scripts`；默认不执行；用户开“运行脚本”才跑 |
| 第三方嵌入（B 站/CodePen/地图 SDK） | 识别为“嵌入”，整段进 `<iframe srcdoc>`（嵌入元素），不走 page.scripts |
| 内联事件 `onclick=…` | 转成 `addEventListener` 片段收进 page.scripts（尽量），或整块原始 HTML |
| `javascript:` 链接 | 改成 `href="#"` + 脚本绑定，或保留原样并标警告 |
| 分析/追踪脚本 | 默认**丢弃**（`gtag`/`analytics` 等），并提示“已移除 N 个统计脚本” |

---

## 6. 导入管线（伪代码）

```
input: File | HTML string
1. 用 DOMParser 解析；抽出 <head> 的 title/meta description、<style>、<link rel=stylesheet>
2. 决定模式：A(iframe) / B(内联快照) / C(保留 CSS)
3. 建一个隐藏 iframe（宽=目标断点，如 1440），把 HTML 塞进去，等 fonts/img 就绪
4. 遍历 iframe 文档树：
   for each element:
     - 白名单标签 → SceneElement（type/attrs/text）
     - 黑名单（script/style/meta/link/base）→ 单独收集
     - 未支持复杂块（svg/canvas/custom）→ 生成“原始 HTML 块”元素（存 outerHTML）
     - B 模式：getComputedStyle → style（只保留与“差量”有关的属性，减少体积）
     - C 模式：保留 class/id，把规则收进全局 CSS
5. 资源：img/src、css url()、@font-face → 下载到 assets/ 并改写引用
6. 生成 pages[]（单文件=1 页；多文件站点按 <a href> 关系推断多页，或让用户手选）
7. 产出“导入报告”：保真度、丢弃项、警告（跨域图片、无法执行的脚本、伪元素…）
```

**验收探针建议**：`probe-v047-import.mjs`
① 导入一个固定样例页（本地 fixtures）→ 元素数量/关键文本/图片数正确；
② 导出再导入（round-trip）→ 文本与结构不丢；
③ B 模式对比截图（人工基线）差异 < 阈值；
④ JS 页：默认不执行；开“运行脚本”后 iframe 里 `window.__ok` 为真、编辑器不崩。

---

## 7. 分阶段路线与工作量（单人估算）

| 阶段 | 内容 | 估时 |
|---|---|---|
| P0 | **整页原样嵌入**（复用「嵌入第三方应用」元素，选 HTML 文件 → srcdoc） | 已完成（本批） |
| P1 | 静态结构导入 B 模式：白名单标签 + computed 拍平 + 图片 + 表格 + 导入报告 | 5~8 天 |
| P2 | 保留 CSS C 模式 + 伪类映射 + 多断点固化选择 | 3~5 天 |
| P3 | 页面级 scripts/styles 模型 + 导出 + 预览执行 | 2~3 天 |
| P4 | 画布“运行脚本”iframe 渲染 + postMessage 选中桥接 | 4~6 天 |
| P5 | 多种站点（多 HTML 文件）→ 多页导入、链接重写 | 2~3 天 |
| P6 | 保真度回归（fixtures + 截图差分量） | 2 天 |

---

## 8. 风险 & 边界（要提前跟用户说清）

1. **只能固化一个断点**：B 模式导完就是“某一宽度下的快照”，改窗口大小不会自动重排（可再用现有响应式面板补平板/手机覆盖）。
2. **伪元素/动画/复杂层叠** 天然丢，别承诺“100% 还原”。
3. **脚本执行有安全成本**：自动执行别人页面的脚本 = 自动跑任意代码；默认必须关，开了要有明显提示。
4. **字体版权**：导入 `@font-face` 会把字体文件带进工程，商用前需确认授权。
5. **第三方资源跨域**：图片/字体拿不到字节时只能保留外链，导出后依赖对方站点。
6. **体积**：内联快照会让工程变大（每元素一份样式）；建议导入报告里给出体积并提示 C 模式。

---

## 9. 附：和“嵌入第三方应用”的关系

- 「嵌入第三方应用」= 模式 A（整页 iframe），**已经可用**，适合“先挂上去”；
- 本文件的 P1~P6 是“真正拆成可编辑元素”的路线，属于后续大版本；
- 两者共用同一套资源/导出管线，互不冲突。
