// BlockCanvas · 场景模型类型定义
// 一切元素节点最终序列化进 SceneGraph，是单一数据源

export type ElementType =
  | 'div'
  | 'section'
  | 'header'
  | 'nav'
  | 'footer'
  | 'main'
  | 'article'
  | 'aside'
  | 'figure'
  | 'blockquote'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'p'
  | 'span'
  | 'strong'
  | 'em'
  | 'mark'
  | 'small'
  | 'code'
  | 'del'
  | 'sup'
  | 'sub'
  | 'img'
  | 'button'
  | 'a'
  | 'input'
  | 'textarea'
  | 'label'
  | 'ul'
  | 'ol'
  | 'li'
  | 'table'
  | 'caption'
  | 'thead'
  | 'tbody'
  | 'tfoot'
  | 'tr'
  | 'th'
  | 'td'
  | 'figcaption'
  | 'hr'
  | 'br'
  | 'form'
  | 'pre'
  // v0.4.5：媒体元素
  | 'video'
  | 'audio'
  /**
   * v0.4.7：嵌入第三方应用（iframe）。
   * 与普通容器不同：**没有子元素**，内容全在 attrs.src（网址）或 attrs.srcdoc（粘贴的嵌入代码）里；
   * 画布上渲染成"占位外壳 + 惰性 iframe"，导出/预览时是真正的 <iframe>。
   */
  | 'iframe'
  /**
   * v0.4.7 第 6 轮：原始 HTML 块（逆向导入用）。
   * 复杂到场景树表达不了的东西（svg / canvas / 自定义元素 / 内联脚本…）整块保留原始 outerHTML，
   * 导出时原样输出。只在导入项目的运行时画布里渲染（CanvasNode 不处理它）。
   */
  | 'html';

// 自闭合元素：无 children，渲染与导出都需特殊处理（Canvas.tsx 和 exporter.ts 共用）
export const SELF_CLOSING_TAGS: ReadonlySet<ElementType> = new Set(['img', 'input', 'hr', 'br']);

/**
 * 媒体元素（v0.4.5）：<video> / <audio>。
 * 画布上按"没有子元素"渲染，但**导出时必须有闭合标签**（`<video src=…></video>` 才合法），
 * 所以不要把它们塞进 SELF_CLOSING_TAGS —— 否则导出的 HTML 会少了闭合标签。
 */
export const MEDIA_TAGS: ReadonlySet<ElementType> = new Set(['video', 'audio']);

// 文本独占元素：有开闭标签，但 textarea 不允许 ReactNode 子元素，只能放文本内容
// （避免 textarea 走递归 children 分支渲染崩溃）
export const TEXT_ONLY_TAGS: ReadonlySet<ElementType> = new Set(['textarea']);

// 容器型元素：可接受子元素（用于元素面板分组与"插入到此容器"判断）
export const CONTAINER_TAGS: ReadonlySet<ElementType> = new Set([
  'div', 'section', 'header', 'nav', 'footer', 'main', 'article', 'aside',
  'figure', 'blockquote', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'form'
]);

// 默认块级容器（block 显示模式）：这些元素在 HTML 规范中默认就是 block 级
// 用于属性面板：首次添加样式时自动注入 display:block，消除行内样式显示问题
export const BLOCK_LEVEL_TAGS: ReadonlySet<ElementType> = new Set([
  'div', 'section', 'header', 'nav', 'footer', 'main', 'article', 'aside',
  'figure', 'blockquote', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'hr', 'pre', 'iframe'
]);

// 文本型元素：可有 text 内容，且在面板里允许编辑文字
export const TEXT_TAGS: ReadonlySet<ElementType> = new Set([
  'h1', 'h2', 'h3', 'h4', 'p', 'span',
  'strong', 'em', 'mark', 'small', 'code', 'del', 'sup', 'sub',
  'button', 'a', 'label', 'figcaption', 'caption', 'blockquote', 'th', 'td'
]);

// 阶段0只动 background-color；这里预留完整字段方便阶段2直接补
export interface ElementStyle {
  // —— 基础尺寸 ——
  width?: string;
  height?: string;
  minHeight?: string;
  minWidth?: string;
  maxHeight?: string;
  maxWidth?: string;

  // —— 内边距 padding（4 边拆分）——
  paddingTop?: string;
  paddingRight?: string;
  paddingBottom?: string;
  paddingLeft?: string;

