import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useScene, findNode, getEffectiveStyle } from '@store/sceneStore';
import type { ElementStyle, SceneElement } from '@lib/types';
import {
  readTable, normalizeTable, buildGrid, canMergeRange, applyTableOp, findTableAncestor,
  autoNameTableInner, countUnnamedInner, collectUsedNames, uniqueTableClassName,
  type GridCell, type TableOp
} from '@lib/tableOps';
import { TABLE_STYLE_PRESETS, TABLE_STRUCTURE_TEMPLATES, applyTableStylePreset, type TableStylePreset } from '@lib/tablePresets';
import { HelpButton } from './HelpButton';
import { ColorPicker, ColorField } from './ColorPicker';
import { useWheelAdjust } from '@lib/wheelAdjust';
import { isValidChildSelector, cssTextToObject } from '@lib/styleClass';
import logoUrl from '@renderer/assets/logo.svg';
import { exportHTML } from '@lib/exporter';
import { Icon } from './Icon';
import { Select } from '@comp/ui/Select';

// ============================================================================
// BlockCanvas · 表格编辑页（v0.4.3）
// ----------------------------------------------------------------------------
// 独立的"表格专用"编辑页面：现实里表格用得少，但一旦要用就得能改结构
// （加行/列、合并/拆分单元格、表头、表尾、标题），普通属性面板完全做不了。
//
// 操作哲学：**能用鼠标拖的，绝不做成按钮墙**。
//   · 插入行/列 → 网格里行与行、列与列之间有"插入轨"：
//       鼠标移上去浮出加号（整条轨道都是热区，不用瞄准）
//       点一下 = 插 1 个；按住沿"列→右 / 行→下"拖 = 一次插 N 个（实时预览 + 计数气泡）
//   · 选中     → 在单元格上按住拖，可以框出一个矩形选区
//   · 合并/拆分/设为表头/删行删列 → 选区上方浮出操作条，就近点
// 右侧只留"真正需要打字/选值"的属性，每一格都写清用途，并配「?」帮助。
//
// 所有结构改动都通过 applyTableOp 产出新树 → store.replaceSubtree（一条 undo）。
// ============================================================================

/** 选区：单元格（可带矩形扩展）/ 整行 / 整列 */
type Sel =
  | { kind: 'cell'; r: number; c: number; r2: number; c2: number }
  | { kind: 'row'; r: number }
  | { kind: 'col'; c: number };

type RailDrag = { id: number; axis: 'col' | 'row'; at: number; count: number; x: number; y: number };

/** 拖动会话：起点与步长放在 ref 里，避免"渲染后重挂监听把起点刷成当前点"导致位移恒为 0 */
type RailSession = { id: number; axis: 'col' | 'row'; at: number; startX: number; startY: number; step: number; count: number };

const colLetter = (i: number) => String.fromCharCode(65 + (i % 26));

/** 内边距四值（px 数字，方便拖动/输入直接算） */
type Pad = { top: number; right: number; bottom: number; left: number };
type PadSide = 'top' | 'right' | 'bottom' | 'left';
const PAD_NAME: Record<PadSide, string> = { top: '上', right: '右', bottom: '下', left: '左' };
const PAD_ZERO: Pad = { top: 0, right: 0, bottom: 0, left: 0 };
/** 没显式写内边距时，编辑器按这个显示（与 .tbl-cell 的默认内边距一致，拖动就从这里起算，不会突然跳到 0） */
const PAD_FALLBACK: Pad = { top: 5, right: 9, bottom: 5, left: 9 };
const PAD_MAX = 200;
const FONT_MIN = 6;
const FONT_MAX = 72;

const clampPad = (n: number) => Math.max(0, Math.min(PAD_MAX, Math.round(Number.isFinite(n) ? n : 0)));

/** 这一格有没有显式写过内边距 */
function hasPad(style: ElementStyle | undefined): boolean {
  return !!style && !!(style.padding || style.paddingTop || style.paddingRight || style.paddingBottom || style.paddingLeft);
}

/** 从样式里读出四边内边距（兼容 padding 简写：1/2/3/4 段都认） */
function readPad(style: ElementStyle | undefined): Pad {
  if (!style) return { ...PAD_ZERO };
  const num = (v: string | undefined) => {
    const n = parseFloat(String(v ?? '').replace('px', ''));
    return Number.isFinite(n) ? n : 0;
  };
  const shorthand = String(style.padding ?? '').trim();
  if (shorthand && shorthand !== '0') {
    const parts = shorthand.split(/\s+/).map((p) => num(p));
    if (parts.length === 1) return { top: parts[0], right: parts[0], bottom: parts[0], left: parts[0] };
    if (parts.length === 2) return { top: parts[0], right: parts[1], bottom: parts[0], left: parts[1] };
    if (parts.length === 3) return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[1] };
    if (parts.length >= 4) return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[3] };
  }
  return {
    top: num(style.paddingTop), right: num(style.paddingRight),
    bottom: num(style.paddingBottom), left: num(style.paddingLeft)
  };
}

/** 表格级样式 → 编辑器里的"看起来像"（只取外观：底色/字色/字号/外框/圆角/阴影，不碰编辑器自己的布局） */
function tableLiveStyle(s: ElementStyle | undefined): React.CSSProperties {
  const out: Record<string, string | number | undefined> = {};
  if (!s) return out as React.CSSProperties;
  if (s.backgroundColor) out.background = s.backgroundColor;
  if (s.color) out.color = s.color;
  if (s.fontSize) out.fontSize = s.fontSize;
  if (s.fontFamily) out.fontFamily = s.fontFamily;
  if (s.fontWeight) out.fontWeight = s.fontWeight;
  if (s.letterSpacing) out.letterSpacing = s.letterSpacing;
  if (s.lineHeight) out.lineHeight = s.lineHeight;
  const bw = s.borderTopWidth, bs = s.borderTopStyle, bc = s.borderTopColor;
  if (bw || bs || bc) out.border = `${bw || '1px'} ${bs || 'solid'} ${bc || 'var(--border)'}`;
  if (s.borderTopLeftRadius) out.borderRadius = s.borderTopLeftRadius;
  if (s.boxShadow) out.boxShadow = s.boxShadow;
  // v0.4.4：把"能在这张网格上体现"的表格级设置也画出来 —— 否则会出现
  // "右边设了宽度/对齐，左边网格没反应，看着像设置项没生效"。
  if (s.width) out.width = s.width;
  if (s.textAlign) out.textAlign = s.textAlign;
  // 内部网格线跟着边框颜色走，改一次颜色整张表的线一起变
  if (bc) out['--tbl-line'] = bc;
  return out as React.CSSProperties;
}

// ============================================================================
// 单元格最终外观：把表格的「子元素样式」（childStyles：`.data-table th { … }`）
// 里**命中这一格**的规则按顺序叠起来，再盖上这一格自己的 style。
// ----------------------------------------------------------------------------
// 为什么要这么做：预设的 th / td 内边距、分隔线都写在表格的 childStyles 里，
// 画布与导出会按 CSS 规则应用它们，而编辑器以前只看格子自己的 style ——
// 于是"编辑器里看到的"和"画布/导出的"长得不一样（用户报的"设置项没作用/不一致"）。
// 优先级与浏览器一致：childStyles 规则先铺底，格子自己的 style 覆盖在上面
//（格子有类名/关系选择器/行内样式时都比 `.表 th` 更具体）。
// ============================================================================

