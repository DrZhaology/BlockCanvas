// BlockCanvas · 元素工厂：新元素长什么样（R6-5）
//
// 这里决定"插一个元素进去，它默认是什么样"：
//   · defaultStyleFor   —— 每种标签的默认样式（这是最长的，126 行，全是业务决策）
//   · defaultAttrsFor   —— 默认 HTML 属性（img 的 alt、input 的 type…）
//   · defaultTextFor    —— 默认文案（按钮写"按钮"、标题写"标题"…）
//   · uuid              —— 新元素 id
//
// 为什么单独一个文件：这些是**纯数据决策**，跟 zustand 一点关系没有，
// 但以前埋在 store 里 200 行 —— 想调"默认按钮多大"要滚半天，
// 而且改它等于改"所有新插入元素的样子"，得能一眼看全。
//
// ⚠ 改这里会改变**所有新元素**的默认外观（已存在的元素不受影响）。
import type { ElementType, SceneElement, ElementStyle } from '@lib/types';


// ============ 工具：UUID ============
export function uuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}


/**
 * 一个"空页面"的根节点（v0.4.7 多页工程）。
 *
 * 为什么单拎出来：新建标签（`createEmptyScene`）和**新建页**（页栏的 ＋）
 * 必须长得一模一样 —— 否则用户会看到"第二页比第一页少了半屏高度"这种怪事。
 */
export function createEmptyRoot(): SceneElement {
  return {
    id: 'root',
    type: 'div',
    children: [],
    style: { width: '100%', minHeight: '600px', backgroundColor: '#ffffff' }
  };
}


// 一些元素需要预设 HTML 原生属性
export function defaultAttrsFor(type: ElementType): SceneElement['attrs'] {
  switch (type) {
    case 'a': return { href: '#' };
    case 'input':
    case 'textarea':
      return {};
    case 'img':
      return { src: '', alt: '' };
    /**
     * v0.4.7：嵌入第三方应用。默认配置保证大多数第三方播放器 / GeoGebra / 地图可以直接跑：
     *   · sandbox 放开 脚本/同源/表单/弹窗（不放 top-navigation）；
     *   · loading=lazy —— 画布上多个嵌入不会同时初始化；
     *   · 不发送 referrer，避免把本地页面地址带给第三方。
     */
    case 'iframe':
      return {
        src: '',
        title: '嵌入内容',
        loading: 'lazy',
        referrerpolicy: 'no-referrer-when-downgrade',
        allow: 'fullscreen; autoplay; clipboard-write; encrypted-media; picture-in-picture',
        allowfullscreen: '1',
        sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation'
      };
    default: return undefined;
  }
}