  // —— 外边距 margin（4 边拆分）——
  marginTop?: string;
  marginRight?: string;
  marginBottom?: string;
  marginLeft?: string;

  // —— 边框宽度（4 边拆分）——
  borderTopWidth?: string;
  borderRightWidth?: string;
  borderBottomWidth?: string;
  borderLeftWidth?: string;
  borderStyle?: string;
  borderColor?: string;
  // —— 圆角（4 角拆分）——
  borderTopLeftRadius?: string;
  borderTopRightRadius?: string;
  borderBottomRightRadius?: string;
  borderBottomLeftRadius?: string;

  // —— 颜色 / 不透明度 ——
  backgroundColor?: string;
  color?: string;
  opacity?: string;

  // —— 字体 ——
  fontSize?: string;
  fontWeight?: string;
  fontFamily?: string;
  lineHeight?: string;
  textAlign?: string;
  letterSpacing?: string;

  // —— 阴影 ——
  boxShadow?: string;
  textShadow?: string;

  // —— 定位 ——
  position?: string;
  top?: string;
  right?: string;
  bottom?: string;
  left?: string;
  zIndex?: string;

  // —— Flex & Grid 布局 ——
  display?: string;
  flexDirection?: string;
  justifyContent?: string;
  alignItems?: string;
  gap?: string;
  rowGap?: string;
  columnGap?: string;
  flexWrap?: string;
  alignContent?: string;
  alignSelf?: string;
  justifySelf?: string;
  flexGrow?: string;
  flexShrink?: string;

  // —— Grid 特有 ——
  gridTemplateColumns?: string;
  gridTemplateRows?: string;
  gridAutoFlow?: string;
  justifyItems?: string;
  gridColumn?: string;
  gridRow?: string;

  // —— 其他 ——
  overflow?: string;
  cursor?: string;
  boxSizing?: string;
  textDecoration?: string;

  // —— 表格专属（v0.4.3 表格编辑页：CSS 单独适配）——
  borderCollapse?: string;   // collapse | separate
  borderSpacing?: string;    // 如 "0px" / "2px 6px"
  tableLayout?: string;      // auto | fixed
  captionSide?: string;      // top | bottom
  emptyCells?: string;       // show | hide
  verticalAlign?: string;    // top | middle | bottom | baseline（单元格垂直对齐）
  whiteSpace?: string;       // normal | nowrap | pre …（单元格是否折行）
  wordBreak?: string;

  // —— img 属性（不是 CSS，依附 style 但不进 <style> 块）——
  src?: string;
  alt?: string;

  // 索引签名：兼容未来扩展（如 hover 状态、animation 等）
  [key: string]: string | undefined;
}

/** 富文本片段（v0.4.4d）：一段文字 + 它自己的内联样式；用于"只给选中的一小段文字加粗/改色" */
export interface TextRun {
  text: string;
  /** 该片段的内联样式（会输出成 <span style="…">…</span>，不走 CSS 选择器） */
  style?: ElementStyle;
}

