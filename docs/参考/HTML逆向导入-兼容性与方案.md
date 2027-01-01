# HTML 逆向导入 · 兼容性清单与方案（深度分析）

> 目标：把“现成的网页（HTML/CSS/JS）”导回 BlockCanvas，变成一个**可继续编辑**的工程，
> 并且**画布、预览、导出三处行为一致**。
>
> 用户已拍板的三个前提（本文件按此更新）：
> 1. **只做「逆向 HTML」= 把结构拆成可编辑元素**，所以 **导入模式 A（整页 iframe）直接删除** ——
>    那是「嵌入第三方应用」元素干的事，不属于“导入可编辑工程”。
> 2. **采用 C 模式（保留原 CSS）**，目标是尽量接近原站，而不是把样式拍平成行内。
> 3. **JavaScript 不做降级**：脚本单独存储，**默认直接运行**，用**工具栏常驻的「脚本开/关」按钮**关掉。
>
> **落地状态（v0.4.7 第 6 轮）**：已实现「功能 → 导入 HTML」——单文件 HTML 导入成新项目；外部 CSS/JS/图片/字体自动读取并内联/收进素材；原样式表保留（C 模式）；SVG / Canvas / WebGL 等复杂内容整块保留为原始 HTML 块；画布用 iframe 运行时渲染整页（脚本默认运行、可工具栏关闭）；base64 图片进素材栏并带「HTML 内嵌」样式。实现细节与当前边界见文末第 11 节。
>
> 结论先行：
> 1. **静态排版（HTML 结构 + CSS 外观）在 C 模式下可以做到接近 100% 视觉保真**，关键不在“逐元素拍平”，
>    而在“**保留原样式表 + 导出照样输出原 CSS**”，并由程序做“差量补齐 / 主动适配”（见第 10 节）。
> 2. **JavaScript** 分两层：`页面脚本`（存 `page.scripts`，导出/预览/画布沙箱里都能跑，默认开）与
>    `第三方嵌入`（就是 `<iframe>` 元素）。
> 3. 落地顺序：**C 模式 DOM→场景树 + 保留 CSS → 资源导入 → 页面脚本模型（默认运行 + 工具栏开关）
>    → 画布脚本 iframe 运行时 + 选中桥接 → 多页站点**。

---

## 1. BlockCanvas 现有模型（决定了兼容边界）

| 方面 | 现状 | 对导入的影响 |
|---|---|---|
| 文档模型 | 树形 `SceneElement`（type/style/attrs/children/text/runs） | 只能表达“元素树”，表达不了“文档级 CSS 层叠 / 脚本 / 文档元信息” |
| 样式 | 每元素一份 `ElementStyle`（≈ 行内样式）＋ 可选类名规则 ＋ 全局 CSS | C 模式要**保留 class/id 并把 CSS 原文收进页面级 styles**；只有无类名的页才退回行内拍平 |
| 布局 | 普通流 + 行内样式（支持 flex/grid 属性） | 绝对定位、sticky、复杂 grid 会失真 —— 但 C 模式靠保留 CSS 能兜住 |
| 页面 | 多页 `pages[]`，每页 root | 一个 HTML 文件 ≈ 一页；多文件站点需要映射成多页 |
| 脚本 | **当前不执行页面脚本**（编辑器只注入 CSS） | 这是要补的关键能力，见第 5 节 |
| 导出 | 场景树 → HTML（类名/自动 hash 类 + `<style>`） | 导入保真度直接影响导出结果；C 模式需要能把“页面级 styles 原文”也导出去 |

---

## 2. 导入模式（用户拍板：C 保留 CSS，删除 A）

| 模式 | 做法 | 能编辑 | 保真 | 适用 |
|---|---|---|---|---|
| **C. 保留 CSS（唯一对外主模式）** | DOM → 场景树；保留 `class/id`，把 `<style>` 与外链 CSS 收进**页面级 styles**，元素保留原类名 | ✅ 逐元素可改（改一处可能牵动同类） | 接近 100% | 任意现代网页 |
| （内部兜底，不单独给入口）无类名 / 纯行内样式页 | 页面本身没有可用类名时，直接把 computed 拍平进行内联 | ✅ | 高 | 全行内样式的老页面 / 邮件模板 |

