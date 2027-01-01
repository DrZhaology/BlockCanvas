# GitHub Releases 多语言发布说明 · 可行性分析

> 对象：BlockCanvas（`DrZhaology/BlockCanvas`，默认分支 `main`）  
> 核验日期：2027-01-01（Asia/Shanghai）  
> 范围：GitHub Release 正文（release body）的渲染能力与中英双语呈现方式。  
> 说明：这是一份可行性分析，**不是任何版本的发行说明，也不是正式 Release 正文**；本次没有创建、修改或发布 Release。
>
> **已定方案（2027-01-01）**：采用 **中文主体 + 英文摘要**。Release 正文以中文写本版要点、升级注意与下载指引；英文摘要放在正文末尾的 `<details>` 折叠块里，顶部用“中文 / English”徽章链接到 README 或独立说明。不追求在 Release 正文内做真正的按钮/标签切换。v0.4.7 的正式发行说明见 [发行说明/v0.4.7.md](../发行说明/v0.4.7.md)。

## 一、结论

1. **Release 正文是 GitHub 渲染的 Markdown，不是任意 HTML 页面。** 它支持 GitHub Flavored Markdown（GFM）的标题、列表、表格、代码、链接、图片等，也保留一小部分清理后的 HTML；不支持任意 CSS、JavaScript 或表单交互。
2. **不能在同一份 Release 正文里做真正的“按钮 / 标签页”中英切换。** 作者写的 `<script>`、`<style>`、`onclick`、内联 `style`、`class` 都不能用来控制显隐；GitHub 会清理这些内容，且 Release 页面没有给作者脚本的执行入口。
3. **可以用原生折叠块减少篇幅，但折叠不是切换。** `<details><summary>` 在 Release 正文中可用；默认收起英文、只显示中文，能避免“两种语言上下堆得很长”。普通的 `details` 各自独立，中文不会因英文展开而收起。
4. **最接近“切换”的原生做法是互斥手风琴，但仍不是标签页。** 2027-01-01 的 GitHub 公共 Markdown 接口实测显示，`<details name="…">` 的 `name` 会被保留；在支持该 HTML 特性的浏览器里，同名折叠块一次只展开一个。该用法不是 GitHub 对 Release 的官方承诺，需在草稿预览中确认后再考虑作为增强。
5. **可靠的语言导航是链接。** 在 Release 正文顶部放“中文 / English”徽章，点击跳转到 `README.en.md`、独立的英文版发行说明，或带完整语言切换的 GitHub Pages 页面。徽章看起来像按钮，本质仍是图片链接，不会在当前页切换。
6. **表格、折叠块、图片链接和徽章都能用。** GFM 表格可放在正文中，也可放在 `details` 内；`[![alt](../图片URL)](../目标URL)` 就是可点击的图片链接，徽章只是托管在 shields.io 等服务的图片。
7. **对 BlockCanvas 的建议：中文为主，英文给摘要与明确出口。** 延续现有 `README.md` 中文、`README.en.md` 英文的做法：Release 正文以中文写本版要点、升级注意与下载指引；英文用默认折叠的短摘要，顶部 English 徽章链接到 `README.en.md` 或独立的英文版说明。不要把两份完整长文都展开，也不必把完整英文正文塞进 Release。
8. **现阶段不需要 Wiki 或 GitHub Pages 来“解决 Release 切换”。** Wiki 仍是另一处 GitHub Markdown 内容，且与本仓库 `docs/`、应用内帮助中心分离；GitHub Pages 能做真正的 JS 标签切换，但只能作为独立页面链接过去，不能在 Release 内嵌。等英文文档站成为长期需求再投入。

## 二、依据与行为边界

### 2.1 核验方式