export interface SceneElement {
  id: string; // UUID，稳定
  type: ElementType;
  text?: string; // 文本内容（h1/p/button 等用）
  /**
   * 富文本片段（v0.4.4d）：非空时优先于 text 渲染 —— 每段可带自己的内联样式。
   * 约束：`runs.map(r => r.text).join('') === text`（始终保持 text 是拼接结果，便于搜索/编辑）。
   */
  runs?: TextRun[];
  children: SceneElement[]; // 流式布局：子元素按数组顺序堆叠
  style: ElementStyle; // 内联样式
  /**
   * v0.4.7 第 7 轮：HTML 导入元素的「原页面样式基线」——原样式表里命中该元素的声明（只读展示用）。
   * 不参与导出：外观仍由原样式表决定；用户在面板里的修改写进 style（覆盖层，导出时按行内样式输出）。
   */
  importedStyle?: ElementStyle;
  attrs?: {
    // HTML 原生属性（非 CSS）
    className?: string;
    id?: string;
    href?: string;
    placeholder?: string;
    typeAttr?: string;
    // 智能关系选择器：例如 ".hero > h1"、".card > p:first-of-type"
    // 设置后元素自身无需再起 class，导出直接生成对应后代/子代选择器规则
    relSelector?: string;
    [key: string]: string | undefined;
  };
  // 用户从"+ 添加属性"主动加过的 schema key 列表。
  // 即使对应 style 值被清空为空字符串，也保留在列表里 → 行不消失。
  // "×" 删除按钮显式调 removeVisibleProp 才从列表移除并清空 style。
  visibleProps?: string[];
  hidden?: boolean;
  locked?: boolean;
  /**
   * v0.4.3 表格：这张 <table> 是否参与「导出前体检」（缺省 = 不参与）。
   * 表格一格一个 td/th，正常做表格既不给格子起类名也不写 CSS，参与体检只会刷出一堆
   * "未命名元素"把真问题淹掉 —— 所以默认跳过；表格编辑器右侧面板的开关可把它打开。
   * 纯编辑器侧标记，**不进导出**（导出器只认 type/style/attrs/children 与几个白名单属性）。
   */
  healthCheck?: boolean;
  // 子元素样式（关系选择器）：作用于该元素内部、匹配 sel 的后代/子代元素。
  // sel 支持 标签（p / h2 / a）、.类名、组合与空格（后代）、>（子代），如 ".card > p"。
  // css 存声明文本（编辑保真）；渲染/导出统一生成 `.父类名 sel { ... }` 规则。
  childStyles?: { sel: string; css: string }[];
  // 伪类样式：key 为伪类名（hover/active/focus/link），value 为该状态下的样式覆盖
  pseudoStyles?: Record<string, ElementStyle>;
  // 响应式断点样式覆盖（阶段 4・三断点体系）：
  // 电脑端（Desktop, >768px）为基准源 (style 字段)；
  // 平板（Tablet, ≤768px）与手机（Mobile, ≤480px）记录覆盖差异属性
  responsive?: {
    tablet?: ElementStyle;
    mobile?: ElementStyle;
  };
}

export type Breakpoint = 'desktop' | 'tablet' | 'mobile';

export const BREAKPOINTS = ['desktop', 'tablet', 'mobile'] as const;

/**
 * 多页工程的一页（v0.4.7 第 4 批）。纯逻辑见 `src/shared/scenePages.ts`。
 *
 * ⚠ 只有**多页**（≥2 页）或用户改过唯一那页的名字/路径时，`pages` 才会写进工程文件；
 *   单页工程的 scene.json 形状和 v0.4.6 完全一致（`root` 就是唯一那页）。
 */
export interface ScenePage {
  id: string;
  /** 页栏上显示的名字，如「首页」「关于我们」 */
  name: string;
  /** 导出时的文件名，如 `index.html` / `about.html`（多页导出时靠它连页面间链接） */
  path: string;
  // 第 20 批 · 页面元信息（三项都是**可选**，老工程读进来没有这些键 = 全用默认）：
  //   title → 导出成 <title>（空 = 用 name）
  //   desc  → 导出成 <meta name="description">
  //   icon  → favicon（本机绝对路径 或 http(s) URL；空 = 用 site.globalIcon）
  // 这里是 src/shared/scenePages.ts 的 ScenePage 的镜像 —— 两边**必须逐字段对齐**，
  // 否则 store 里的 SceneGraph.pages 和纯逻辑层的页表就成了两种类型（as 强转能过但会静默丢字段）。
  title?: string;
  desc?: string;
  icon?: string;
  root: SceneElement;
}

/** 工程素材名单里的一条（embeddedAssets = 用户主动嵌入；projectAssets = 已进入项目素材栏、长期保留） */
export interface ProjectAssetRef {
  name: string;
  src: string;
  originalPath?: string;
  /** v0.4.7 第 23 批（方案 R）：零复制引用 —— 含 data URI 的原文件 / 源地址 / 源类型 / hash */
  inlineSourcePath?: string;
  sourceKind?: 'file' | 'html-inline' | 'url' | 'global' | 'embedded';
  sourceUrl?: string;
  hash?: string;
  mime?: string;
  bytes?: number;
  compressed?: boolean;
  /** v0.4.7 第 6 轮：这个素材来自「导入 HTML」（素材栏给特殊标记） */
  fromHtml?: boolean;
  /** 来自 HTML 里的 base64 / data: URI —— 素材栏用「HTML 内嵌」样式 */
  fromDataUri?: boolean;
  /** 导入时的友好显示名（如「内嵌图片 1.png」） */
  label?: string;
  /** v0.4.7 第 23 批收尾：原始文件名（冻结/重定位后仍显示人话名字） */
  originalName?: string;
  /** 用户显式冻结到项目：保存时字节写进 .bcproj（只有这一项才在 ref 模式打包） */
  frozen?: boolean;
}