> **A（整页 iframe）已删除**：如果只想“把整页原样挂上去、不打算改”，请用
> 「功能 → 页面功能 → 嵌入第三方应用 → 本地 HTML」，那是另一条路，不是“逆向导入”。
> 用户要的是“逆向 HTML”= 拆成可编辑元素 + **保留原 CSS 语义**，所以默认且唯一对外模式是 **C**。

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
| `details/summary` | 折叠交互 | 保留原 HTML（C 模式下浏览器原生支持折叠），整块作为“原始 HTML 块” |
| `dialog` | 弹层 | 当作普通块导入（不自动打开） |
| `noscript` | 无 JS 兜底 | 保留（脚本关闭时它也有效） |
| `svg`（内联） | 矢量图 | **当作“原始 HTML 块”整块保留**（不拆成元素）；标注不可逐元素编辑 |
| `canvas` | 需要脚本绘制 | 同 `svg`：原始块保留；脚本若存在则靠第 5 节运行时 |
| `iframe/embed/object` | 第三方内容 | 直接转成「嵌入第三方应用」元素 |
| `math`（MathML） | 数学公式 | 原始块保留（浏览器原生渲染）；后续可接 KaTeX |
| `template/slot/自定义元素` | Web Components | 原始块保留 + 脚本运行时里 `customElements` 渲染；不可编辑内部 |
| `map/area` | 图片热区 | 暂不支持（警告 + 丢弃） |
| `ruby/rt/rp`、`bdi/bdo` | 注音 / 双向文本 | 作为行内文本导入（保留文字与标签语义） |
| `base`、`meta`、`link` | 文档级 | `<link rel=stylesheet>` 拉取后进页面级 styles；`meta` 取 `description`（→ 页面描述）、`title`（→ 页面标题）、`favicon`（→ 页面图标） |
| 表单控件高级属性 | `select/option`、`datalist`、`input[type=file/date/range]` | 场景模型补 `select/option` 元素类型；其余按原始 HTML 块保留 `type`（浏览器按类型渲染） |

### 3.3 完全不支持（只能降级为“原始 HTML 块”）

- **内联事件属性** `onclick="…"` / `javascript:` 链接：属于**代码执行**，统一进第 5 节运行时（脚本原样保留），不能当样式导入；
- **Shadow DOM**（开放/闭合）：不可序列化成场景树，只能原始块；
- **WebGL / 3D**、流媒体（HLS/DASH）：原始块或 `<iframe>`；
- **跨域 iframe 内容**：只能原样嵌入，不能读取内部 DOM。

> 说明：C 模式下这些“原始 HTML 块”**不会被降级丢功能** —— 它们的原始标签、`<style>`、`<script>`
> 都原样保留在页面里，导出时也是原样的。所谓“不支持”只是“不能逐元素编辑内部”，不是“功能没了”。

---

## 4. CSS 能力清单（这是保真度的主战场）

### 4.1 导入策略（C 模式为主）

- **保留 CSS（C，主路径）**：把 `<style>`、外链 `<link rel=stylesheet>` 原文收进**页面级 styles**，
  元素保留原 `class/id`；导出时把这些 styles 原样写回 `<head>`，元素 class 原样输出。
  这样浏览器用**原样式表**重新计算，视觉几乎等价原站。
- **差量补齐（保证可编辑 + 不崩）**：在隐藏 iframe 里按目标宽度渲染后，对每个元素取 `getComputedStyle`，
  与“场景树自身能表达/已有的样式”做差集，把**差集以行内样式补上**。作用：即使某些类名规则丢了、
  或用户删改了类，元素也不会瞬间“散架”（详见第 10 节）。
- **兜底（无 CSS/纯行内页）**：整页没有可用类名时，退回“逐元素 computed 拍平”（原 B 模式），只在内部用。

### 4.2 逐项兼容表