- 阅读 GitHub 官方文档正文（通过其文档正文接口与页面），核对 GFM、表格、标题锚点、自定义锚点和 `<picture>` 的说明。
- 2027-01-01 调用 GitHub 公共 Markdown 接口 `POST https://api.github.com/markdown`，参数为 `mode: "gfm"`、`context: "DrZhaology/BlockCanvas"`，用同一段测试文本对照清理前后的 HTML。
- 读取本仓库已发布的 v0.4.6 Release HTML，确认 Release 正文实际经过 Markdown 渲染（当时返回的 `body_html` 含 1 个 `<h1>`、12 个 `<table>`）；其 Markdown 正文约 12,771 字符。
- 核对本仓库 `README.md`、`README.en.md` 的当前语言入口与内容定位。

### 2.2 必须说明的边界

**“截至 2027 年”在本文中特指 2027-01-01 的核验时点，不覆盖 2027 年余下时间。** GitHub 的清理规则、页面模板和可用标签可能变化；本文不是对未来的保证。

此外：

- Markdown 接口返回的 HTML 会带有 `user-content-` 前缀以及 `<markdown-accessiblity-table>`、`<themed-picture>` 等平台包装；实际 Release 页面还会叠加标题锚点、样式和客户端行为。接口结果适合判断“哪些内容会被保留 / 清理”，**不等于最终页面的逐字节输出**。
- 本次没有发布测试 Release，因此 `details`、锚点和徽章在真实 Release 页面的最终外观，仍应以实际草稿预览为准；`details name` 的互斥行为尤其如此。
- 本文只分析 Release 正文。仓库里的 `README.md`、Wiki 与 GitHub Pages 是不同页面，规则不能混为一谈。

## 三、Release 正文到底支持什么

### 3.1 Markdown 层

Release 正文支持 GFM。对 BlockCanvas 有用的能力包括：

- 标题、段落、粗体、斜体、删除线、引用、分隔线、列表、行内代码与围栏代码块；
- 标准 Markdown 链接与图片；
- GFM 表格；
- 把 Markdown 表格写在 `<details>` 内（实测可正常渲染）。