/**
 * v0.4.7 第 6 轮：HTML 逆向导入的“页面级原文”。
 *
 * 为什么不是“每个元素一份行内样式”：用户要的是 C 模式（保留 CSS）——把原 `<style>` / 外链 CSS
 * 原文收在这里，导出时原样写回 `<head>`，元素只保留原 class/id，浏览器按**原样式表**重新计算。
 * 脚本同理单独存（部分在 head、部分作为原始块留在 body 原位，保证执行顺序）。
 */
export interface ImportedDoc {
  version: 1;
  /** v0.4.7 第 23 批（#5）：JS 静态引用的本地资源路径 → bc-img://asset/<name> 映射（运行时 fetch/Image 桥用） */
  jsAssetMap?: Record<string, string>;
  /** 来源文件名 / 原始路径（仅记录，便于排查） */
  sourceName?: string;
  originalPath?: string;
  baseUrl?: string;
  title?: string;
  lang?: string;
  htmlAttrs?: Record<string, string>;
  bodyAttrs?: Record<string, string>;
  /** 处理后的 <head> 内容（<style> 已内联、外链 CSS/JS 已读入、图片 URL 已改写为 bc-img） */
  headHtml: string;
  /** 页面级脚本（head 里内联/外链读取的；body 脚本作为原始块按原顺序留在树里） */
  scripts?: { id: string; code: string; type?: string; where?: 'head' | 'body' }[];
  /** 原始块列表摘要：保存每段 outerHTML 的 kind，便于导入报告展示 */
  rawBlocks?: { id: string; tag: string }[];
  stats?: {
    elements?: number;
    rawBlocks?: number;
    styles?: number;
    scripts?: number;
    assets?: number;
    base64Assets?: number;
    failed?: string[];
  };
  importedAt?: string;
}