| CSS 能力 | C 保留 CSS（主） | 备注 / 自动补齐策略 |
|---|---|---|
| 普通属性（颜色/边框/圆角/阴影/字体/间距/背景） | ✅ 原样保留 | 主路径 |
| 盒模型 / `box-sizing` | ✅ | 导入时统一补 `box-sizing` 判定，避免尺寸跳 |
| **flex 布局** | ✅ | 全靠原 CSS；差量补齐兜底 |
| **grid 布局**（含 `auto-fit/minmax/subgrid`） | ✅（subgrid 浏览器兼容差） | 复杂网格整体保留，别拆散 |
| **定位** `absolute/fixed/sticky` | ✅ | sticky 原样保留（真实浏览器里生效） |
| `z-index` / 层叠上下文 | ✅ | 原样保留 |
| **伪元素** `::before/::after` | ✅ | C 模式浏览器原生渲染，**不需要拍平** |
| 伪类 `:hover/:focus/:active` | ✅ | 原样保留，交互态自动生效 |
| `:nth-child/:has/:is/:where` | ✅ | 原样保留 |
| **CSS 变量** `var(--x)` | ✅ | 原样保留，“改一处全变”的能力保住 |
| `@media` 响应式 | ✅ | 原样保留；画布按当前断点宽度渲染即可 |
| `@supports` / `@container` / `@layer` | ✅ / ⚠️ | 原样放进 styles；现代浏览器可用 |
| `@font-face` | ✅ 下载字体进 assets | 注意字体版权 |
| **动画** `@keyframes/animation/transition` | ✅ | 原样保留（画布要不要动由“脚本/动画”策略决定） |
| `transform`（2D/3D） | ✅ | 3D/透视在画布上可能开销大 |
| `filter/backdrop-filter` | ✅ | 性能敏感（见设计语言第十一节） |
| `clip-path/mask` | ✅ | 原样保留 |
| 渐变（linear/radial/conic） | ✅ | 原样保留 |
| `object-fit/aspect-ratio` | ✅ | |
| 多列 `columns`、`writing-mode`、`scroll-snap` | ✅ | 原样保留 |

> **一句话**：C 模式让浏览器用**原样式表**算，绝大多数“B 模式会丢”的东西（伪元素/变量/媒体查询/动画）
> 在 C 模式下**天然保住**。真正要额外做的，是“导出要把原 styles 也导出去”+“差量补齐防散架”。

---

## 5. JavaScript：不降级，单独存储，默认运行

用户口径：「JS 相关先单独存储，而且我要 JS **直接默认运行**，可以通过按钮关闭，放到**工具栏**。」

### 5.1 数据模型：脚本是**页面级**的，不是元素级

```ts
interface ScenePage {
  // …现有字段
  /** 页面脚本（导入时整段收进来；用户也可在“页面 → 脚本”里编辑） */
  scripts?: { id: string; src?: string; code?: string; defer?: boolean; type?: string }[];
  /** 页面级样式表（导入的 <style> / 外链 CSS 原文）—— C 模式的核心产物 */
  styles?: { id: string; href?: string; code?: string }[];
}
```

- 导出：`<script src>` / `<script>code</script>` 按原顺序放到 `</body>` 前；`styles` 放 `<head>`。
- 预览：预览本来就是“整页 HTML”，天然跑脚本。
- 画布：见 5.2。

### 5.2 画布渲染 JS 的架构（选中：页面 iframe 化）

| 方案 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| **① 页面 iframe 化（采用）** | 当页面有脚本（或脚本开关=开）时，画布用 `<iframe srcdoc=整页导出>` 渲染这一页；编辑时临时切回“元素层” | 隔离彻底；与导出 100% 一致；JS 无副作用 | 编辑态/运行态要切；跨 iframe 选中要桥接 |
| ② 沙箱 Worker + 自绘 | 脚本在 Worker 里跑，DOM 操作转发 | 不碰主文档 | 需自实现 DOM/BOM 代理，成本极高，不采用 |
| ③ Shadow DOM 隔离 | 页面树挂进 shadow root | 样式隔离 | 脚本仍能访问 window/document，隔离不彻底 |

**落地 ①，默认开**：
- **工具栏右侧常驻「脚本开 / 脚本关」按钮**（默认**开**）。开 = 画布执行脚本（含第三方嵌入脚本）；
  关 = 画布里的 iframe 去掉 `allow-scripts`、页面脚本跳过执行（用于“只想安心编辑版式”时）。
- 开时该页渲染为：`<iframe class="bc-page-runtime" srcdoc={exportHTML(page)}>`，
  外部叠一层“选中框/工具栏”（只读覆盖层），点元素时通过 `postMessage` 把 id 交回编辑器选中；
- 关时回到普通元素渲染（可编辑）。
- 安全：iframe `sandbox="allow-scripts"`（**不加 allow-same-origin**，避免脚本摸到编辑器存储）；
  需要联网资源再按需放开。

> 预览 / 导出**永远真实运行**（那是最终成品，不受工具栏开关影响）。工具栏开关只控制**编辑器画布**。

### 5.3 导入时的 JS 处置