官方参考：[GitHub 的基本写作和格式语法](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax)、[表格](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/organizing-information-with-tables)、[GFM 规范](https://github.github.com/gfm/)。

### 3.2 HTML 子集（截至 2027-01-01 的实测）

| 写法 / 标签 | 结果 | 说明 |
| --- | --- | --- |
| `<details>`, `<summary>` | 保留 | 原生折叠控件；`open` 决定初始是否展开；`summary` 是可见标签 |
| `<details name="…">` | 名称被保留 | 面向同名互斥手风琴；详见第四节 |
| `<kbd>`, `<sub>`, `<sup>` | 保留 | 官方文档自身也使用这些标签 |
| `<mark>`, `<ins>`, `<del>`, `<strong>`, `<em>`, `<br>` | 保留 | 适合少量语义强调 |
| `<picture>` + `<source>` + `<img>` | 保留 | 官方明确支持 `<picture>`；接口输出中图片地址会被平台重写 |
| `<a href>`, `<a name>`, `id` | 保留 | 用于链接与锚点；接口会给自定义锚点加前缀，实际页面按官方规则使用即可 |
| `<p align="…">`、`<div>`、`<span>` | 基本标签保留 | `align`、`id` 可用；但作者写的 `style` / `class` 会被清掉 |
| `<table>` 等表格 HTML | 基本保留 | 平台会包一层可访问性包装；日常内容优先用 Markdown 表格，避免手写复杂表格 |
| `<script>`, `<style>`, `<iframe>` | 不执行 / 被中和 | 实测接口把这三类内容按文本处理，而不是作为可执行标签；不能靠它们实现样式、脚本或嵌入 |
| `onclick`, `onerror` 等事件属性 | 移除 | 不能绑定点击、加载等事件 |
| 内联 `style`、作者自写 `class` | 移除 | 不能在 Release 内自定义颜色、布局、隐藏状态或按钮样式；平台自己添加的类和样式除外 |
| `<button>`, `<form>`, `<input>` | 标签被移除，文字保留 | 不能形成可操作按钮或表单；即使看起来有文字也不是控件 |
| `<video>`, `<audio>`, `<svg>`（原始 HTML） | 本次测试中被移除 | 不要把任何媒体、矢量图或嵌入代码当作 Release 正文能力 |
| `target="_blank"` | 被移除 | 作者不能可靠规定新窗口打开；让链接按 GitHub 默认行为打开即可 |

**一句话：** 能用的是“Markdown + GitHub 清理后的限定 HTML + 平台自己的增强”，不是“把网页粘进来”。

### 3.3 锚点与页内跳转

GitHub 官方文档明确支持两种锚点：

1. **标题自动锚点**：字母转小写、空格转连字符、标点移除、重复标题追加数字后缀；标题文字或顺序改变后，旧链接可能失效。
2. **自定义锚点**：用 `<a name="unique-anchor-name"></a>` 指定位置，再用 `[文字](#unique-anchor-name)` 链接过去。自定义锚点不会进入文档的 Outline / 目录。

来源：[Basic writing and formatting syntax → Section links / Custom anchors](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#section-links)。接口实测中，`<a name>` 与 `<a href="#…">` 都保留。

对 BlockCanvas 有用的做法：

- 关键语言区使用稳定的自定义锚点，例如 `<a name="release-zh"></a>`，不依赖标题文字自动生成的锚点；
- 顶部语言徽章可以让中文徽章跳到“中文说明”锚点；
- **不要把 English 徽章指向一个默认收起的 `<details>` 内部并假定页面会自动展开**。英文摘要可折叠；English 徽章应指向外部可见的英文说明，或直接由用户点击 `summary` 展开。

关于相对路径：README 等仓库 Markdown 文件支持相对于当前文件的链接；Release 正文不是仓库 Markdown 文件。为减少分支、目录和页面基准差异，Release 中指向仓库文档的链接一律写成完整的 `https://github.com/DrZhaology/BlockCanvas/blob/main/…`。

### 3.4 图片链接与徽章

可点击图片的 Markdown 写法是：

```markdown
[![中文（当前语言）](https://img.shields.io/badge/图像参数)](https://example.com/target)
```

也可写成 `<a href="../…"><img src="../…" alt="…"></a>`。实测输出保留为“链接包图片”，所以：

- 徽章可做语言入口、文档入口、版本状态展示；
- 图片的 `alt` 文本要写清楚语言/用途，方便读屏和图片加载失败时阅读；
- 徽章依赖外部图片服务和网络，不是 GitHub 原生按钮，也没有点击后的页内状态变化；
- `?style=for-the-badge` 是徽章图片 URL 的参数，不是给页面加 CSS 的入口。

## 四、为什么不能做真正的按钮 / 标签切换

真正的“中文 / English”标签页至少需要三件事：两套内容、点击后改变哪套可见、对应的视图状态（以及可选的 CSS/JS 样式）。Release 正文三条都不满足：

- 没有作者可控的 JavaScript；`script` 与事件属性不执行。
- 没有作者可控的 CSS；`style` 与 `class` 被清理，无法用 `display:none`、`:checked`、`:target` 等技巧控制语言显隐。
- `<button>` / 表单标签被清理；即使文字保留也不是可点击控件。
- 普通链接和锚点只负责导航/滚动，不会隐藏另一种语言。
- `<details>` 只提供浏览器原生的折叠/展开，不提供“标签页”、“语言状态”或 URL 查询参数。

### 唯一接近的例外：`<details name>` 互斥折叠

2027-01-01 的公共 Markdown 接口实测中，输入 `<details name="language">` 后输出保留了 `name`（平台加 `user-content-` 前缀）。同名 `details` 在支持该 HTML 特性的浏览器中一次只允许一个展开：可以给中文块 `open`，英文块不放 `open`；用户点开英文时中文自动收起，视觉上接近切换。

但仍有四点限制：

1. 它仍是**手风琴折叠**，不是横向 tab 栏：两个 `summary` 标签都会一直显示，没有真正的 tab 语义和按钮样式。
2. 无法用自定义 CSS 把它做成标签条，也无法让“当前语言”在刷新后或通过链接参数保持。
3. 它未出现在 GitHub 关于 Release / Markdown 清理的官方文档中；不同浏览器对 `details[name]` 的支持不同，旧浏览器会退化为两个独立折叠块。
4. 本次只验证了 Markdown 接口保留属性，未发布真实 Release 验证最终页面行为。

因此可以把它当作**带动画的降级增强**，但不应作为唯一语言入口；正式推荐仍是“中文正文 + details 英文摘要 + 外部 English 链接”。

## 五、可行替代方案对比

| 方案 | 是否能在一页内“切换” | 优点 | 缺点 / 代价 | 适用场景 |
| --- | --- | --- | --- | --- |
| **A. 中文正文 + 默认收起的英文 `<details>` 摘要** | 否；只是展开/收起英文摘要 | 原生、无额外站点、改动小；中文读者零干扰 | 中文始终显示；互不排斥；无法自定义外观；展开后仍会变长 | 英文只是短摘要/要点时；作为主推荐的一部分 |
| **B. 语言徽章 / 链接到独立文档（README.en.md 或逐版本英文说明）** | 否；点击后离开 Release 或跳到另一文档 | 两种语言真正分开；Release 保持简短；可长期维护；与现有双语 README 一致 | 需维护两处内容并保持同步；目标文件必须先合入 `main`；不是页内切换 | **BlockCanvas 现阶段首选** |
| **C. 中文、英文两段全文，顶部加锚点跳转** | 否；只滚动定位 | 单页即可读两种全文；无额外站点；搜索/打印友好 | 页面仍然很长；两种语言全文重复；锚点会变；移动端浏览负担大 | 必须留在同一页看全文、且能接受长文 |
| **D. GitHub Wiki 英文页** | 否；Wiki 也是 GitHub 内容页 | 适合长篇手册，可独立组织页面 | 与本仓库 `docs/`、应用内帮助中心割裂；额外维护与权限；不能提供 JS 标签切换 | 社区维护的长篇手册；本项目当前无必要 |
| **E. GitHub Pages 上做真正的 JS 语言标签** | 可以（在 Pages 页面内） | 完全可控的 HTML/CSS/JS；可做无障碍 tabs、记住选择、`?lang=` 深链 | 需要新建/部署/维护站点；Release 只能链接，不能用 `<iframe>` 内嵌；成本最高 | 多语言文档站成为长期产品，或必须“点一下原地切换”时 |
| **F. `<details name>` 互斥手风琴（增强尝试）** | 近似；一次只展开一个 | 不依赖 JS，最接近原生切换 | 非官方承诺、非 tab UI、无样式/状态控制、可能有浏览器兼容差异 | 想减少折叠块同时展开的数量，且愿意先做草稿实测 |

补充说明：

- **B 里的“徽章”与“链接”是同一方案的两部分**：徽章是外观，链接是行为。它可以非常像按钮，但不会切换当前 Release，只会把你带到另一个地址。
- **C 的锚点**应优先使用自定义 `<a name>`，并接受“两种全文始终存在”的事实；若只是想省篇幅，A 比 C 更合适。
- **D 的 Wiki**适合独立的长文档空间，但 BlockCanvas 的文档已经是仓库文件、随应用提供帮助中心，并已有 `README.en.md`；再引入 Wiki 只会多一个内容源。
- **E 的 Pages**是唯一能真正做到“中文 / English 标签按钮、页面内切换”的方案，因为 [GitHub Pages 服务可以发布带 HTML、CSS 和 JavaScript 的站点](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)。但切换发生在 Pages 页面，不在 Release 正文里；Release 只能提供一个跳转链接。
- **F 不是取代 A–E 的方案**，而是 A 的原生增强，是否采用要看真实 Release 页面的草稿预览。

## 六、对 BlockCanvas 的具体建议

### 6.1 先承认现状

- `README.md` 以中文为主，页首已有中文 / English 语言徽章；`README.en.md` 已建立，其文档导航明确说明“详细文档目前仍为中文”，英文版主要承担概览与入口。这意味着当前不应在 Release 里承诺“完整英文文档已全部可用”。
- 已发布的 v0.4.6 Release 正文约 12,771 字符，本身已经偏长；如果直接把完整英文再堆在下面，阅读负担会明显增加，移动端尤其明显。
- 仓库当前在开发分支上推进，Release 中的文档链接应指向 `main` 上已经合入的版本；链接写好但目标尚未合入，是比排版更优先的 404 风险。

### 6.2 推荐落地方式

**默认推荐（当前阶段）：**

```text
Release 顶部：中文（当前语言）徽章 + English 徽章
Release 正文：中文摘要（本版要点 / 升级注意 / 已知问题 / 下载指引）
              + 指向完整中文发行说明的链接
              + 默认收起的英文摘要 details（3–5 条即可）
英文徽章：    README.en.md，或逐版本英文说明（如果有）
```

- 中文正文保持短而有行动性：说清“改了什么、要不要升级、升级前注意什么、去哪儿下载”。完整细节留在仓库的发行说明文档里，Release 只做入口。
- English 徽章必须指向一个**英文可见的目标**。如果暂时没有逐版本英文说明，就指 `README.en.md`，并在文案里写清这是 English README，不要声称是“完整英文发行说明”。
- 折叠块只放英文摘要，默认不含 `open`；不要把完整英文全文藏进去再声称“英文版已完整提供”。
- 顶部英文徽章与折叠摘要并存时，摘要内仍给出完整英文说明链接，减少用户迷路。

**如果将来需要完整的英文发行说明：**

- 在仓库中增加与中文版对应的英文文件（例如 `docs/releases/` 下按版本配对，或沿用现有发行说明命名加 `.en` 后缀；关键是两种语言各自可链接、可审查、可同步）。
- Release 正文仍是中文摘要 + 简短英文摘要，顶部两个徽章分别指向两种语言的完整说明。不要把整篇英文全文再抄进 Release。
- 为翻译建立发布前检查：版本号、Breaking changes、已知问题、下载/校验说明是否两边同步。

**暂不推荐：**

- **GitHub Wiki**：它和仓库 `docs/`、应用内帮助中心不是同一内容链路；BlockCanvas 的文档本来就服务于桌面版/网页版帮助中心和仓库阅读，新增 Wiki 会增加维护源。
- **GitHub Pages**：只有在“必须页内切换且要记住语言”成为硬需求，或决定运营独立文档站时才做。做时把 Release 顶部 English 徽章链接到 Pages 的语言切换页，而不是尝试在 Release 中内嵌 iframe。
- **把 `<details name>` 当主方案**：除非先做草稿实测，并接受它不是标准 tab、没有外观和状态控制。当前阶段使用普通 `details` 更稳妥。

### 6.3 链接与发布检查

1. 外链写完整 `https://github.com/DrZhaology/BlockCanvas/blob/main/…`；如果 `README.en.md` 或英文发行说明尚未进入 `main`，先合入再发 Release。
2. 徽章使用明确的 `alt`；图片链接包 `a` 时保持目标 URL 可访问。
3. 不使用 `<script>`、`<style>`、`onclick`、`onerror`、自定义 `class` 或内联 `style`；不依赖 `target="_blank"`。
4. 必须使用 `<details>` 时：`summary` 写清“英文摘要 / 点击展开”，`details` 内 Markdown 前后留空行；中文正文不要放进默认折叠的块里。
5. 发布前在 GitHub 的 Release 草稿预览（或先发一个低风险的预发布）核对：折叠行为、顶部锚点、徽章图片、移动端宽度、英文链接是否 404、两种语言是否一致。不要把未验证的 `details name` 互斥行为当成可用功能写进发布说明。

## 七、可复用的 Release 描述骨架

> **这只是模板，不是任何现有版本的正式 Release 正文；请勿原样发布。** 发布前替换全部 `{{…}}` 占位符，删除模板注释，核对链接与事实。若没有英文全文，就让 `English说明URL` 指向 `README.en.md`，并把相关文案称为 “English README”。

```markdown
<!-- 多语言 Release 模板（占位符示例，不是正式发行正文）。
     发布前替换所有 {{...}}；链接必须是完整 https URL；不要加入脚本、自定义样式或点击事件。 -->

**BlockCanvas {{版本号}} · {{中文主题}}**  
{{发布日期}} · {{版本状态}}

<p>
  <a href="#release-zh"><img alt="中文（当前语言）" src="https://img.shields.io/badge/%E4%B8%AD%E6%96%87-%E5%BD%93%E5%89%8D%E8%AF%AD%E8%A8%80-2ea44f?style=for-the-badge" /></a>
  &nbsp;|&nbsp;
  <a href="../{{English说明URL}}"><img alt="English" src="https://img.shields.io/badge/English-switch%20language-6e7781?style=for-the-badge" /></a>
</p>

<a name="release-zh"></a>

## 中文说明 · {{版本号}}

> {{一句话概括本版主题}}  
> 完整说明：[{{中文说明标题}}](../{{中文完整说明URL}}) · English：[{{英文说明标题}}](../{{English说明URL}})

### 本版要点

- {{中文要点 1}}
- {{中文要点 2}}
- {{中文要点 3}}

### 升级与已知问题

- **升级前**：{{升级提示}}
- **已知问题**：{{已知问题；没有则写「无」}}

### 下载

- 安装包与校验值：见本页下方 **Assets**。
- 源码与历史版本：见本仓库 **Releases**。

<details>
<summary><strong>English summary</strong> — click to expand</summary>

**BlockCanvas {{版本号}} — {{English theme}}**

- {{English bullet 1}}
- {{English bullet 2}}
- {{English bullet 3}}

Full English notes: [{{英文说明标题}}](../{{English说明URL}})

</details>

---

中文完整说明：[{{中文说明标题}}](../{{中文完整说明URL}}) · English README：[README.en.md](https://github.com/DrZhaology/BlockCanvas/blob/main/README.en.md)
```

模板的设计取舍：

- **中文是主阅读路径**：标题、要点、升级注意都在默认可见区域。
- **中文徽章只跳到本页中文段**，English 徽章指向外部英文说明；不把徽章链接到默认折叠的块内部。
- **英文摘要默认折叠**：只在读者主动展开时出现，适合 3–5 条 TL;DR；完整英文说明通过链接提供。
- **全部链接用完整 URL**，不依赖 Release 页面的相对路径解析；也不依赖会被清理的 `target`、`class`、`style` 或脚本。
- `README.en.md` 链接以 `main` 为准；如当前 README 的改动尚未合入，发布前先完成合并或暂时去掉尚未存在的链接。

## 八、参考链接

- [GitHub Docs · About writing and formatting on GitHub](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/about-writing-and-formatting-on-github) —— GitHub 使用 GFM 进行站点写作与格式化的说明。
- [GitHub Docs · Basic writing and formatting syntax](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax) —— 表格外的基础语法、`<sub>` / `<sup>` / `<kbd>`、标题锚点、[自定义锚点](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#custom-anchors)、[Picture 元素](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#the-picture-element)。
- [GitHub Docs · Organizing information with tables](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/organizing-information-with-tables) —— 表格语法。
- [GitHub Docs · About READMEs](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes) —— README 的 Markdown 渲染、章节链接、相对链接规则。
- [GitHub Docs · About releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases) 与 [Managing releases in a repository](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository) —— Release 的描述字段、发布与草稿流程。
- [GitHub Docs · REST API endpoints for Markdown](https://docs.github.com/en/rest/markdown/markdown) —— 本次实测使用的 Markdown 渲染接口。
- [GitHub Docs · About wikis](https://docs.github.com/en/communities/documenting-your-project-with-wikis/about-wikis) —— Wiki 的定位与 GitHub Markdown 渲染。
- [GitHub Docs · What is GitHub Pages?](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) —— Pages 可发布带 HTML、CSS 和 JavaScript 的静态站点。
- [MDN · `<details>` HTML details disclosure element](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/details) —— `<details name>` 的互斥手风琴语义与浏览器行为参考。
- 本项目：`v0.4.6` Release 页面 <https://github.com/DrZhaology/BlockCanvas/releases/tag/v0.4.6>；`README.en.md` 当前声明详细文档仍以中文为主。