// 按元素类型给个基础干净的默认样式（仅保留宽、高、背景等核心必要属性）
export function defaultStyleFor(type: ElementType): ElementStyle {
  switch (type) {
    case 'div':
    case 'section':
    case 'header':
    case 'nav':
    case 'footer':
    case 'main':
    case 'article':
    case 'aside':
      // v0.4.4：块级容器默认 8px 内边距（createElement 会同步写 visibleProps）。
      // ⚠ 必须写 4 个 longhand，不能写 `padding: '8px'` 简写 ——
      // 四值输入（TrblInput）读的是 paddingTop/... 4 个字段，写简写会显示 0,0,0,0，
      // 且用户编辑 longhand 时残留的简写会在 simplifyStyle 输出里反过来覆盖它（改不动）。
      // 4 边都有值 → 导出时 simplifyStyle 自动合并回 `padding: 8px` 简写，代码依旧干净。
      return {
        width: '100%',
        minHeight: '80px',
        paddingTop: '8px',
        paddingRight: '8px',
        paddingBottom: '8px',
        paddingLeft: '8px',
        backgroundColor: '#eaf2ff'
      };
    case 'h1':
      return { fontSize: '32px', fontWeight: '700' };
    case 'h2':
      return { fontSize: '24px', fontWeight: '700' };
    case 'h3':
      return { fontSize: '20px', fontWeight: '700' };
    case 'h4':
      return { fontSize: '16px', fontWeight: '700' };
    case 'p':
      return { lineHeight: '1.6' };
    case 'button':
      return {
        width: '120px',
        height: '36px',
        backgroundColor: '#1e88e5',
        color: '#ffffff',
        cursor: 'pointer'
      };
    case 'a':
      return { color: '#1e88e5', textDecoration: 'underline' };
    case 'span':
      return {
        backgroundColor: '#fff3cd'
      };
    case 'img':
      /**
       * 图片（v0.4.7 按用户要求改）：
       *   「插图片前不要固定宽高比，插进去后才锁比例。」
       *
       * ⚠ 第一版改错了：把 `height` 整个删掉 → 空 `<img>`（src 还是空串）没有固有高度，
       *   画布上直接塌成"窄的一条线"（用户立刻发现了）。`<img>` 是替换元素，
       *   没有 src 就没有内在尺寸，光给 width 是撑不出高度的。
       *
       * 正确做法：给 `minHeight` 而不是 `height`。
       *   · 显式 `height` 才等于"把比例定死"（200:120）；`minHeight` 只是保证
       *     "空的时候也有个能看见、能点中的盒子"，**不构成比例约束** ——
       *     宽度随便拖、高度想设多少设多少，都不会被这个值拽住；
       *   · 一旦有了图，`CanvasNode` 的 onLoad 会按 naturalWidth/naturalHeight
       *     把高度写成真实比例，之后怎么缩放都不变形。
       */
      return {
        width: '200px',
        minHeight: '120px',
        backgroundColor: '#e2e8f0'
      };
    /**
     * v0.4.7：嵌入第三方应用（iframe）。
     * 默认块：占满一行、360px 高、12px 圆角；具体高度/比例由「嵌入」弹窗按用户选择覆盖。
     */
    case 'iframe':
      return {
        width: '100%',
        height: '360px',
        borderTopLeftRadius: '12px',
        borderTopRightRadius: '12px',
        borderBottomRightRadius: '12px',
        borderBottomLeftRadius: '12px',
        backgroundColor: '#f3f6fa'
      };
    case 'input':
      return {
        width: '200px',
        height: '32px',
        backgroundColor: '#ffffff'
      };
    case 'textarea':
      return {
        width: '280px',
        height: '80px',
        backgroundColor: '#ffffff'
      };
    case 'hr':
      return {
        width: '100%',
        height: '1px',
        backgroundColor: '#c8ccd4'
      };
    case 'table':
      return { width: '100%', minHeight: '60px', backgroundColor: '#ffffff' };
    case 'thead':
    case 'tbody':
    case 'tfoot':
      return {};
    case 'caption':
      return {
        paddingTop: '6px',
        paddingBottom: '6px',
        fontWeight: '600',
        textAlign: 'center'
      };
    case 'th':
    case 'td':
      return {
        minHeight: '32px',
        backgroundColor: type === 'th' ? '#f1f5f9' : '#ffffff'
      };
    case 'blockquote':
      return {
        minHeight: '40px',
        backgroundColor: '#f8fafc'
      };
    case 'code':
      return {
        backgroundColor: '#f1f5f9',
        color: '#be185d'
      };
    case 'mark':
      return { backgroundColor: '#fef08a', color: '#713f12' };
    case 'ul':
    case 'ol':
      return {
        width: '100%',
        minHeight: '32px',
        backgroundColor: '#f8fafc'
      };
    case 'li':
      return { minHeight: '24px' };
    case 'label':
      return { color: '#555555' };
    case 'form':
      return {
        width: '100%',
        minHeight: '80px',
        backgroundColor: '#f8fafc'
      };
    default:
      return { width: '100%', minHeight: '40px' };
  }
}


// 按元素类型给默认占位文案
export function defaultTextFor(type: ElementType): string | undefined {
  switch (type) {
    case 'h1': return '一级标题';
    case 'h2': return '二级标题';
    case 'h3': return '三级标题';
    case 'h4': return '四级标题';
    case 'p': return '这里是段落文字，可以双击编辑。';
    case 'button': return '按钮';
    case 'a': return '链接文字';
    case 'label': return '标签';
    case 'span': return '行内文字';
    case 'li': return '列表项';
    case 'th': return '表头';
    case 'td': return '单元格';
    case 'caption': return '表格标题';
    case 'img': return undefined;
    case 'hr': return undefined;
    case 'input': return undefined;
    case 'textarea': return undefined;
    case 'ul': return undefined;
    case 'ol': return undefined;
    case 'form': return undefined;
    // v0.4.5（用户反馈 C补12）：这些也都是"有内容才有意义"的元素。
    // 以前插入后是空的，在画布上是一个 0 尺寸的空盒子 —— 既看不见、也点不中，
    // 用户以为"插进去了但选不上"。统一给一段可立即编辑的默认文案。
    case 'h5': return '五级标题';
    case 'h6': return '六级标题';
    case 'strong': return '重点加粗';
    case 'em': return '斜体强调';
    case 'mark': return '高亮文字';
    case 'small': return '小字说明';
    case 'code': return 'code';
    case 'del': return '删除线';
    case 'sup': return '上标';
    case 'sub': return '下标';
    case 'blockquote': return '这里是一段引用内容。';
    case 'figcaption': return '图片说明文字';
    case 'pre': return '预格式化文本';
    default: return undefined;
  }
}