| 脚本类型 | 导入建议 |
|---|---|
| 页面业务脚本（`<script src>` / 内联） | 收进 `page.scripts`；**默认运行**（工具栏可一键关） |
| 第三方嵌入（B 站/CodePen/地图 SDK） | 识别为“嵌入”，整段进 `<iframe srcdoc>`（嵌入元素），不走 page.scripts |
| 内联事件 `onclick=…` / `javascript:` | 原样保留在 HTML 里（C 模式），随脚本运行时一起生效 |
| 分析/追踪脚本 | **原样保留**（不擅自删）。如担心可给导入报告标出“含统计脚本”，由用户决定 |

> 与上一版的区别：既然要“100% 保真 + JS 默认运行”，就**不再默认丢弃统计脚本、不再默认不执行**。
> 取舍交给工具栏那个总开关，而不是导入器偷偷删。

---

## 6. 导入管线（伪代码，C 模式）

```
input: File | HTML string
1. DOMParser 解析；抽出 <head> 的 title / meta description / favicon / <style> / <link rel=stylesheet>
2. 建一个隐藏 iframe（宽=当前断点，如 1440），把 HTML 塞进去，等 fonts/img 就绪
3. 遍历 iframe 文档树 → 生成 SceneElement 树：
   - 白名单标签 → 元素（type/attrs/text/class/id）
   - script / style / meta / link / base → 分别收进 page.scripts / page.styles / 页面元信息
   - 未支持复杂块（svg/canvas/custom/iframe…）→ “原始 HTML 块”（存 outerHTML）
4. 差量补齐：对每个元素 getComputedStyle，与“已有样式能表达的值”做差集 → 补行内 style
5. 资源：img/src、css url()、@font-face → 下载到 assets/ 并改写引用
6. 生成 pages[]（单文件=1 页；多文件站点按 <a href> 推断多页，或让用户手选）
7. 产出“导入报告”：保真度估计、保留了哪些原始块、跨域资源、含脚本/统计脚本清单
```

**验收探针建议**：`probe-v047-import.mjs`
① 导入固定样例页（本地 fixtures）→ 元素数量/关键文本/图片数正确；
② 导出再导入（round-trip）→ 文本与结构不丢、`<style>` 原文一致；
③ C 模式对比截图（人工基线）差异 < 阈值；
④ 脚本页：默认运行（iframe 里 `window.__ok` 为真），工具栏点“脚本关”后不再执行；编辑器不崩。

---

## 7. 分阶段路线与工作量（单人估算）

| 阶段 | 内容 | 估时 |
|---|---|---|
| P1 | **C 模式 DOM→场景树**：白名单标签 + 保留 class/id + 页面级 styles 收集 + 导入报告 | 4~6 天 |
| P2 | **导出端配合**：把页面级 styles（含 @media/@font-face）与 script 原文导出；差量补齐引擎 | 2~3 天 |
| P3 | 资源导入（img/背景图/字体下载改写、跨域兜底） | 2~3 天 |
| P4 | 页面级 scripts 模型 + **默认运行 + 工具栏开关** + 预览执行 | 2~3 天 |
| P5 | 画布“脚本 iframe 运行时” + postMessage 选中桥接（含开关联动） | 4~6 天 |
| P6 | 多文件站点 → 多页导入、链接重写 | 2~3 天 |
| P7 | 保真度回归（fixtures + 截图差分量） | 2 天 |

> 「嵌入第三方应用」元素（原 P0 整页 iframe）已可用，但它属于另一条功能线，不计入“逆向导入”。

---

## 8. 风险 & 边界

1. **“可编辑”与“100% 不变形”天生有张力**：见第 10 节 —— 不改的地方可 100%，一旦改了结构/删了类，
   原 CSS 选择器可能失配，需要差量补齐兜底。
2. **脚本执行有安全成本**：默认运行 = 默认跑别人页面的脚本。工具栏开关给用户一个“关掉”的逃生口。
3. **字体版权**：导入 `@font-face` 会把字体文件带进工程，商用前需确认授权。
4. **第三方资源跨域**：图片/字体拿不到字节时只能保留外链，导出后依赖对方站点。
5. **C 模式体积**：比“逐元素拍平”小得多（CSS 原文 + class），但原站 styles 本身很大时工程也会大。

---

## 9. 附：和「嵌入第三方应用」的关系

- 「嵌入第三方应用」= 整页 iframe，**已经可用**，适合“先原样挂上去、不打算改”；
- 本文件 P1~P7 才是“真正拆成可编辑元素 + 保留 CSS”的逆向导入，属于后续大版本；
- 两者共用同一套资源/导出管线，互不冲突。

---