/** 单段复合选择器（`td` / `.cls` / `#id` / `td.note`）是否命中某元素 */
function matchCompound(part: string, el: SceneElement): boolean {
  const tagM = /^[A-Za-z][A-Za-z0-9-]*/.exec(part);
  if (tagM && el.type.toLowerCase() !== tagM[0].toLowerCase()) return false;
  const rest = part.slice(tagM ? tagM[0].length : 0);
  const tokens = rest.match(/[.#][A-Za-z0-9_-]+/g) ?? [];
  for (const t of tokens) {
    if (t[0] === '.') {
      const list = (el.attrs?.className ?? '').trim().split(/\s+/).filter(Boolean);
      if (!list.includes(t.slice(1))) return false;
    } else if ((el.attrs?.id ?? '').trim() !== t.slice(1)) {
      return false;
    }
  }
  return true;
}

/** 拆选择器为「复合段 + 组合符」（只支持空格后代与 > 子代，够覆盖本项目能生成的写法） */
function parseChainSelector(sel: string): { compounds: string[]; combs: ('desc' | 'child')[] } {
  const raw = sel.trim().split(/(\s*>\s*|\s+)/).filter((s) => s !== '');
  const compounds: string[] = [];
  const combs: ('desc' | 'child')[] = [];
  for (const p of raw) {
    if (p.includes('>')) { combs.push('child'); continue; }
    if (/^\s+$/.test(p)) { combs.push('desc'); continue; }
    compounds.push(p.trim());
  }
  const out: ('desc' | 'child')[] = [];
  for (let i = 0; i < compounds.length - 1; i++) out.push(combs[i] === 'child' ? 'child' : 'desc');
  return { compounds, combs: out };
}

/** 选择器是否命中「从表根到这一格」的链（chain 的最后一项就是元素自己） */
function matchesChain(sel: string, chain: SceneElement[]): boolean {
  if (chain.length === 0) return false;
  const { compounds, combs } = parseChainSelector(sel);
  if (compounds.length === 0) return false;
  if (!matchCompound(compounds[compounds.length - 1], chain[chain.length - 1])) return false;
  let ci = chain.length - 2;
  for (let i = compounds.length - 2; i >= 0; i--) {
    if (combs[i] === 'child') {
      if (ci < 0 || !matchCompound(compounds[i], chain[ci])) return false;
      ci -= 1;
    } else {
      let found = false;
      while (ci >= 0) {
        if (matchCompound(compounds[i], chain[ci])) { found = true; ci -= 1; break; }
        ci -= 1;
      }
      if (!found) return false;
    }
  }
  return true;
}

/** 合并出这一格的最终样式（camelCase，可直接喂给 cellLiveStyle / React） */
function resolveCellStyle(
  chain: SceneElement[],
  childStyles: { sel: string; css: string }[] | undefined,
  /** v0.4.5：这一格"当前断点下实际生效"的样式（不传则退回基础层） */
  ownOverride?: Record<string, string | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const cs of childStyles ?? []) {
    const sel = (cs.sel ?? '').trim();
    if (!sel || !isValidChildSelector(sel) || !matchesChain(sel, chain)) continue;
    Object.assign(out, cssTextToObject(cs.css));
  }
  const own = (ownOverride ?? (chain[chain.length - 1]?.style as Record<string, string | undefined>)) as Record<string, string | undefined>;
  if (own) {
    // ⚠ 简写会吃掉长写：`.data-table td { padding: 9px 12px }` 给了 padding 简写，
    //   而这一格自己只改 paddingTop —— 若两条并存，readPad/render 会按简写走，
    //   用户改的值就"没作用"了。所以这一格一旦碰了某一组属性，先把继承来的整组清掉。
    for (const group of [PAD_KEYS, MARGIN_KEYS, RADIUS_KEYS]) {
      if (group.some((k) => own[k] != null && own[k] !== '')) for (const k of group) delete out[k];
    }
    for (const [k, v] of Object.entries(own)) if (v != null && v !== '') out[k] = v;
  }
  return out;
}

/** 会被"简写 vs 长写"互相覆盖的几组属性 */
const PAD_KEYS = ['padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];
const MARGIN_KEYS = ['margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft'];
const RADIUS_KEYS = ['borderRadius', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'];

/**
 * 单元格最终外观 = 表格级（继承） + 这一格自己的覆盖。
 * ⚠ 底色走 CSS 变量 `--cell-bg`，不用内联 background ——
 *   否则内联样式会盖掉"选中/悬浮高亮"，选中的格子就看不出被选中了。
 */
function cellLiveStyle(cell: ElementStyle | undefined, table: ElementStyle | undefined): React.CSSProperties {
  const out: Record<string, string | number | undefined> = {};
  if (!cell) return out as React.CSSProperties;
  const bg = cell.backgroundColor ?? table?.backgroundColor;
  if (cell.backgroundColor) out['--cell-bg'] = bg;
  if (cell.color) out.color = cell.color;
  if (cell.fontSize) out.fontSize = cell.fontSize;
  if (cell.fontWeight) out.fontWeight = cell.fontWeight;
  if (cell.fontFamily) out.fontFamily = cell.fontFamily;
  if (cell.lineHeight) out.lineHeight = cell.lineHeight;
  if (cell.letterSpacing) out.letterSpacing = cell.letterSpacing;
  const pad = readPad(cell);
  if (pad.top || pad.right || pad.bottom || pad.left || cell.padding || cell.paddingTop) {
    out.padding = `${pad.top}px ${pad.right}px ${pad.bottom}px ${pad.left}px`;
  }
  if (cell.textAlign) {
    out.textAlign = cell.textAlign;
    out.justifyContent = cell.textAlign === 'center' ? 'center' : cell.textAlign === 'right' ? 'flex-end' : 'flex-start';
  }
  if (cell.verticalAlign) {
    out.alignItems = cell.verticalAlign === 'top' ? 'flex-start' : cell.verticalAlign === 'bottom' ? 'flex-end' : 'center';
  }
  // v0.4.4：补齐"画布上会画、编辑器以前不画"的几项，让两边看起来一致
  if (cell.whiteSpace) out.whiteSpace = cell.whiteSpace;
  const bw = cell.borderTopWidth, bs = cell.borderTopStyle, bc = cell.borderTopColor;
  if (bw || bs || bc) out.border = `${bw || '1px'} ${bs || 'solid'} ${bc || 'var(--tbl-line, var(--border))'}`;
  return out as React.CSSProperties;
}

// 整表默认字号不再用"挑几档"的下拉：改成「数值 + 单位」输入（可自由输入 + 滚轮微调），
// 与右侧属性面板的手感保持一致。
const ALIGN = [['', '默认'], ['left', '左'], ['center', '中'], ['right', '右']] as const;
const VALIGN = [['', '默认'], ['top', '上'], ['middle', '中'], ['bottom', '下']] as const;
const BORDER_STYLES = [['solid', '实线'], ['dashed', '虚线'], ['dotted', '点线'], ['double', '双线']] as const;

const MAX_DRAG_COUNT = 30;

export function TableEditor({ tableId, onBack }: { tableId: string; onBack: () => void }) {
  const scene = useScene((s) => s.scene);
  const [sel, setSel] = useState<Sel | null>(null);
  const [cellDraft, setCellDraft] = useState('');
  const [railDrag, setRailDrag] = useState<RailDrag | null>(null);
  const editingRef = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  /**
   * v0.4.5：**表格编辑器必须按当前断点读样式**。
   *
   * 写入走 `updateStyle` —— 它跟着断点走：画布窄一点（右侧面板加宽后默认只有 ~753px）
   * 就落到 tablet 断点，值写进 `responsive.tablet` 而不是 `style`。
   * 而这里以前直接读 `table.style`（基础层）→ 表现为：
   *   · 数值框填完立刻跳回旧值；
   *   · 勾选框点了不保持（探针里直接报 "Clicking the checkbox did not change its state"）；
   *   · 画布上明明生效了，编辑器里却像"设置没作用"。
   * 现在统一合并成"当前断点下实际生效"的样式再读。
   */
  const activeBreakpoint = useScene((s) => s.activeBreakpoint);
  const tableRaw = useMemo(() => findNode(scene.root, tableId), [scene, tableId]);
  const effStyleOf = useMemo(() => {
    return (node: SceneElement | null | undefined): ElementStyle =>
      (node ? (getEffectiveStyle(node, activeBreakpoint) as ElementStyle) : {});
  }, [activeBreakpoint]);
  const table = useMemo(() => {
    if (!tableRaw) return null;
    return { ...tableRaw, style: effStyleOf(tableRaw) } as SceneElement;
  }, [tableRaw, effStyleOf]);
  // 编辑器只读展示：先规整再读，保证与结构操作看到的是同一套区块
  const parts = useMemo(() => (table && table.type === 'table' ? readTable(normalizeTable(table)) : null), [table]);

  /**
   * 整张表的二维网格：colspan 与 rowspan 都摊平，每格的 row/col/cs/rs 就是它真实的位置与跨度。
   * ⚠ 渲染、选区、插入轨全部走这张网格，不能走"单元格序号" ——
   *   一旦出现合并格，序号就和真实行列对不上（合并完渲染错位、插列插错位置都是这个原因）。
   */
  const grid = useMemo(() => buildGrid(parts ? parts.rows : []), [parts]);
  const cols = grid.cols;
  const rowCount = grid.rowCount;

  /**
   * 每个元素的「祖先链」（相对 <table>，含自己）—— 用来判断表格的 childStyles 规则
   * （`.data-table th { … }`）有没有命中它，好让编辑器里看到的和画布/导出一致。
   */
  const cellChains = useMemo(() => {
    const m = new Map<string, SceneElement[]>();
    if (!parts) return m;
    const secs: SceneElement[] = [];
    if (parts.caption) secs.push(parts.caption);
    if (parts.thead) secs.push(parts.thead);
    secs.push(parts.tbody);
    if (parts.tfoot) secs.push(parts.tfoot);
    for (const sec of secs) {
      m.set(sec.id, [sec]);
      if (sec.type === 'caption') continue;
      for (const row of sec.children) {
        if (row.type !== 'tr') continue;
        m.set(row.id, [sec, row]);
        for (const cell of row.children) m.set(cell.id, [sec, row, cell]);
      }
    }
    return m;
  }, [parts]);

  /** 这一格在编辑器里应该长什么样 = 表格子元素规则（命中的那些）+ 这一格自己的样式 */
  const styleOfCell = (cell: SceneElement) =>
    resolveCellStyle(
      cellChains.get(cell.id) ?? [cell],
      table?.childStyles,
      // v0.4.5：这一格自己的样式也要按当前断点合并，否则"改了单元格底色，编辑器里没变"
      effStyleOf(cell) as unknown as Record<string, string | undefined>
    );

  // ——— 选区派生 ———
  const rect = useMemo(() => {
    if (!sel || sel.kind !== 'cell') return null;
    return {
      r0: Math.min(sel.r, sel.r2), r1: Math.max(sel.r, sel.r2),
      c0: Math.min(sel.c, sel.c2), c1: Math.max(sel.c, sel.c2)
    };
  }, [sel]);

  /** 与选区有交叠的全部单元格（按可视矩形判定） */
  const rectCells = useMemo(() => {
    if (!rect) return [];
    return grid.cells
      .filter((g) => g.row <= rect.r1 && g.row + g.rs - 1 >= rect.r0 && g.col <= rect.c1 && g.col + g.cs - 1 >= rect.c0)
      .map((g) => g.cell);
  }, [rect, grid]);

  /** 选区左上角那一格（合并时保留内容的就是它）；整行 → 行节点 */
  const anchorBox: GridCell | null = rect
    ? grid.cells.find((g) => g.row === rect.r0 && g.col === rect.c0) ?? null
    : null;
  const anchor: SceneElement | null = anchorBox?.cell ?? null;
  const selNode: SceneElement | null = useMemo(() => {
    if (!sel) return null;
    if (sel.kind === 'row') return parts?.rows[sel.r] ?? null;
    if (sel.kind === 'col') return null;
    return anchor;
  }, [sel, parts, anchor]);

  // 选区失效（表格结构变了 / 行数列数变少）→ 收敛到合法范围
  useEffect(() => {
    if (!sel) return;
    if (sel.kind === 'col' && sel.c >= cols) setSel({ kind: 'col', c: Math.max(0, cols - 1) });
    if (sel.kind === 'row' && sel.r >= rowCount) setSel(null);
    if (sel.kind === 'cell') {
      if (sel.r >= rowCount || sel.r2 >= rowCount || sel.c >= cols || sel.c2 >= cols) setSel(null);
    }
  }, [sel, cols, rowCount]);

  // ——— Ctrl/⌘ + C：复制选中格（TSV，可直接粘进 Excel）/ 没选中时复制整张表 ———
  // 表格编辑器是独立视图，全局快捷键在这里是放行的，所以自己接管。
  const [toast, setToast] = useState('');
  const toastTimer = useRef(0);
  const flashToast = (msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 3600);
  };

  /** 某一格的文字（合并格统一由锚点提供，被盖住的坐标返回空串 —— 与 Excel 粘贴一致） */
  const textAt = (r: number, c: number): string => {
    const g = grid.cells.find((x) => x.row === r && x.col === c);
    return g ? (g.cell.text ?? '').trim() : '';
  };
  /** 当前选区 → TSV（Tab 分隔换行，粘进表格软件就是一张表） */
  const selectionTsv = (): { tsv: string; rows: number; cols: number } => {
    const rowsList = parts ? parts.rows : [];
    if (!sel) {
      const rows = rowsList.map((row) =>
        row.children.filter((c) => c.type === 'td' || c.type === 'th').map((c) => (c.text ?? '').trim()).join('\t')
      );
      return { tsv: rows.join('\n'), rows: rows.length, cols: Math.max(0, ...rows.map((r) => r.split('\t').length)) };
    }
    if (sel.kind === 'row') {
      const row = rowsList[sel.r];
      const cells = row ? row.children.filter((c) => c.type === 'td' || c.type === 'th') : [];
      return { tsv: cells.map((c) => (c.text ?? '').trim()).join('\t'), rows: 1, cols: cells.length };
    }
    const c0 = sel.kind === 'col' ? sel.c : rect!.c0;
    const c1 = sel.kind === 'col' ? sel.c : rect!.c1;
    const r0 = sel.kind === 'col' ? 0 : rect!.r0;
    const r1 = sel.kind === 'col' ? rowCount - 1 : rect!.r1;
    const out: string[] = [];
    for (let r = r0; r <= r1; r++) {
      const line: string[] = [];
      for (let c = c0; c <= c1; c++) line.push(textAt(r, c));
      out.push(line.join('\t'));
    }
    return { tsv: out.join('\n'), rows: r1 - r0 + 1, cols: c1 - c0 + 1 };
  };

  /** 整张表的 HTML 源码（复用导出器，取 body 内容） */
  const tableHtml = (): string => {
    const st = useScene.getState();
    const cur = findNode(st.scene.root, tableId);
    if (!cur) return '';
    const graph = { ...st.scene, root: { ...st.scene.root, id: 'bc-copy-root', children: [cur] } };
    const res = exportHTML(graph);
    const m = /<body[^>]*>([\s\S]*)<\/body>/i.exec(res.html);
    return (m ? m[1] : res.html).trim();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k !== 'c' && k !== 'a') return;
      // 正在输入框里打字 → 交还给浏览器（用户想复制/全选的是自己输入的内容）
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;

      // ——— Ctrl/⌘ + A：全选所有单元格 ———
      // 以前这里完全没接管，而全局快捷键对非 editor 视图是放行的 →
      // 按下去等于"什么都没发生"，还会顺手把浏览器默认的"全选整页文字"带出来。
      if (k === 'a') {
        if (rowCount === 0 || cols === 0) return;
        e.preventDefault();
        e.stopPropagation();
        setSel({ kind: 'cell', r: 0, c: 0, r2: rowCount - 1, c2: cols - 1 });
        flashToast(`已全选整张表（${rowCount} 行 × ${cols} 列）—— 可直接设样式、合并或复制`);
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) {
        const html = tableHtml();
        flashToast(copyText(html) ? '已复制整张表的 HTML 源码（可直接粘进别的网页/编辑器）' : '复制失败：剪贴板不可用');
        return;
      }
      const { tsv, rows, cols: nCols } = selectionTsv();
      if (!tsv.trim()) { flashToast('这张表还没有内容可复制'); return; }
      flashToast(copyText(tsv)
        ? `已复制 ${rows} 行 × ${nCols} 列（Tab 分隔，可直接粘进 Excel / WPS）`
        : '复制失败：剪贴板不可用');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, rect, rowCount, cols, parts, tableId]);

  // 选区可以完全取消（用户要求：不强制始终选中一格）：
  //   · 按 Esc
  //   · 点左边的空白处（结构网格之外）
  // 表格设置 / 预设 / 表格结构 这些板块跟选区无关，取消选中后照样能用。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      setSel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (anchor && !editingRef.current) setCellDraft(anchor.text ?? '');
  }, [anchor?.id, anchor?.text]);

  // 表格被删除 / 切走 → 回编辑器
  useEffect(() => {
    if (!table || table.type !== 'table') onBack();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table]);

  // ——— 结构操作的统一入口（一条 undo） ———
  const runOp = (op: TableOp) => {
    const cur = findNode(useScene.getState().scene.root, tableId);
    if (!cur) return;
    useScene.getState().replaceSubtree(tableId, applyTableOp(cur, op));
  };

  // ——— 轨道拖动：按下 → 移动算个数 → 松手插入 ———
  const railSession = useRef<RailSession | null>(null);
  const railSeq = useRef(0);

  const axisStep = (axis: 'col' | 'row') => {
    const g = wrapRef.current?.querySelector('.tbl-grid') as HTMLElement | null;
    if (!g) return axis === 'col' ? 96 : 34;
    const r = g.getBoundingClientRect();
    if (axis === 'col') return Math.max(48, (r.width - 30 - 46) / Math.max(1, cols));
    return Math.max(22, (r.height - 26) / Math.max(1, rowCount || 1));
  };

  const startRail = (axis: 'col' | 'row', at: number, e: { clientX: number; clientY: number }) => {
    const s: RailSession = {
      id: ++railSeq.current, axis, at,
      startX: e.clientX, startY: e.clientY,
      step: axisStep(axis), count: 1
    };
    railSession.current = s;
    setRailDrag({ id: s.id, axis, at, count: 1, x: e.clientX, y: e.clientY });
  };

  // 只在"开始一次拖动"时挂监听（依赖 id，不依赖每次移动的坐标）
  useEffect(() => {
    if (!railDrag) return;
    const onMove = (e: PointerEvent) => {
      const s = railSession.current;
      if (!s) return;
      const delta = s.axis === 'col' ? e.clientX - s.startX : e.clientY - s.startY;
      s.count = Math.min(MAX_DRAG_COUNT, Math.max(1, 1 + Math.round(delta / s.step)));
      setRailDrag({ id: s.id, axis: s.axis, at: s.at, count: s.count, x: e.clientX, y: e.clientY });
    };
    const onUp = () => {
      const s = railSession.current;
      railSession.current = null;
      setRailDrag(null);
      if (s) commitRail(s.axis, s.at, s.count);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      railSession.current = null;
      setRailDrag(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('keydown', onKey);
    document.body.classList.add('bc-rail-dragging');
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKey);
      document.body.classList.remove('bc-rail-dragging');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [railDrag?.id]);

  // ——— 样式写入 + "连续编辑会话"（一次交互 = 一条撤销） ———
  // 连续输入 / 调色盘拖动：交互开始压一个还原点，会话中间随便写都不再入栈。
  const beginEdit = () => useScene.getState().beginStyleEdit();
  const endEdit = () => useScene.getState().endStyleEdit();

  /** 四边内边距共用的单位（没写过就是 px）；这里只能看 anchor —— cellStyle 在本文件后面才算出来 */
  const padUnit = (() => {
    const st = anchor?.style;
    const raw = String(st?.padding || st?.paddingTop || '').trim();
    const m = /[a-z%]+$/i.exec(raw);
    return m ? m[0] : 'px';
  })();

  const applyPad = (p: Pad, unit: string = padUnit) => {
    if (!anchor) return;
    useScene.getState().updateStyle(anchor.id, {
      padding: undefined,
      paddingTop: p.top + unit,
      paddingRight: p.right + unit,
      paddingBottom: p.bottom + unit,
      paddingLeft: p.left + unit
    });
  };

  /** 表格里还有多少内部元素没有名字（自动命名按钮上的计数） */
  const unnamedInner = useMemo(() => (table ? countUnnamedInner(table) : 0), [table]);
  /** 自动命名后的结果提示（6 秒后淡出） */
  const [autoNameHint, setAutoNameHint] = useState('');

  /**
   * 一键给内部元素生成精准关系选择器：.data-table > tbody > tr:nth-child(2) > td:nth-child(1)
   * ⚠ 会先扫文档，保证**跨表不重名**（表锚点重名就自动加序号，内部选择器跟着换锚点）。
   */
  const autoNameInner = () => {
    const st = useScene.getState();
    const cur = findNode(st.scene.root, tableId);
    if (!cur || cur.type !== 'table') return;
    const { classes, selectors } = collectUsedNames(st.scene.root, tableId);
    const r = autoNameTableInner(cur, { usedClasses: classes, usedSelectors: selectors });
    st.replaceSubtree(tableId, r.table);
    const bits: string[] = [];
    if (r.named > 0) bits.push(`新命名 ${r.named} 个元素`);
    if (r.fixed > 0) bits.push(`修正 ${r.fixed} 个会串味的选择器`);
    if (r.renamedTo) bits.push(`表名与别的表重复，已改用 ${r.renamedTo}`);
    setAutoNameHint(bits.length > 0 ? '已完成：' + bits.join('；') : '已完成：所有内部元素都已经是各自独立的选择器');
    window.setTimeout(() => setAutoNameHint(''), 6000);
  };

  /** 把当前这一格的样式复制给表格里所有单元格（会话式写入 → 一条撤销） */
  const applyToAllCells = () => {
    if (!anchor) return;
    const st = useScene.getState();
    const cur = findNode(st.scene.root, tableId);
    if (!cur) return;
    const g = buildGrid(readTable(normalizeTable(cur)).rows);
    const keys = [
      'backgroundColor', 'color', 'fontSize', 'fontWeight', 'fontFamily',
      'textAlign', 'verticalAlign', 'whiteSpace',
      'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'
    ] as const;
    const src = anchor.style ?? {};
    st.beginStyleEdit();
    for (const c of g.cells) {
      if (c.cell.id === anchor.id) continue;
      const patch: Record<string, string | undefined> = {};
      for (const k of keys) patch[k] = (src as Record<string, string | undefined>)[k];
      st.updateStyle(c.cell.id, patch as Partial<ElementStyle>);
    }
    st.endStyleEdit();
  };

  // ——— 双击格子直接改字（编辑器里就地编辑，比来回看右侧面板顺手） ———
  const [editingCellId, setEditingCellId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const lastClickRef = useRef<{ id: string; t: number } | null>(null);

  /** 收尾当前就地编辑：写回文案（一条 undo），空值等于清空 */
  const commitCellEdit = () => {
    if (!editingCellId) return;
    useScene.getState().setText(editingCellId, editDraft);
    setEditingCellId(null);
  };
  const cancelCellEdit = () => setEditingCellId(null);

  /**
   * 双击判定自己做（不靠 onDoubleClick）：格子的 pointerdown 里 preventDefault 过，
   * 浏览器那套 dblclick 不一定还发得出来。400ms 内同一格连点两次 = 进入编辑。
   */
  const detectDoubleClick = (cell: SceneElement): boolean => {
    const now = Date.now();
    const last = lastClickRef.current;
    if (last && last.id === cell.id && now - last.t < 400) {
      lastClickRef.current = null;
      setEditDraft(cell.text ?? '');
      setEditingCellId(cell.id);
      return true;
    }
    lastClickRef.current = { id: cell.id, t: now };
    return false;
  };

  /** 轨道落子：at 是"插在第 at 条缝"（0 = 最前，len = 最后） */
  const commitRail = (axis: 'col' | 'row', at: number, count: number) => {
    if (axis === 'row') {
      if (rowCount === 0) {
        // 空表：随便造一行，行列都靠它撑起来
        runOp({ kind: 'insertRow', refRowId: '', side: 'before', count });
        return;
      }
      if (at >= rowCount) {
        runOp({ kind: 'insertRow', refRowId: parts!.rows[rowCount - 1].id, side: 'after', count });
      } else {
        runOp({ kind: 'insertRow', refRowId: parts!.rows[at].id, side: 'before', count });
      }
      return;
    }
    if (rowCount === 0) return; // 一列都没有 = 一行都没有，先加行
    // 按"可视列号"插入：合并过的一行里，序号和列号不是一回事
    runOp({ kind: 'insertColAt', vcol: Math.min(at, cols), count });
  };

  // ——— 单元格框选（按住拖出矩形） ———
  // 拖动会话记的是"锚点那一格的完整格子盒"（含它的 colspan/rowspan），
  // 选区永远吸附到格子边界上：不然压着合并格的边拖，合并判定会因为"只切到半格"而整体放弃。
  const draggingRef = useRef<{ r0: number; c0: number; r1: number; c1: number } | null>(null);
  const extendTo = (g: GridCell) => {
    const a = draggingRef.current;
    if (!a) return;
    setSel({
      kind: 'cell',
      r: Math.min(a.r0, g.row), c: Math.min(a.c0, g.col),
      r2: Math.max(a.r1, g.row + g.rs - 1), c2: Math.max(a.c1, g.col + g.cs - 1)
    });
  };
  useEffect(() => {
    const onUp = () => { draggingRef.current = null; };
    window.addEventListener('pointerup', onUp);
    return () => window.removeEventListener('pointerup', onUp);
  }, []);

  // ——— Del / Backspace：只清文案，绝不动结构 ———
  // （以前在这里按 Del 会走全局快捷键，把"之前选中的那个元素"从画布上删掉，
  //   看起来就像随机删表。现在全局快捷键只在编辑器视图生效，这里自己接管，
  //   语义固定为"清空所选格子的字"，要删行列请用轨道 / 操作条。）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const st = useScene.getState();
      const cur = findNode(st.scene.root, tableId);
      if (!cur) return;
      const g = buildGrid(readTable(normalizeTable(cur)).rows);
      let ids: string[] = [];
      if (sel?.kind === 'row') ids = g.cells.filter((c) => c.row === sel.r).map((c) => c.cell.id);
      else if (sel?.kind === 'col') ids = g.cells.filter((c) => c.col <= sel.c && c.col + c.cs - 1 >= sel.c).map((c) => c.cell.id);
      else if (rect) {
        ids = g.cells
          .filter((c) => c.row <= rect.r1 && c.row + c.rs - 1 >= rect.r0 && c.col <= rect.c1 && c.col + c.cs - 1 >= rect.c0)
          .map((c) => c.cell.id);
      }
      if (ids.length === 0) return;
      e.preventDefault();
      st.replaceSubtree(tableId, applyTableOp(cur, { kind: 'clearCells', cellIds: ids }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, rect, tableId]);

  if (!table || table.type !== 'table' || !parts) return null;

  // v0.4.5：单元格样式同样要按当前断点合并（写入跟着断点走）
  const cellStyle: ElementStyle = effStyleOf(anchor);
  /** 这一格的内边距四值（右侧预览的间距 = 它，拖动改的也是它）；没写过就按编辑器默认显示 */
  const pad = hasPad(cellStyle) ? readPad(cellStyle) : { ...PAD_FALLBACK };
  /** 表格标题在预览里放上还是放下（跟 captionSide 一致） */
  const captionTop = (table.style?.captionSide ?? 'top') !== 'bottom';
  const rectArea = rect ? (rect.r1 - rect.r0 + 1) * (rect.c1 - rect.c0 + 1) : 0;
  /** 锚点这一格已经合并过（跨度 > 1） */
  const merged = !!anchorBox && (anchorBox.cs > 1 || anchorBox.rs > 1);
  /** 选区正好就是锚点自己那一格（没有任何可合并的东西） */
  const sameAsAnchor = !!anchorBox && !!rect
    && rect.r0 === anchorBox.row && rect.c0 === anchorBox.col
    && rect.r1 === anchorBox.row + anchorBox.rs - 1 && rect.c1 === anchorBox.col + anchorBox.cs - 1;
  /**
   * 能不能合并：选区不止一格 + **矩形正好由完整格子拼满**（判定用 tableOps 里同一套 planMerge，
   * 所以按钮亮着就一定合得上）。
   * ⚠ 不能用"锚点自己已经合并过"来禁用：把两行各自横向合并、再纵向合并成一块是常见做法，
   *   那时锚点必然是已合并的（旧守卫会把这种合并挡掉，表现为"点了没反应"）。
   */
  const canMerge = !!anchor && rectArea > 1 && !sameAsAnchor
    && canMergeRange(grid, anchor.id, rect!.c1 - rect!.c0 + 1, rect!.r1 - rect!.r0 + 1);

  const applyPreset = (id: string) => {
    const preset = TABLE_STYLE_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    // 预设需要"挂靠点"；表还没有类名时给一个**文档内唯一**的（避免两张表同名互相覆盖）
    const cls = (table.attrs?.className ?? '').trim()
      || uniqueTableClassName(useScene.getState().scene.root, tableId);
    useScene.getState().replaceSubtree(tableId, applyTableStylePreset(table, preset, cls));
  };

  const insertTemplate = (id: string) => {
    const tpl = TABLE_STRUCTURE_TEMPLATES.find((t) => t.id === id);
    if (!tpl) return;
    const st = useScene.getState();
    const owner = findTableAncestor(scene.root, tableId);
    const parentId = owner ? findParentOf(scene.root, owner.id) : null;
    const built = tpl.build();
    // 新插的表也要拿到文档内唯一的默认类名（否则两张表的子元素规则会互相覆盖）
    if (built.type === 'table' && !(built.attrs?.className ?? '').trim()) {
      built.attrs = { ...(built.attrs ?? {}), className: uniqueTableClassName(st.scene.root) };
    }
    st.insertTemplate(built, parentId);
    onBack();
  };

  // ——— 网格模板串 ———
  const gridCols = `30px ${Array.from({ length: cols }, () => '8px minmax(76px, 1fr)').join(' ')} 8px`;
  const gridRows = `26px ${Array.from({ length: rowCount }, () => '8px minmax(30px, auto)').join(' ')} 8px`;

  return (
    <div className="table-page">
      <div className="table-topbar">
        <button className="fluent-back-btn" onClick={onBack}><Icon name="chevronLeft" size={13} /> 返回编辑器</button>
        <div className="update-brand">
          <img className="update-brand-logo" src={logoUrl} alt="BlockCanvas" />
          <span className="update-brand-text">表格编辑器</span>
        </div>
        <span className="table-meta">
          {table.attrs?.className ? `.${table.attrs.className.split(/\s+/)[0]}` : table.attrs?.id ? `#${table.attrs.id}` : '（未命名表格）'}
          {' · '}{rowCount} 行 × {cols} 列
        </span>
      </div>

      <div className="table-body">
        {/* ————— 左：结构网格 ————— */}
        {/* 点这一整块空白（网格之外）也能取消选中：不用非去点小格子 */}
        <div
          className="table-stage"
          onPointerDown={(e) => {
            const el = e.target as HTMLElement;
            if (el.closest('.tbl-cell') || el.closest('.tbl-rail') || el.closest('.tbl-actionbar') || el.closest('.tbl-colhead') || el.closest('.tbl-rowhead')) return;
            setSel(null);
          }}
        >
          <div className="tbl-stage-head">
            <div className="tbl-panel-title">表格结构</div>
            <HelpButton
              title="怎么改表格结构"
              content={'【插入行 / 列】\n把鼠标移到行与行、列与列之间那条缝上，会浮出一条轨道和加号按钮。\n· 点一下：插入 1 行 / 1 列\n· 按住加号沿"列往右拖 / 行往下拖"：一次插入多个，气泡上会实时显示要插几个\n· 拖过头了按 Esc 取消\n· 插入点落在某个合并格内部时，会自动吸附到那个格子的左边（保证每一行都在同一列边界上插，不会错位）\n\n【选中与合并】\n· 在格子上按住鼠标拖 → 拖选出一片（矩形选区，自动吸附到格子边界）\n· Ctrl + 点某一格 → 把这一格并进当前选区（选区始终是矩形，取并集）\n· Shift + 点 → 从选区左上角拉到你点的那一格\n· 点行号 / 列号 → 选中整行 / 整列\n· Ctrl + A → 全选整张表（所有单元格）\n· 选中后，上面那条操作条会亮起来：合并 / 拆分 / 设为表头 / 删除行 / 删除列\n\n【合并的规则】\n· 只有"选区正好由完整格子拼满"才允许合并；压到已有合并格的边上时，\n  「合并」按钮会灰着并把鼠标停上去写明原因 —— 不会出现"点了没反应"\n· 合并后只有左上角那格的内容保留，其余格子整格消失；用「拆分」还原\n· 可以先把两行各自横向合并、再把它们纵向合并成一块（2×2 一次合上也行）\n\n【删除】\n按 Del / Backspace = 清空选中格子的文字（只动内容，不动结构）。\n要删掉整行 / 整列，请用操作条上的「删行 / 删列」。\n删列时如果那一列正处在某个合并格内部，那一格不会被硬拆（该列在那一行保留）。\n\n【跨度标记】\n合并后的格子右下角会显示跨度标记（跨几列 / 跨几行）。'}
            />
          </div>
          <div className="tbl-stage-tip">
            缝上悬浮出<b>加号按钮</b>：点一下插 1 个，按住拖动可一次插多个 · 格子上拖动可拖选一片，<b>Ctrl+点</b> 加选、<b>Del</b> 清空文字
            · <b>Ctrl+A</b> 全选整张表 · <b>Ctrl+C</b> 复制选区（Tab 分隔，可直接粘进 Excel）· <b>Ctrl+Shift+C</b> 复制整张表 HTML
          </div>

          {/* 选区操作条：固定位置（不浮在格子上挡住视线），没选中时按钮禁用 */}
          <div className={'tbl-actionbar' + (sel ? ' has-sel' : '')} onPointerDown={(e) => e.stopPropagation()}>
            <span className="tbl-bar-label">
              {!sel ? '未选中'
                : sel.kind === 'col' ? `${colLetter(sel.c)} 列`
                  : sel.kind === 'row' ? `第 ${sel.r + 1} 行`
                    : rectArea > 1 ? `${rectArea} 格` : `${colLetter(rect!.c0)}${rect!.r0 + 1}`}
            </span>
            {sel?.kind === 'cell' && (
              <button
                className="tbl-bar-btn"
                disabled={!canMerge}
                title={
                  rectArea <= 1 ? '先拖选一片格子（≥2 格）再合并'
                    : sameAsAnchor ? '这一片已经是一格了 —— 想还原用「拆分」'
                      : !canMerge ? '选区压到了已有合并格的边上 —— 把选区对齐到格子边界（或先拆分那一格）'
                        : '把框选的这一片合并成一格（只有左上角那格的内容会保留）'
                }
                onClick={() => anchor && runOp({ kind: 'mergeRange', cellId: anchor.id, width: rect!.c1 - rect!.c0 + 1, height: rect!.r1 - rect!.r0 + 1 })}
              ><Icon name="tab" size={11} /><Icon name="arrowDown" size={11} /> 合并</button>
            )}
            <button
              className="tbl-bar-btn"
              disabled={!merged}
              title={merged ? '把合并过的格子拆回一格一格' : '当前选区里没有合并过的格子'}
              onClick={() => anchor && runOp({ kind: 'unmerge', cellId: anchor.id })}
            ><Icon name="collapse" size={11} /> 拆分</button>
            <button
              className="tbl-bar-btn"
              disabled={!sel}
              title="选中范围内统一改成 <th> 表头格（再点一次改回 <td> 数据格）"
              onClick={() => {
                const ids = rectCells.map((c) => c.id);
                if (ids.length === 0) return;
                const toTh = !rectCells.every((c) => c.type === 'th');
                runOp({ kind: 'setRangeType', cellIds: ids, type: toTh ? 'th' : 'td' });
              }}
            ><Icon name="contrast" size={11} /> 表头</button>
            <button
              className="tbl-bar-btn danger"
              disabled={!sel}
              title="删除选区覆盖到的所有行"
              onClick={() => {
                const ids = sel!.kind === 'row'
                  ? [parts.rows[sel!.r].id]
                  : parts.rows.slice(rect!.r0, rect!.r1 + 1).map((r) => r.id);
                runOp({ kind: 'deleteRows', rowIds: ids });
              }}
            ><Icon name="minus" size={11} /> 删行</button>
            <button
              className="tbl-bar-btn danger"
              disabled={!sel}
              title="删除选区覆盖到的所有列"
              onClick={() => {
                const idxs: number[] = [];
                if (sel!.kind === 'col') idxs.push(sel!.c);
                else for (let c = rect!.c0; c <= rect!.c1; c++) idxs.push(c);
                runOp({ kind: 'deleteCols', indexes: idxs });
              }}
            ><Icon name="minus" size={11} /> 删列</button>
          </div>

          <div className="tbl-grid-wrap bc-hscroll" ref={wrapRef}>
            {rowCount === 0 ? (
              <div className="tbl-empty-state">
                <div className="tbl-empty-title">这张表还一行都没有</div>
                <div className="tbl-empty-sub">先加一行，之后就能用轨道插行列、用格子框选合并了。</div>
                <div className="tbl-btn-row" style={{ justifyContent: 'center' }}>
                  <button className="tbl-btn" style={{ flex: '0 0 auto' }} onClick={() => commitRail('row', 0, 1)}><Icon name="plus" size={12} /> 加第一行</button>
                  <button className="tbl-btn" style={{ flex: '0 0 auto' }} onClick={() => commitRail('row', 0, 3)}><Icon name="plus" size={12} /> 加 3 行</button>
                </div>
              </div>
            ) : (
              <div
                className={'tbl-grid' + (railDrag ? ' is-dragging' : '')}
                style={{
                  gridTemplateColumns: gridCols,
                  gridTemplateRows: gridRows,
                  // 表格级样式实时生效：改底色 / 字色 / 字号 / 外框 / 圆角 / 阴影，左边这张网格立刻跟着变
                  ...tableLiveStyle(table.style)
                }}
              >
                {/* 列头行 */}
                <div className="tbl-gcell tbl-gcorner" style={{ gridColumn: 1, gridRow: 1 }} />
                {Array.from({ length: cols }, (_, j) => (
                  <div
                    key={'ch' + j}
                    data-colhead={j}
                    className={'tbl-gcell tbl-colhead' + (sel?.kind === 'col' && sel.c === j ? ' active' : '')}
                    style={{ gridColumn: 3 + 2 * j, gridRow: 1 }}
                    title={`选中第 ${colLetter(j)} 列（整列）`}
                    onClick={() => setSel({ kind: 'col', c: j })}
                  >{colLetter(j)}</div>
                ))}

                {/* 行头 */}
                {parts.rows.map((row, r) => (
                  <div
                    key={'rh' + row.id}
                    data-rowhead={r}
                    className={'tbl-gcell tbl-rowhead' + (sel?.kind === 'row' && sel.r === r ? ' active' : '')}
                    style={{ gridColumn: 1, gridRow: 3 + 2 * r }}
                    title={`选中第 ${r + 1} 行（整行）`}
                    onClick={() => setSel({ kind: 'row', r })}
                  >{r + 1}</div>
                ))}

                {/* 单元格：位置/跨度直接用网格算出的真实 row/col/cs/rs 摆位
                    （跨列跨行的格子在 CSS Grid 里就是 span，行与行之间自动对齐） */}
                {grid.cells.map((g) => {
                  const cell = g.cell;
                  const { row: r, col: c, cs, rs } = g;
                  const cEnd = c + cs - 1;
                  const rEnd = r + rs - 1;
                  const inRect = !!rect && r <= rect.r1 && rEnd >= rect.r0 && c <= rect.c1 && cEnd >= rect.c0;
                  const isAnchor = !!rect && r === rect.r0 && c === rect.c0;
                  const inRow = sel?.kind === 'row' && sel.r >= r && sel.r <= rEnd;
                  const inCol = sel?.kind === 'col' && sel.c >= c && sel.c <= cEnd;
                  return (
                    <div
                      key={cell.id}
                      data-cell={`${r}-${c}`}
                      data-cell-id={cell.id}
                      data-span={`${cs}x${rs}`}
                      className={
                        'tbl-gcell tbl-cell'
                        + (cell.type === 'th' ? ' is-th' : '')
                        + (inRect && sel?.kind === 'cell' ? ' picked' : '')
                        + (inRow || inCol ? ' picked' : '')
                        + (isAnchor && sel?.kind === 'cell' ? ' active' : '')
                      }
                      style={{
                        gridColumn: `${3 + 2 * c} / span ${2 * cs - 1}`,
                        gridRow: `${3 + 2 * r} / span ${2 * rs - 1}`,
                        ...cellLiveStyle(styleOfCell(cell), table.style)
                      }}
                      title={`第 ${r + 1} 行 · 第 ${colLetter(c)} 列${cs > 1 ? `（跨 ${cs} 列）` : ''}${rs > 1 ? `（跨 ${rs} 行）` : ''}（按住可拖选一片；Ctrl+点 = 并进选区；双击 = 改文字）`}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        // 双击 = 就地改字：先把上一格的编辑收尾，别把改动丢了
                        if (editingCellId && editingCellId !== cell.id) commitCellEdit();
                        if (detectDoubleClick(cell)) {
                          e.preventDefault();
                          draggingRef.current = null;
                          return;
                        }
                        e.preventDefault();
                        const box = { r0: r, c0: c, r1: rEnd, c1: cEnd };
                        // Ctrl/⌘ + 点：把这一格并进现有选区。
                        // 选区本身始终是矩形（合并需要矩形），所以取"并集的外接矩形"，
                        // 锚点自动落到左上角（合并后保留内容的也是那一格）。
                        if ((e.ctrlKey || e.metaKey) && rect) {
                          draggingRef.current = null;
                          setSel({
                            kind: 'cell',
                            r: Math.min(rect.r0, box.r0), c: Math.min(rect.c0, box.c0),
                            r2: Math.max(rect.r1, box.r1), c2: Math.max(rect.c1, box.c1)
                          });
                          return;
                        }
                        // Shift + 点：从选区左上角拉到你点的那一格（含它的整格跨度）
                        if (e.shiftKey && rect) {
                          draggingRef.current = null;
                          setSel({ kind: 'cell', r: rect.r0, c: rect.c0, r2: box.r1, c2: box.c1 });
                          return;
                        }
                        draggingRef.current = box;
                        setSel({ kind: 'cell', r: box.r0, c: box.c0, r2: box.r1, c2: box.c1 });
                      }}
                      onPointerEnter={() => extendTo(g)}
                      onPointerMove={() => extendTo(g)}
                    >
                      {editingCellId === cell.id ? (
                        <input
                          className="tbl-cell-input"
                          autoFocus
                          value={editDraft}
                          spellCheck={false}
                          onChange={(e) => setEditDraft(e.target.value)}
                          onPointerDown={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') commitCellEdit();
                            else if (e.key === 'Escape') cancelCellEdit();
                          }}
                          onBlur={commitCellEdit}
                        />
                      ) : (
                        <span
                          className="tbl-cell-text"
                          style={{ whiteSpace: effStyleOf(cell).whiteSpace === 'nowrap' ? 'nowrap' : 'normal' }}
                        >{(cell.text ?? '').trim() || ' '}</span>
                      )}
                      {cs > 1 && <span className="tbl-cell-badge"><Icon name="tab" size={9} />{cs}</span>}
                      {rs > 1 && <span className="tbl-cell-badge"><Icon name="arrowDown" size={9} />{rs}</span>}
                    </div>
                  );
                })}

                {/* 行轨（放在最前 / 每行之间 / 最后） */}
                {Array.from({ length: rowCount + 1 }, (_, j) => (
                  <div
                    key={'rr' + j}
                    className="tbl-rail tbl-rail-row"
                    style={{ gridColumn: '1 / -1', gridRow: 2 + 2 * j }}
                    title={
                      j >= rowCount
                        ? '在表格最后插入行：点一下插 1 行，按住往下拖可一次插多行'
                        : `在第 ${j + 1} 行上方插入：点一下插 1 行，按住往下拖可一次插多行`
                    }
                    onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); startRail('row', j, e); } }}
                  >
                    <button className="tbl-rail-btn" tabIndex={-1}><Icon name="plus" size={10} /></button>
                  </div>
                ))}

                {/* 列轨 */}
                {Array.from({ length: cols + 1 }, (_, i) => (
                  <div
                    key={'cr' + i}
                    className="tbl-rail tbl-rail-col"
                    style={{ gridColumn: 2 + 2 * i, gridRow: '1 / -1' }}
                    title={
                      i >= cols
                        ? '在表格最后插入列：点一下插 1 列，按住往右拖可一次插多列'
                        : `在第 ${colLetter(i)} 列前插入：点一下插 1 列，按住往右拖可一次插多列`
                    }
                    onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); startRail('col', i, e); } }}
                  >
                    <button className="tbl-rail-btn" tabIndex={-1}><Icon name="plus" size={10} /></button>
                  </div>
                ))}

                {/* 拖拽预览：将要插入的位置高亮成一条竖/横带 */}
                {railDrag && Array.from({ length: railDrag.count }, (_, k) => {
                  const idx = Math.min(railDrag.at + k, railDrag.axis === 'col' ? cols : rowCount);
                  return (
                    <div
                      key={'ghost' + k}
                      className={'tbl-ghost' + (railDrag.axis === 'col' ? ' is-col' : ' is-row')}
                      style={railDrag.axis === 'col'
                        ? { gridColumn: 2 + 2 * idx, gridRow: '1 / -1' }
                        : { gridRow: 2 + 2 * idx, gridColumn: '1 / -1' }}
                    />
                  );
                })}
              </div>
            )}

          </div>
        </div>

        {/* ————— 右：属性与操作 ————— */}
        <div className="table-side">
          {/* 选择器与标识：整张表只需要一个名字；内部元素一键自动命名（精准关系选择器） */}
          <div className="tbl-card">
            <div className="tbl-card-head">
              <div className="tbl-card-title">选择器与标识</div>
              <HelpButton
                title="表格的名字与自动命名"
                content={'整张表只需要最外层 <table> 有一个类名或 ID —— 表格里的复杂样式都挂在它上面。\n\n【自动取名表格内的元素】\n表格内部（thead / tbody / tr / td / th / caption）正常情况下**不需要**你一个个起名：\n点一下这个按钮，程序会按结构序号生成精准的关系选择器，例如\n  .data-table > tbody > tr:nth-child(2) > td:nth-child(1)\n\n· 只给"还没有名字"的元素补，已经手动命名的不会被覆盖；\n· 表还没有名字时会顺手给 table 一个默认类名 data-table（格子一个类名都不加）；\n· 这样导出的是干净精准的 CSS，导出前体检也不会再报"未命名元素"。'}
              />
            </div>
            <div className="tbl-field-row">
              <label className="tbl-field small">
                <span>类名 Class <em>表格的名字</em></span>
                <input
                  className="cls-chip-input"
                  value={table.attrs?.className ?? ''}
                  placeholder="如 data-table"
                  onChange={(e) => useScene.getState().updateAttr(tableId, 'className', e.target.value)}
                />
              </label>
              <label className="tbl-field small">
                <span>ID <em>唯一标识</em></span>
                <input
                  value={table.attrs?.id ?? ''}
                  placeholder="可留空"
                  onChange={(e) => useScene.getState().updateAttr(tableId, 'id', e.target.value)}
                />
              </label>
            </div>
            <div className="tbl-field-row tbl-name-row">
              <button
                className="btn-secondary tbl-autoname-btn"
                disabled={unnamedInner === 0}
                title={unnamedInner === 0
                  ? '表格内部元素都已经有名字了'
                  : `给表格内 ${unnamedInner} 个还没有名字的元素生成精准关系选择器（一条撤销记录）`}
                onClick={autoNameInner}
              ><Icon name="bolt" size={13} /> 自动取名表格内的元素{unnamedInner > 0 ? `（${unnamedInner}）` : ''}</button>
              <span className="tbl-hint">
                {autoNameHint
                  ? autoNameHint
                  : unnamedInner > 0
                    ? '内部元素按结构序号自动命名，不再需要一个个起类名'
                    : '内部元素都已命名'}
              </span>
            </div>
            {autoNameHint && <div className="tbl-autoname-result">{autoNameHint}</div>}
            <div className="tbl-hint tbl-autoname-tip">
              每个内部元素都会拿到<b>只有它自己</b>的选择器（如 <code>.data-table &gt; tbody &gt; tr:nth-child(2) &gt; td:nth-child(1)</code>）；
              表名与别的表重复时自动改用 <code>-2 / -3</code> 后缀，避免两张表互相覆盖样式。
            </div>
            <label className="tbl-switch-row">
              <input
                type="checkbox"
                checked={table.healthCheck !== false}
                onChange={(e) => useScene.getState().setHealthCheck(tableId, e.target.checked)}
              />
              <span className="tbl-switch-text">
                <b>参与导出前体检</b>
                <em>默认参与（表格里的复杂样式确实需要 CSS）。关掉后这张表与它的所有单元格都不出现在体检清单里。</em>
              </span>
            </label>
          </div>

          {/* 单元格设置：作用于选中的单元格（可能多格），带「应用到全部」 */}
          <div className="tbl-card">
            <div className="tbl-card-head">
              <div className="tbl-card-title">单元格设置</div>
              <HelpButton
                title="单元格设置怎么用"
                content={'【作用范围】\n这里的每一项都作用在**左侧选中的单元格**上（可以拖选多格）。\n想让整张表所有格子都一样，点最下面那个「应用到全部单元格」。\n\n【上方预览】\n就是这一格的实时预览，和左边表格、和导出结果一致：\n底色 / 字色 / 字号 / 内边距 / 对齐 / 不换行 都在这里看得到。\n\n【数值怎么填】\n点一下输入框 → 正常打字；**聚焦状态下滚动滚轮**可以调数值（按住 Shift 一次调 10）。\n单位用右边的下拉框选，默认 px。\n\n【colspan / rowspan 去哪了】\n跨行跨列用左侧操作条的「合并 / 拆分」就够了，这里不再重复放两个输入框。\n真要精细控制，选中格子用「合并」再手改也行。'}
              />
            </div>
            {!selNode || (selNode.type !== 'th' && selNode.type !== 'td') ? (
              <div className="tbl-empty">
                {sel?.kind === 'row'
                  ? '当前选的是整行 —— 点一个具体格子再改样式。'
                  : '先在左侧点一个格子（或拖选一片）。按 Esc / 点空白处可取消选中。'}
              </div>
            ) : (
              <>
                {/* 实时预览（与真实单元格一致：底色/字色/字号/内边距/对齐/不换行） */}
                <div className="cpv-block">
                  <div
                    className="cpv-box"
                    style={{
                      padding: `${pad.top}px ${pad.right}px ${pad.bottom}px ${pad.left}px`,
                      background: cellStyle.backgroundColor || undefined,
                      alignItems: cellStyle.verticalAlign === 'top' ? 'flex-start'
                        : cellStyle.verticalAlign === 'bottom' ? 'flex-end' : 'center'
                    }}
                  >
                    <div
                      className="cpv-content"
                      style={{
                        color: cellStyle.color || undefined,
                        fontSize: cellStyle.fontSize || table.style?.fontSize || undefined,
                        fontWeight: (cellStyle.fontWeight ?? (selNode.type === 'th' ? '600' : undefined)) as React.CSSProperties['fontWeight'],
                        textAlign: (cellStyle.textAlign ?? undefined) as React.CSSProperties['textAlign'],
                        whiteSpace: cellStyle.whiteSpace === 'nowrap' ? 'nowrap' : 'pre-wrap'
                      }}
                    >
                      {(selNode.text ?? '').trim() || '（空）'}
                    </div>
                  </div>
                  <div className="cpv-readout">
                    <span>内边距 <b>{pad.top}</b> · <b>{pad.right}</b> · <b>{pad.bottom}</b> · <b>{pad.left}</b> {padUnit}</span>
                    <span className="cpv-hint">数值可滚轮微调（Shift ×10）</span>
                  </div>
                </div>

                <label className="tbl-field">
                  <span>文案 <em>也可直接双击左边格子</em></span>
                  <input
                    value={cellDraft}
                    onFocus={() => { editingRef.current = true; }}
                    onChange={(e) => setCellDraft(e.target.value)}
                    onBlur={() => { editingRef.current = false; useScene.getState().setText(selNode.id, cellDraft); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                  />
                </label>

                {/* —— 颜色 —— */}
                <div className="tbl-sub-title">颜色</div>
                <div className="tbl-field-row">
                  <label className="tbl-field small">
                    <span>单元格底色 <em>这一格的背景</em></span>
                    <ColorPicker elementId={selNode.id} styleKey="backgroundColor" fallback="#ffffff" />
                  </label>
                  <label className="tbl-field small">
                    <span>文字颜色 <em>这一格的文字</em></span>
                    <ColorPicker elementId={selNode.id} styleKey="color" fallback="#1f2328" />
                  </label>
                </div>

                {/* —— 数值（滚轮可调 + 单位可选） —— */}
                <div className="tbl-sub-title">数值</div>
                <div className="tbl-field-row">
                  <label className="tbl-field small">
                    <span>字号 <em>这一格的文字大小</em></span>
                    <TblNum
                      value={cellStyle.fontSize}
                      placeholder="继承"
                      min={FONT_MIN} max={FONT_MAX} precision={1}
                      onStart={beginEdit}
                      onEnd={endEdit}
                      onCommit={(v) => setStyleOf(selNode.id, { fontSize: v || undefined })}
                    />
                  </label>
                  <label className="tbl-field small">
                    <span>内边距单位 <em>四边共用</em></span>
                    <Select
                      value={padUnit}
                      title="四个方向的内边距共用这个单位"
                      onChange={(e) => applyPad({ ...pad }, e.target.value)}
                    >
                      {['px', 'rem', 'em', '%'].map((u) => <option key={u} value={u}>{u}</option>)}
                    </Select>
                  </label>
                </div>
                <div className="tbl-field-row">
                  {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
                    <label className="tbl-field tiny" key={side}>
                      <span>内边距 {PAD_NAME[side]}</span>
                      <TblNum
                        value={String(pad[side]) + padUnit}
                        unit={padUnit}
                        hideUnit
                        min={0} max={PAD_MAX}
                        title={`「${PAD_NAME[side]}」内边距（${padUnit}）：点一下可滚轮微调，Shift ×10`}
                        onStart={beginEdit}
                        onEnd={endEdit}
                        onCommit={(v) => applyPad({ ...pad, [side]: clampPad(parseFloat(v) || 0) })}
                      />
                    </label>
                  ))}
                </div>

                {/* —— 文本 —— */}
                <div className="tbl-sub-title">文本</div>
                <div className="tbl-field-row">
                  <label className="tbl-field small">
                    <span>水平对齐 <em>左右</em></span>
                    <Select value={cellStyle.textAlign ?? ''} onChange={(e) => setStyleOf(selNode.id, { textAlign: e.target.value })}>
                      {ALIGN.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                    </Select>
                  </label>
                  <label className="tbl-field small">
                    <span>垂直对齐 <em>上下</em></span>
                    <Select value={cellStyle.verticalAlign ?? ''} onChange={(e) => setStyleOf(selNode.id, { verticalAlign: e.target.value })}>
                      {VALIGN.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                    </Select>
                  </label>
                </div>
                <div className="tbl-field-row">
                  <label className="tbl-field small">
                    <span>不换行 <em>长文不折行</em></span>
                    <input
                      type="checkbox"
                      checked={cellStyle.whiteSpace === 'nowrap'}
                      onChange={(e) => setStyleOf(selNode.id, { whiteSpace: e.target.checked ? 'nowrap' : '' })}
                    />
                  </label>
                  <label className="tbl-field small">
                    <span>类型 <em>th 表头 / td 数据</em></span>
                    <Select value={selNode.type} onChange={(e) => runOp({ kind: 'setCellType', cellId: selNode.id, type: e.target.value as 'th' | 'td' })}>
                      <option value="td">td 数据格</option>
                      <option value="th">th 表头格</option>
                    </Select>
                  </label>
                </div>
                <div className="tbl-field-row">
                  <label className="tbl-field small">
                    <span>scope <em>表头管哪片（仅 th）</em></span>
                    <Select
                      value={selNode.attrs?.scope ?? ''}
                      onChange={(e) => useScene.getState().setNodeAttr(selNode.id, 'scope', e.target.value || undefined)}
                      disabled={selNode.type !== 'th'}
                      title={selNode.type !== 'th' ? '只有 th 表头格才需要 scope' : '这个表头负责说明哪一片格子'}
                    >
                      <option value="">无</option>
                      <option value="col">col 管整列</option>
                      <option value="row">row 管整行</option>
                      <option value="colgroup">colgroup 管列组</option>
                      <option value="rowgroup">rowgroup 管行组</option>
                    </Select>
                  </label>
                </div>

                <button
                  className="btn-secondary tbl-apply-all"
                  title="把这一格的样式（底色/字色/字号/内边距/对齐/不换行）复制给表格里所有单元格，一次撤销可回退"
                  onClick={() => applyToAllCells()}
                ><Icon name="tab" size={11} /> 应用到全部单元格（{grid.cells.length} 格）</button>
              </>
            )}
          </div>

          {/* 表格结构（搬不动的整体开关） */}
          <div className="tbl-card">
            <div className="tbl-card-head">
              <div className="tbl-card-title">表格结构</div>
              <HelpButton
                title="表头行 / 表尾行 / 表格标题"
                content={'【表头行 thead】整个表格最上面那一"块"，通常横向放列名。\n浏览器会把它固定在表格顶部参与打印重复。\n\n【表尾行 tfoot】表格最下面那块，常用来放"合计 / 备注 / 价格说明"。\n\n【表格标题 caption】表格自己的标题，语义上隶属这张表（比在表格外面另写一个标题更规范，\n屏幕阅读器会把它跟表格读在一起）。位置可以用「表格样式 → 标题位置」调。\n\n增删都只影响这些区块，不会动到你已经填好的数据行。'}
              />
            </div>
            <div className="tbl-toggle-row">
              <span className="tbl-toggle-name">表头行</span>
              <span className="tbl-toggle-count">{parts.thead ? parts.thead.children.length : 0} 行</span>
              <button className="tbl-mini" title="在表头区块末尾加一行 th" onClick={() => runOp({ kind: 'addHeaderRow' })}><Icon name="plus" size={11} /></button>
              <button className="tbl-mini danger" title="删掉表头区块最后一行（删空后整个区块移除）" onClick={() => runOp({ kind: 'removeHeaderRow' })}><Icon name="minus" size={11} /></button>
            </div>
            <div className="tbl-toggle-row">
              <span className="tbl-toggle-name">表尾行</span>
              <span className="tbl-toggle-count">{parts.tfoot ? parts.tfoot.children.length : 0} 行</span>
              <button className="tbl-mini" title="在表尾区块末尾加一行 td" onClick={() => runOp({ kind: 'addFooterRow' })}><Icon name="plus" size={11} /></button>
              <button className="tbl-mini danger" title="删掉表尾区块最后一行" onClick={() => runOp({ kind: 'removeFooterRow' })}><Icon name="minus" size={11} /></button>
            </div>
            <div className="tbl-toggle-row">
              <span className="tbl-toggle-name">表格标题</span>
              <span className="tbl-toggle-count">{parts.caption ? '有' : '无'}</span>
              <button
                className="tbl-mini"
                title={parts.caption ? '删掉表格标题' : '给表格加一条 caption 标题'}
                onClick={() => runOp(parts.caption ? { kind: 'removeCaption' } : { kind: 'addCaption' })}
              >{parts.caption ? <Icon name="minus" size={11} /> : <Icon name="plus" size={11} />}</button>
            </div>
            {parts.caption && (
              <label className="tbl-field">
                <span>标题文字</span>
                <input
                  value={parts.caption.text ?? ''}
                  onChange={(e) => useScene.getState().setText(parts.caption!.id, e.target.value)}
                />
              </label>
            )}
          </div>

          {/* 表格样式 */}
          <div className="tbl-card">
            <div className="tbl-card-head">
              <div className="tbl-card-title">表格设置</div>
              <HelpButton
                title="表格设置（整张表）怎么调"
                content={'【预览】上面那块是"大致效果"预览（不是左边那张结构网格）：\n底色 / 字色 / 字号 / 外框线型粗细颜色 / 圆角 / 阴影 / 边框间距 / 标题位置 都会立刻画出来。\n注意：预览只画外观：宽度与布局算法（auto / fixed）影响的是真实排版与导出结果，预览里不体现。\n\n【宽度】整张表占容器多宽。100% = 撑满；写 480px 就是固定宽。\n\n【布局算法】\n· auto 自动：浏览器按内容自己分配列宽（内容长的列更宽）\n· fixed 固定：严格按第一行各列的宽度分，之后的列不会再被内容撑变 —— 数据对齐更整齐\n\n【边框合并】\n· collapse 合并：相邻格共用一条线，传统表格的样子\n· separate 分离：每格各自有边框，中间留缝（配合"边框间距"做卡片感）\n\n【边框间距】只在"分离"模式下生效：格子之间留多少空隙，例如 2px。\n\n【外框样式 / 粗细 / 颜色】整张表最外面那一圈边框。\n【圆角】表格四角切圆，配合"边框合并 = 分离"才看得出效果。\n【阴影】整张表底下的投影，例如 0 6px 20px rgba(15,23,42,.08)。\n\n注意：这里每改一项，左边表格与上面预览都会立刻跟着变；连续输入算一条撤销记录。'}
              />
            </div>

            {/* 大致效果预览：按当前样式把"这张表长什么样"画出来，改下方任意一项立刻变 */}
            <div className="tpv-wrap">
              <div className="tpv-label">预览 · 大致效果</div>
              {parts.caption && captionTop && (
                <div className="tpv-caption">{parts.caption.text?.trim() || '表格标题'}</div>
              )}
              <div
                className="tpv-table"
                style={{
                  ...tableLiveStyle(table.style),
                  display: 'flex',
                  flexDirection: 'column',
                  gap: table.style.borderCollapse === 'separate' ? (table.style.borderSpacing || '2px') : '0px',
                  padding: '2px'
                }}
              >
                {[0, 1, 2].map((r) => (
                  <div
                    className="tpv-row"
                    key={r}
                    style={{ display: 'flex', gap: table.style.borderCollapse === 'separate' ? (table.style.borderSpacing || '2px') : '0px' }}
                  >
                    {[0, 1, 2].map((c) => (
                      <div
                        key={c}
                        className={'tpv-cell' + (r === 0 ? ' is-head' : '')}
                        style={{
                          flex: '1 1 0',
                          minWidth: 0,
                          padding: '4px 6px',
                          fontSize: table.style.fontSize || '11px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          border: (table.style.borderTopStyle && table.style.borderTopStyle !== 'none')
                            ? `${table.style.borderTopWidth || '1px'} ${table.style.borderTopStyle} ${table.style.borderTopColor || 'var(--border)'}`
                            : '1px solid var(--border)'
                        }}
                      >
                        {r === 0 ? `列 ${c + 1}` : `${r} · ${c + 1}`}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              {parts.caption && !captionTop && (
                <div className="tpv-caption">{parts.caption.text?.trim() || '表格标题'}</div>
              )}
            </div>
            <div className="tbl-field-row">
              <label className="tbl-field small">
                <span>宽度 <em>整表占多宽</em></span>
                <TblNum
                  value={table.style.width}
                  placeholder="100"
                  min={0}
                  units={['%', 'px', 'vw', 'rem', 'em']}
                  onStart={beginEdit}
                  onEnd={endEdit}
                  onCommit={(v) => setStyleOf(tableId, { width: v || undefined })}
                />
              </label>
              <label className="tbl-field small">
                <span>布局算法 <em>列宽怎么分</em></span>
                <Select value={table.style.tableLayout ?? ''} onChange={(e) => setStyleOf(tableId, { tableLayout: e.target.value })}>
                  <option value="">auto 按内容自动</option>
                  <option value="fixed">fixed 按首行固定</option>
                </Select>
              </label>
            </div>
            <div className="tbl-field-row">
              <label className="tbl-field small">
                <span>边框合并 <em>格与格之间</em></span>
                <Select value={table.style.borderCollapse ?? ''} onChange={(e) => setStyleOf(tableId, { borderCollapse: e.target.value })}>
                  <option value="">默认</option>
                  <option value="collapse">collapse 共线</option>
                  <option value="separate">separate 分离</option>
                </Select>
              </label>
              <label className="tbl-field small">
                <span>边框间距 <em>分离时的缝</em></span>
                <TblNum
                  value={table.style.borderSpacing}
                  placeholder="2"
                  min={0} max={40}
                  units={['px', 'rem', 'em']}
                  onStart={beginEdit}
                  onEnd={endEdit}
                  onCommit={(v) => setStyleOf(tableId, { borderSpacing: v || undefined })}
                />
              </label>
            </div>
            <div className="tbl-field-row">
              <label className="tbl-field small">
                <span>外框样式 <em>最外圈线型</em></span>
                <Select value={table.style.borderTopStyle ?? ''} onChange={(e) => {
                  const v = e.target.value;
                  setStyleOf(tableId, { borderTopStyle: v, borderRightStyle: v, borderBottomStyle: v, borderLeftStyle: v });
                }}>
                  <option value="">无</option>
                  {BORDER_STYLES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                </Select>
              </label>
              <label className="tbl-field small">
                <span>边框粗细 <em>多少像素</em></span>
                <TblNum
                  value={table.style.borderTopWidth}
                  placeholder="1"
                  min={0} max={20}
                  units={['px', 'rem', 'em']}
                  onStart={beginEdit}
                  onEnd={endEdit}
                  onCommit={(v) => setStyleOf(tableId, {
                    borderTopWidth: v || undefined, borderRightWidth: v || undefined,
                    borderBottomWidth: v || undefined, borderLeftWidth: v || undefined
                  })}
                />
              </label>
            </div>
            <div className="tbl-field-row">
              <label className="tbl-field small">
                <span>边框颜色 <em>四条边一起</em></span>
                <div className="tbl-color-row">
                  <ColorField
                    value={table.style.borderTopColor ?? ''}
                    fallback="#d0d7de"
                    inputClassName="tbl-color-input"
                    onInputFocus={beginEdit}
                    onChange={(v) => setStyleOf(tableId, { borderTopColor: v, borderRightColor: v, borderBottomColor: v, borderLeftColor: v })}
                    onInputBlur={endEdit}
                    onModalOpen={beginEdit}
                    onModalClose={endEdit}
                  />
                </div>
              </label>
              <label className="tbl-field small">
                <span>圆角 <em>表格四角</em></span>
                <TblNum
                  value={table.style.borderTopLeftRadius}
                  placeholder="0"
                  min={0} max={60}
                  units={['px', 'rem', 'em', '%']}
                  onStart={beginEdit}
                  onEnd={endEdit}
                  onCommit={(v) => setStyleOf(tableId, {
                    borderTopLeftRadius: v || undefined, borderTopRightRadius: v || undefined,
                    borderBottomRightRadius: v || undefined, borderBottomLeftRadius: v || undefined
                  })}
                />
              </label>
            </div>
            <div className="tbl-field-row">
              <label className="tbl-field small">
                <span>字号 <em>整表默认</em></span>
                <TblNum
                  value={table.style.fontSize}
                  placeholder="继承"
                  min={FONT_MIN} max={FONT_MAX} precision={1}
                  onStart={beginEdit}
                  onEnd={endEdit}
                  onCommit={(v) => setStyleOf(tableId, { fontSize: v || undefined })}
                />
              </label>
              <label className="tbl-field small">
                <span>标题位置 <em>caption 放哪</em></span>
                <Select value={table.style.captionSide ?? ''} onChange={(e) => setStyleOf(tableId, { captionSide: e.target.value })}>
                  <option value="">默认（上）</option>
                  <option value="top">top 表上方</option>
                  <option value="bottom">bottom 表下方</option>
                </Select>
              </label>
            </div>
            <div className="tbl-field-row">
              <label className="tbl-field small">
                <span>字色 <em>整表默认</em></span>
                <ColorPicker elementId={tableId} styleKey="color" fallback="#1f2328" />
              </label>
              <label className="tbl-field small">
                <span>底色 <em>整表默认</em></span>
                <ColorPicker elementId={tableId} styleKey="backgroundColor" fallback="#ffffff" />
              </label>
            </div>
            <div className="tbl-field-row">
              <label className="tbl-field">
                <span>阴影 <em>例如 0 6px 20px rgba(15,23,42,.08)</em></span>
                <input
                  value={table.style.boxShadow ?? ''}
                  placeholder="可留空"
                  onFocus={beginEdit}
                  onBlur={endEdit}
                  onChange={(e) => setStyleOf(tableId, { boxShadow: e.target.value })}
                />
              </label>
            </div>
          </div>

          {/* 预设 */}
          <div className="tbl-card">
            <div className="tbl-card-head">
              <div className="tbl-card-title">一键预设样式</div>
              <HelpButton
                title="预设会改什么"
                content={'点一下 = 一次性套好一整张表的外观：表格本身的样式写进 table，\n单元格的公共部分写进子选择器规则（导出后是一段干净的 CSS，而不是给每个 td 塞行内样式）。\n\n· 表头底色、斑马纹这类"逐格不一样"的，会直接写到对应格子身上；\n· 套预设会覆盖上一次预设留下的同类设置，但不会动你在别处手改的其他属性。'}
              />
            </div>
            <div className="tbl-preset-grid">
              {TABLE_STYLE_PRESETS.map((p) => (
                <button key={p.id} className="tbl-preset" title={p.desc} onClick={() => applyPreset(p.id)}>
                  <PresetThumb preset={p} />
                  <b>{p.name}</b>
                  <span>{p.desc}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 结构模板 */}
          <div className="tbl-card">
            <div className="tbl-card-head">
              <div className="tbl-card-title">结构模板（插到画布）</div>
              <HelpButton
                title="结构模板怎么用"
                content={'插入的是**一张全新的表**（带样例内容），会放在当前表格所在的同一个容器里，\n插完自动回到编辑器、并选中新表所在的上下文，方便你接着改。\n\n想改的是"当前这张表"？直接在左边网格上拖轨道 / 框选就够了，不用模板。'}
              />
            </div>
            <div className="tbl-preset-grid">
              {TABLE_STRUCTURE_TEMPLATES.map((t) => (
                <button key={t.id} className="tbl-preset" title={t.desc} onClick={() => insertTemplate(t.id)}>
                  <b>{t.name}</b>
                  <span>{t.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 拖动时的计数气泡（fixed，跟随指针） */}
      {railDrag && createPortal(
        <div className="tbl-count-badge" style={{ left: railDrag.x + 16, top: railDrag.y + 16 }}>
          <b>{railDrag.count}</b> {railDrag.axis === 'col' ? '列' : '行'}
          <span>松手插入 · Esc 取消</span>
        </div>,
        document.body
      )}

      {/* 复制结果提示（Ctrl+C / Ctrl+Shift+C） */}
      {toast && createPortal(
        <div className="tbl-toast">{toast}</div>,
        document.body
      )}
    </div>
  );
}

/** 统一的样式写入入口（都走 store.updateStyle → 有 undo） */
function setStyleOf(id: string, patch: Partial<ElementStyle>) {
  useScene.getState().updateStyle(id, patch);
}

/**
 * 复制文本到系统剪贴板。
 * ⚠ 不用 navigator.clipboard 打头：打包版是 file:// 载入的，不是安全上下文，
 *   navigator.clipboard 可能整个不存在。textarea + execCommand 在老环境下更稳。
 */
function copyText(text: string): boolean {
  if (!text) return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (ok) return true;
  } catch { /* 落到下面的兜底 */ }
  try {
    void navigator.clipboard?.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ============================================================================
// 面板统一的「数字 + 单位」输入
// ----------------------------------------------------------------------------
// 交互与编辑器外面的属性面板**完全一致**（复用 lib/wheelAdjust）：
//   · 点一下输入框 → 正常打字；
//   · 聚焦状态下滚轮 → 上下调数值，**按住 Shift 一次调 10**；
//   · 单位用右边的下拉框选，默认 px。
// 值一律存成 `8px` / `1.5rem` 这种带单位字符串；清空输入 = 删掉该属性（回继承）。
// ============================================================================
const TBL_UNITS = ['px', 'rem', 'em', '%', 'vw', 'vh', 'pt'];

/** '8px' → { num: '8', unit: 'px' }；复杂值（calc 等）原样透传 */
function splitValue(v: string | undefined, fallbackUnit = 'px'): { num: string; unit: string } {
  const s = String(v ?? '').trim();
  if (!s) return { num: '', unit: fallbackUnit };
  const m = /^(-?[\d.]+)\s*([a-z%]*)$/i.exec(s);
  if (!m) return { num: s, unit: fallbackUnit };
  return { num: m[1], unit: m[2] || fallbackUnit };
}

/** 预设缩略图：用预设自己的样式画一张 3×3 小表 —— 不然光看名字不知道长什么样 */
function PresetThumb({ preset }: { preset: TableStylePreset }) {
  const t = preset.table ?? {};
  const line = t.borderTopColor || '#d8dee6';
  const wrap: React.CSSProperties = {
    background: t.backgroundColor || '#fff',
    border: `${t.borderTopWidth || '1px'} ${t.borderTopStyle || 'solid'} ${line}`,
    borderRadius: t.borderTopLeftRadius || '5px',
    boxShadow: t.boxShadow || undefined,
    padding: '3px',
    display: 'flex',
    flexDirection: 'column',
    gap: t.borderCollapse === 'separate' ? (t.borderSpacing || '2px') : '0px',
    overflow: 'hidden'
  };
  const cell = (head: boolean, zebra: boolean): React.CSSProperties => ({
    flex: '1 1 0',
    minWidth: 0,
    height: '9px',
    padding: '2px 4px',
    color: head ? (preset.headColor || '#ffffff') : '#9aa4b2',
    background: head ? (preset.headBg || 'transparent') : (zebra ? (preset.zebra || 'transparent') : 'transparent'),
    borderBottom: `1px solid ${line}`
  });
  return (
    <div className="tbl-preset-thumb" style={wrap} aria-hidden="true">
      <div className="tbl-preset-thumb-row">
        {[0, 1, 2].map((i) => <span key={i} style={cell(true, false)} />)}
      </div>
      <div className="tbl-preset-thumb-row">
        {[0, 1, 2].map((i) => <span key={i} style={cell(false, false)} />)}
      </div>
      <div className="tbl-preset-thumb-row">
        {[0, 1, 2].map((i) => <span key={i} style={cell(false, true)} />)}
      </div>
    </div>
  );
}

function TblNum(props: {
  value: string | undefined;
  /** 写入（单位已拼好）；传空字符串表示删除该属性 */
  onCommit: (v: string) => void;
  onStart?: () => void;
  onEnd?: () => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  placeholder?: string;
  title?: string;
  disabled?: boolean;
  /** 不显示单位下拉（内边距四边共用单位时用，避免一排四个下拉框） */
  hideUnit?: boolean;
  /** 自定义单位候选（默认 TBL_UNITS） */
  units?: string[];
}) {
  const { value, onCommit, onStart, onEnd, unit: defaultUnit = 'px', min, max, step = 1, precision = 0, hideUnit } = props;
  const unitList = props.units ?? TBL_UNITS;
  const parsed = splitValue(value, defaultUnit);
  const [num, setNum] = useState(parsed.num);
  const [unit, setUnit] = useState(parsed.unit);
  const focused = useRef(false);

  // 外部值变化（换选中格 / 别的操作改了样式）→ 同步显示；正在打字时不要打断
  useEffect(() => {
    if (focused.current) return;
    const p = splitValue(value, defaultUnit);
    setNum(p.num);
    setUnit(p.unit);
  }, [value, defaultUnit]);

  const commit = (n: string, u: string) => {
    const t = n.trim();
    if (!t) { onCommit(''); return; }
    onCommit(t + u);
  };

  const wheel = useWheelAdjust({
    getBase: () => parseFloat(num) || 0,
    onStart: () => onStart?.(),
    onPreview: (v) => { setNum(String(v)); commit(String(v), unit); },
    onCommit: (v) => commit(String(v), unit),
    min, max, step, precision,
    disabled: props.disabled || !/^-?[\d.]*$/.test(num)
  });

  return (
    <div className="tbl-num">
      <input
        ref={wheel.ref}
        className="tbl-num-input"
        type="text"
        inputMode="decimal"
        value={num}
        placeholder={props.placeholder ?? '只填数字'}
        title={props.title ?? '点一下输入框：滚动滚轮调数值（上滚增大 / 下滚减小），按住 Shift 一次调 10'}
        disabled={props.disabled}
        onFocus={() => { focused.current = true; onStart?.(); }}
        onChange={(e) => { setNum(e.target.value); commit(e.target.value, unit); }}
        onBlur={() => { focused.current = false; wheel.finish(); onEnd?.(); }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      />
      <Select
        className="tbl-num-unit"
        value={unit}
        disabled={props.disabled}
        title="单位（默认 px）"
        style={hideUnit ? { display: 'none' } : undefined}
        onChange={(e) => { const u = e.target.value; setUnit(u); commit(num, u); }}
      >
        {/* 当前值带了一个不在候选里的单位（老数据 / 手改过）→ 临时补一条，避免下拉显示错位 */}
        {unit && !unitList.includes(unit) && <option value={unit}>{unit}</option>}
        {unitList.map((u) => <option key={u} value={u}>{u}</option>)}
      </Select>
    </div>
  );
}

/** 找某节点的父容器 id（找不到就返回 null = 插到画布根） */
function findParentOf(root: SceneElement, id: string): string | null {
  for (const c of root.children) {
    if (c.id === id) return root.id;
    const r = findParentOf(c, id);
    if (r) return r;
  }
  return null;
}