export interface SceneGraph {
  root: SceneElement; // <body> 角色。**多页时 = 当前页的权威副本**
  /** 页表（可选：老工程 / 单页工程没有这个字段，一律按 1 页处理） */
  pages?: ScenePage[];
  /** 当前页 id（老工程等价于 p_default） */
  activePageId?: string;
  selectedId: string | null; // 当前选中元素（多选时的"主选中"，Ctrl+A/拷贝等以其为准）
  selectedIds: string[]; // 多选集合（阶段2：Ctrl+点击 / Ctrl+A / 拖框选中）
  /** v0.4.7 第 23 批（方案 R）：ref = 项目素材只存源引用+指纹，.bcproj 不再内嵌素材字节；无 = 旧内嵌模式 */
  assetMode?: 'ref' | 'embed';
  // 用户全局 CSS 文本（阶段3）：进导出 <style> 块末尾，可覆盖自动生成的样式类
  globalCss?: string;
  // 页面快速设置（阶段4・D 批）：可视化常用项，导出顺序：自动样式 → 快速设置 → 高级 CSS
  // 「页面」页签可按需添加属性（+ 添加属性）：键存在（含空串）= 已添加；× 删除才移除键
  quickCss?: {
    bodyBg?: string; // 页面背景色（body）
    /**
     * 页面背景**图层**（body background-image）：渐变或图片。
     *
     * v0.4.7：用户要求「页面的背景色加入可以设置渐变色」。
     * 为什么单开一个字段而不是把渐变塞进 bodyBg：
     *   · bodyBg 一直被当成"纯色"写进 `background-color`（旧工程、导出、探针都认它）；
     *   · 渐变属于 `background-image`，两者可以同时存在（渐变半透明、底下垫纯色很常见）。
     * 合成顺序：background-color(bodyBg) → background-image(bodyBgImage)。
     */
    bodyBgImage?: string;
    textColor?: string; // 文字颜色（body）
    fontFamily?: string; // 页面字体（body）
    linkColor?: string; // 链接颜色（a）
    bodyFontSize?: string; // 正文字号（body font-size）
    bodyLineHeight?: string; // 正文行高（body line-height）
    headingColor?: string; // 标题颜色（h1~h6）
    resetMargin?: string; // '1' = 导出时加 html,body 边距重置（去掉浏览器默认 8px 白边）；缺省 = 不加
    resetHeadingMargin?: string; // '1' = 重置标题/段落/列表等的浏览器默认外边距（等价于网站的 CSS Reset）；缺省 = 不加
  };
  // 页面「全局样式」（v0.4.5）：可视化添加任意 CSS 属性，导出/画布都作用于 body。
  // key = CSS 属性名（kebab-case），value = 值；空值或空串 = 不输出。
  bodyExtra?: Record<string, string>;
  /**
   * 基准视口高度（v0.4.6 / R6-16）：fixed 元素的"空气墙"。
   *
   * 问题：`position: fixed` 在浏览器里相对**视口**定位，但画布高度是随内容长的
   * （短页面 600px、长页面 3000px），于是 `bottom: 0` 在画布上永远贴不到"首屏底部"——
   * 用户拖到底也不会变成 bottom:0，写死的 bottom 值在长页面上又跑到看不见的地方。
   *
   * 解决：场景里记住一个"基准视口高度"（默认 900），画布**至少**撑到这么高，
   * 并在该高度画一条「首屏线」。fixed 元素的拖动边界止步于这条线。
   * 内容比它长时仍然继续变长（首屏线看得见，fixed 不会跟着跑）。
   */
  viewportHeight?: number;
  // 设计变量 / Token（v0.4.0）：项目级统一定义，元素样式里写 var(--bc-xxx) 引用。
  // 导出时在 <style> 最前面生成 :root{...}，脱离本软件同样生效；改一处全站跟着变。
  tokens?: import('./designTokens').TokenEntry[];
  // 编辑器 UI 状态（v0.4.4）：**随工程文件保存**，但不参与导出、也不触发"未保存"脏标记 ——
  // 目前只有右侧面板各板块的展开/折叠记忆（按元素的类名/选择器/ID 记）。
  // 用户要求：这类"每个元素的开关"存在项目文件里，不再存 localStorage。
  uiState?: {
    inspectorSec?: Record<string, { identity: boolean; layout: boolean; css: boolean; pseudo: boolean }>;
    /** 「页面」栏两大板块（body 设置 / 全局样式）的开合记忆 */
    pageSec?: { body?: boolean; global?: boolean };
    /** 变量面板各分组的开合记忆（按分组名记） */
    tokenGroups?: Record<string, boolean>;
  };
  /**
   * 主动嵌入工程文件的素材（v0.4.7 第 9 批）。
   *
   * 为什么需要这个字段：保存工程时只会**自动收集被元素引用**的素材；
   * 用户右键「嵌入项目文件」是"我现在就想把它装进工程里"（哪怕还没插到页面），
   * 这样迁移/发给别人时一定是全的。条目里同时记：
   *   · name：素材库里的文件名（容器内路径 assets/<name>）
   *   · originalPath：本机的绝对位置（参考用，换机器会失效，但便于"找回原图"）
   *   · src：HTML 里引用的相对位置（导出时写 assets/<name>）
   *   · compressed：是否经过压缩（>5MB 图片用户选择压缩时写 true）
   */
  embeddedAssets?: ProjectAssetRef[];
  /**
   * v0.4.7 第 6 轮：**已经进入项目素材栏**的素材名单（粘性）。
   *
   * 用户口径：「画布上没有图片的时候，项目素材栏不要把这张图片删除。已经进入的除非用户手动删，
   * 不要自动删掉。」以前项目素材栏 = 画布引用集合 ∪ embeddedAssets，元素一删、引用一没，卡片就消失。
   * 现在凡是被引用的素材（以及 HTML 导入提取的图片）都会记到这里；只有用户手动「从工程里移除」
   * （或从素材库删除）才会拿掉。保存工程时这里面的素材也会被收进容器。
   */
  projectAssets?: ProjectAssetRef[];

  /**
   * 工程级的「网站结构」设置（v0.4.7 第 18 批）。
   *
   * 页面路径**不在这里** —— 那是 `pages[].path`（唯一真源，结构面板改的就是它）。
   * 这里只放"素材目录 / 是否按类型分 / 绑定过的导出文件夹 / 上次要不要导出素材"。
   * 详见 src/shared/siteMap.ts 的文件头。
   */
  site?: import('../../shared/siteMap').SiteConfig;

  /**
   * v0.4.7 第 6 轮：HTML 逆向导入的页面级原文（head 样式 / 脚本）。
   * 有它时画布以 iframe 运行时渲染整页（保留 CSS 级联、脚本、SVG/Canvas/WebGL 等）；
   * root 仍保存可编辑元素树，供属性面板与导出使用。
   */
  importedDoc?: ImportedDoc;
}