## 10. 能不能做到“不降级、100% 原样语法”？—— 可以，但有前提（回答用户）

用户问：「能不能不要降级，做到 100% 原来的语法（除 JS 以外），程序自己把剩下的补齐、主动适配，设置项也做好，可以吗？」

**结论：静态的 HTML + CSS，在 C 模式 + 差量补齐的架构下，可以做到“视觉上 100% 还原”，而且不需要逐项改写语法。**
关键在于**不再“把每个元素翻译成一份行内样式”**（那必然丢伪元素/变量/媒体查询/动画），而是：

1. **原样式表整份保留**：导入时把 `<style>` / 外链 CSS **原样**存进 `page.styles`，元素只保留原 `class/id`；
   导出时把这份 CSS **原样**写回 `<head>`。只要 DOM 结构还原正确，浏览器就按**原语法**重新计算 ——
   等于“原站在新壳子里重放”，视觉 100%。
2. **程序“主动适配 / 补齐”**：仅对“场景树自身会表达、但原 CSS 没覆盖到、或用户改过”的地方，
   用 `getComputedStyle` 的**实际生效值**做差量、补行内样式。这样：
   - 用户没动的地方 → 走原 CSS，100% 不变；
   - 用户动了结构/类 → 差量补齐保证不散架，再按新布局重排。
3. **JS 原样保留 + 默认运行**（沙箱 iframe），行为也接近 100%。

**必须说清的三个前提（否则“100%”是空话）：**
- **导出必须是“保留 CSS”模式**，不能退化成“每元素行内样式”（退化就会丢伪元素/媒体查询/动画）。
- 要接受“**只读时 100%，编辑时按新规则重排**”这个现实：你改了某个卡片、删了某个类，它就不再和原站
  逐像素一致 —— 这是任何可视化工具都绕不开的（Dreamweaver/Webflow 同理）。所谓“程序主动适配”，
  就是尽量把这种“改动扩散”降到最低。
- **复杂到“强依赖脚本生成 DOM”的站点**（SPA、Canvas 画布、大量 JS 渲染）：静态部分能 100%，
  但“靠 JS 才能出现的内容”得靠脚本运行时（第 5 节）才能看到，属于“运行态”而非“静态快照”。

**所以你的诉求是可行的**：C 模式 + 差量补齐 + 差量导出，就能做到“不改的地方 100% 原样、改的地方自动适配”，
不需要逐条改写 CSS 语法。落地重点就是上面 P1/P2 两阶段（DOM 还原 + 导出保留 CSS + 补齐引擎）。

---

## 11. 实际落地（v0.4.7 第 6 轮）

入口：**标题栏 → 功能 → 导入 HTML**。只选**单个 `.html` 文件**，导入成一个新项目（同时存进工程目录）。

### 11.1 管线（lib/htmlImport.ts）

1. 主进程 `html:pick` 选文件并按 `<meta charset>` 解码（UTF-8 / GBK 等）；带 BOM 也能读。
2. `DOMParser` 解析；`<link rel=stylesheet>` 读取后**内联为 `<style>`**（`@import` 递归展开、保留 media）。
3. CSS 的 `url(...)`（背景图 / 字体 / 音视频 / 滤镜）递归读取 → 存进素材缓存 → 改写成 `bc-img://asset/<hash>.<ext>`。
4. `<script src>` 读取后**内联**（去掉 integrity / crossorigin）；内联脚本、JSON-LD、importmap 保留。
   `<script type="module">`（外链/内联）的**相对 import 会递归读取依赖、转成 `data:` URL 内联**，importmap 映射到的
   本地模块同样内联（所以 file:// / 原目录的 ES module 也能在沙箱 iframe 里跑）。
5. HTML 资源属性：`img/src`、`srcset`、`video/audio src`、`poster`、`object data`、`embed src`、
   `link rel=icon`、SVG `<image href>`、行内 `style` 的 `url()`，全部按 2~4 同样处理。
6. 保留原 `<head>`（去掉 `charset` meta、会拦脚本的 CSP meta、会跳转的 refresh meta），并补一个
   `<base href=原始地址>`，让内联后的 module `import './x.js'` / `script` 里 `fetch('data.json')` 仍按原站解析。
7. body → 场景树：常见块级/行内标签映射成 `SceneElement`（保留 class / id / style 原文）；
   `svg`、`canvas`、自定义元素、带 `data-*`/`aria-*`/`target` 等复杂属性的元素、混合内容、
   以及 body 里的 `script` / `style` → **原始 HTML 块**（`type: 'html'`，整段 outerHTML 原样输出，位置不变）。
8. 所有读到的字节存进素材缓存；记进 `scene.embeddedAssets` 与 `scene.projectAssets`（带 `fromHtml` /
   `fromDataUri` / `label`），所以素材栏能显示、画布没引用也不会自动消失。
9. 结果写进新工程：`scene.importedDoc = { headHtml, scripts, htmlAttrs, bodyAttrs, stats… }`；
   原 `root` 仍有可编辑元素树。画布用 iframe 渲染 `exportHTML(scene)`（与预览/导出同一份 HTML），
   通过 `data-bc-id` + 注入脚本 `postMessage` 把点击桥接回编辑器选中。

### 11.2 当前能力 / 边界（如实说明）

- **完全支持**：外链/内联 CSS（`@import`、媒体查询、变量、伪元素、动画、flex/grid、滤镜）；
  外链/内联 JS（默认运行，工具栏「脚本开/关」可关）；base64 图片与普通图片、字体；SVG（原始块）；
  Canvas / WebGL（原始块 + 脚本运行）；复杂页面整页保真渲染。
- **可编辑**：常见标签且只带 class/id/style 的元素 → 右侧属性面板可改文字/属性/样式；
  SVG / Canvas / 自定义元素等原始块不逐元素编辑（但原样输出、可整块挪动）。
- **行内 style（第 7 轮起）**：解析进元素自己的 `style`（camelCase，padding/margin/border-radius/border 等简写展开成
  面板口径的长写），右侧「CSS 样式属性」可见可改；`!important`、复杂 `background`、`font` 简写等模型表达不了的
  才留在 `attrs.rawStyle` 原样输出。带原行内样式的元素导出时仍按行内优先级输出（`attrs.keepInline`），不生成类规则。
- **原页面样式基线（第 7 轮起）**：只带 class 的元素也会在导入时匹配原样式表的普通规则（`el.matches` + 特异性+
  先后顺序；`@media`/`@container`/`:hover` 等不进来），命中声明存进 `SceneElement.importedStyle`，只供右侧面板
  显示与取值。导出器**不读** `importedStyle` —— 外观仍由原样式表决定；在面板里改一个属性写进 `node.style` 覆盖层，
  导出时按行内样式输出，于是能盖过原 CSS，未改的部分（含响应式/伪类/变量）一点不动。
- **相对路径 / 根相对路径（第 7 轮修）**：本地导入的站点根 = **HTML 文件所在目录**；`/assets/index.css`、
  `/assets/index.js`、CSS 里 `url("/img/…")`、JS 里 `import "/assets/chunk.js"` / `new URL("/assets/…", import.meta.url)`、
  `<base href="/">` 都按站点根解析，不再落到磁盘根。`src.baseUrl` 来自主进程 `pathToFileURL()`（已编码），
  导入器不再二次 `encodeURI`（避免 `%20` → `%2520`）；只有缺 `baseUrl` 退回 `src.path` 时才自己拼 `file://` 并逐段编码。
  `<link rel=modulepreload|preload|prefetch…>` 在单文件内联后没有意义且会残留 /assets 悬空引用，导入时移除。
  CSS/图片/字体已提取进素材，不依赖原目录；脚本里运行时 `fetch` 相对资源走 `<base href>`，需要能访问原站
  （本地 `file://` 下跨域加载可能被浏览器拦；脚本里根相对 fetch 仍受浏览器 file:// 根解析限制）。
- **逐元素差量补齐**（第 10 节所述 computed 差量）仍是后续增强；当前以“原样式表原样保留”为主，
  所以**不改的地方按原站渲染**；改结构/类后可能需自己在右侧面板调。
- **不抓取**：`<iframe>` 内的跨域文档、`<link rel=preload>` 指向的资源、`srcset` 的多候选只取候选地址，
  其余不额外下载。失败清单在导入结果里列出。

### 11.3 素材栏约定

- 项目素材栏 = 画布引用 ∪ `embeddedAssets` ∪ **`projectAssets`（粘性名单）**；
- 只要素材被画布引用过（或被 HTML 导入提取）就记进 `projectAssets`：**画布删掉图片元素后卡片仍在**，
  只有用户手动「从工程里移除」（或从素材库删除）才消失；保存工程时 `projectAssets` 里的字节也会打进 `.bcproj`；
- HTML 导入的图片：普通外链/本地图片卡片带蓝色 `H` 小标；base64 / data: 图片卡片用紫色
  「HTML 内嵌」徽标 + 左侧紫色条 + 淡紫底区分（悬停信息卡显示「来自 HTML 导入（内嵌 base64 图片）」），缩略图照常显示。

### 11.4 验收

`tests/e2e/probe-v047-import.mjs`（19 条）：功能菜单入口 → 导入弹窗 → 外部 CSS（@import / url）/ 外部 JS 内联 /
module 相对 import 内联 → base64/普通图片进素材 → SVG/Canvas 原始块 → 画布 iframe 运行时 computed style / JS 执行 /
Canvas 绘制 → 点击选中桥接 → 素材栏特殊徽章 → 删元素后卡片保留（导入素材 + 普通素材）→ 脚本开关 → 无 page 错误。
第 7 轮新增 `tests/e2e/probe-v047-import-url.mjs`（20 条）与单测 `tests/unit/html-import-url.test.mjs`（30 条）、
`tests/unit/inline-style.test.mjs`（27 条），覆盖见第 12 节。

## 12. 第 7 轮（2026-12-31）：根相对路径修复 + 原页面样式可读可改

> 用户反馈：「导入的页面找它的 css 和 js 根本找不到，css 和 js 写的是相对路径，但是全部都好像看成绝对路径的了，
>   导入失败。导入的网页没有一个是有样式属性的，一个都没有，这个你再反复测试修复。」

### 12.1 根因

1. **根相对引用落到了磁盘根**：`new URL('/assets/index.css', 'file:///E:/站点/dist/index.html')` 得到
   `file:///E:/assets/index.css`（磁盘/盘符根），而不是 `dist/assets/index.css`。Vite / CRA 等构建产物默认就是
   `/assets/index-xxx.css`、`/assets/index-xxx.js`，所以 CSS/JS 全部读取失败，页面自然一点样式都没有。
2. **`<base href="/">` 同理**：原代码 `new URL('/', fileUrl)` → `file:///`；而且处理完不回写 `<base>`，导出页/srcdoc 里
   仍按 `/` 解析。Vite 的 `index.html` 很常见这一行。
3. **二次编码**：主进程 `html:pick` 已用 `pathToFileURL()` 编码（空格 → `%20`），上一版在渲染层又 `encodeURI(baseUrl)`
   → `%2520`，带空格/中文的目录直接全部找不到。
4. **样式属性面板为空**：映射出的元素 `style` 恒为 `{}`（原行内 style 只塞进 `attrs.rawStyle`；类样式只存在原样式表里），
   右侧「CSS 样式属性」按 `node.style` 判断显示，于是任何元素都显示"暂未添加特殊样式"。

### 12.2 修复（按文件）

- `src/shared/htmlImportUrl.ts`（新，零依赖纯函数，渲染层与 Node 单测共用）：
  `pathToFileUrlLoose`（逐段 percent-encode，盘符/UNC/中文/空格/#/? 都正确）、`normalizeImportBaseUrl`
  （已有 `baseUrl` 只做 URL 规范化、绝不二次编码；缺 baseUrl 才用 path 自己拼）、`siteRootOf`
  （本地导入 = HTML 所在目录）、`resolveImportRef`（根相对 → siteRoot；相对 → 传入 base；`//cdn` → https；
  远程 http(s) 走标准语义；反斜杠归一）。
- `src/renderer/lib/htmlImport.ts`：所有 `new URL(ref, base)` 统一改走 `resolveImportRef`（外链 CSS/JS、CSS
  `@import` 与 `url()`、HTML 资源属性、srcset、iframe、行内 style url、module 说明符、importmap）；
  `<base href>` 结果回写为绝对地址；补的 `<base>` 也保证是真实目录。`rewriteModuleSpecifiers` 新增
  `new URL("/assets/…", import.meta.url)` 的资产内联（读二进制 → `data:` URL），并移除 modulepreload/preload/
  prefetch/preconnect/dns-prefetch 提示链接。元素映射：原行内 style → `parseInlineStyleToScene` → 元素 `style`；
  模型表达不了的留 `rawStyle`；每个可编辑元素标 `attrs.keepInline='1'`；计算并挂 `importedStyle`（原样式表命中声明）。
- `src/shared/inlineStyle.ts`（新）：行内 style 解析（顶层分号/冒号/空白拆分，引号/括号感知）、camelCase 转换、
  padding/margin/border-radius/border/border-width-style-color 简写按面板口径展开、纯色 background → backgroundColor；
  `!important` / 复杂 background / font 简写 / 椭圆圆角 → rest 原样保留。
- `src/renderer/lib/importedStyle.ts`（新）：`collectImportedStyleRules` 用构造式 `CSSStyleSheet.replaceSync`
  解析各 `<style>`（只收 SCHEMA 认识的字段；`@supports`/`@layer` 展开，`@media`/`@container`/`@keyframes` 跳过）；
  `computeImportedBaseline` 用 `el.matches` + 特异性 + 先后（`!important` 优先）算元素命中的原页面样式；
  动态伪类/伪元素不参与基线（交给原 CSS 生效）。
- `src/renderer/lib/types.ts`：`SceneElement.importedStyle?: ElementStyle`（只读基线，不参与导出）。
- `src/renderer/lib/styleClass.ts` + `exporter.ts`：`keepInline` 的导入元素不生成类规则 —— `node.style` 走行内
  （原行内样式的值 + 用户修改的覆盖层），同 class 不同行内值的元素互不覆盖；`inlineCss` 与 `rawStyle` 合并成**一个**
  `style` 属性输出（以前两个 style 属性是非法 HTML，浏览器只认第一个）。
- `src/renderer/store/scene/style.ts`：`getEffectiveStyle` 把 `importedStyle` 作为基线、`node.style` 覆盖其上
  （响应式层照旧叠加）；没有 `importedStyle` 的普通元素行为不变。
- `src/renderer/components/inspector/ElementPropsBody.tsx`：`styleForPresence` 计入 `importedStyle`，
  于是右侧「CSS 样式属性」列出原页面样式（行/值/可改）；改为使用 `getEffectiveStyle` 的行组件自动读到基线值。
- `src/renderer/store/sceneStore.ts`：`removeVisibleProp` 同时把该属性从 `importedStyle` 去掉（否则删了行会立刻"复活"；
  原 CSS 仍在页面里生效，想改外观请在面板里设新值或用全局 CSS）。

### 12.3 验收

- 新探针 `tests/e2e/probe-v047-import-url.mjs`（20/20）：构造 Vite 风格 dist（`<base href="/">`、`/assets/index-test.css`、
  module `/assets/index-test.js` → import `/assets/chunk-helper.js`、`@import "/assets/extra.css"`、`url("/img/bg.png")`、
  `/assets/logo.bmp`、`new URL("/assets/pic.bmp", import.meta.url)`、modulepreload/preload、目录名带中文+空格）→
  无失败项；CSS/JS/图片/字体路径全部命中 dist；iframe 里 computed style / JS / Canvas / 图片真生效；
  行内 style 进元素 style 并在右侧出现 padding/letterSpacing 行且可改成 9px 实时生效；
  只带 class 的 `h1.title` 带 importedStyle（color/fontSize/fontWeight）并在右侧出现对应行；
  iframe 缩到 480px 时原 `@media (max-width:500px)` 仍把标题变红（基线不锁死响应式）；
  在面板把 h1 的 fontSize 改成 40 → 写进 node.style、iframe 字号 40px 且原 color 保留。
- 单测：`tests/unit/html-import-url.test.mjs` 30/30、`tests/unit/inline-style.test.mjs` 27/27（已加进 `pnpm test:unit`）。
- 回归：`probe-v047-import` 19/19、`probe-inspector` 20/20、`probe-v045-props` 4/4、`probe-v047-pages` 82/82、
  `probe-v047-export` 17/17、`probe-v047-assets` 57/57、`probe-css-domains` 7/7、`probe-arch` 28/28。

### 12.4 已知边界

- 本地导入的站点根按「HTML 文件所在目录」推断：`dist/index.html` 没问题；如果选的是 `pages/about.html` 这类子目录页面，
  根相对 `/assets/...` 会找 `pages/assets/...` 而不是项目根 —— 先选根目录的 `index.html` 导入。
- 基线只收原样式表里**直接命中**该元素的普通规则；继承来的字体/颜色、`@media`/`:hover` 等状态不列在面板里
  （它们仍由原 CSS 生效）。基线不参与导出。
- 删除面板里的基线属性只会从面板移除显示，不会去改原样式表；要真正去掉外观请设覆盖值或用「页面 CSS / 全局 CSS」。
- 脚本运行时 `fetch('/api/...')` 之类的根相对请求仍受 `file://` 协议限制（浏览器会把 `/` 解到盘符根）；
  静态资源已提取/内联，不依赖原目录。多 HTML 文件站点导入仍未做（P6 待办）。
