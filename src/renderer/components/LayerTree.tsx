import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { useScene, CONTAINER_TAGS } from '@store/sceneStore';
import type { SceneElement } from '@lib/types';
import { HelpButton } from './HelpButton';
import { Icon, type IconName } from './Icon';

// BlockCanvas · 图层树 (DOM 结构)
// - 树状递归展示 DOM 嵌套关系
// - 支持选择、展开/收起、重命名、隐藏、锁定、快速移动
// - 拖拽排序功能：开启后支持任意跨层级拖拽、移入/移出容器，并在顶部给出关系选择器失效提示

const TYPE_LABELS: Record<string, string> = {
  div: 'div 容器', section: 'section 区块', header: 'header 页眉', nav: 'nav 导航',
  footer: 'footer 页脚', main: 'main 主区', article: 'article 文章', aside: 'aside 侧栏',
  figure: 'figure 图文', blockquote: 'blockquote 引用',
  h1: 'h1 标题', h2: 'h2 标题', h3: 'h3 标题', h4: 'h4 标题',
  p: 'p 段落', span: 'span 行内', strong: 'strong 加粗', em: 'em 斜体',
  mark: 'mark 高亮', small: 'small 小字', code: 'code 代码', del: 'del 删除线',
  sup: 'sup 上标', sub: 'sub 下标', label: 'label 标签', a: 'a 链接',
  ul: 'ul 无序列表', ol: 'ol 有序列表', li: 'li 列表项',
  table: 'table 表格', tr: 'tr 表格行', th: 'th 表头格', td: 'td 单元格',
  figcaption: 'figcaption 图注',
  button: 'button 按钮', input: 'input 输入', textarea: 'textarea 文本域',
  form: 'form 表单', img: 'img 图片', hr: 'hr 分割线', br: 'br 换行',
  iframe: 'iframe 嵌入', video: 'video 视频', audio: 'audio 音频'
};

/**
 * 图层树。
 *
 * `dragToggle`：
 *   · 'inline'（默认，桌面端）—— 拖拽开关就画在树自己的标题栏里；
 *   · 'external'（竖屏）—— 开关被挪到下方图层面板的**左侧栏**（用户原话：
 *     「图层面板左侧就是图层和属性，以及开启拖动按钮也放到左侧」），
 *     这时树里不能再画一颗（否则同一个开关出现两次）。
 *     外部模式用受控的 `dragEnabled` / `onDragEnabledChange`。
 */
export function LayerTree({
  portrait = false,
  dragToggle = 'inline',
  dragEnabled: dragEnabledProp,
  onDragEnabledChange
}: {
  portrait?: boolean;
  dragToggle?: 'inline' | 'external';
  dragEnabled?: boolean;
  onDragEnabledChange?: (v: boolean) => void;
}) {
  const root = useScene((s) => s.scene.root);
  const selectedIds = useScene((s) => s.scene.selectedIds);
  const select = useScene((s) => s.selectElement);
  const reparent = useScene((s) => s.reparent);

  // 拖拽排序开关状态（记忆到 localStorage）
  const [dragInner, setDragInner] = useState<boolean>(() => {
    try { return localStorage.getItem('bc-layer-drag') === '1'; } catch { return false; }
  });
  // 外部模式（竖屏左侧栏）用受控值，内部模式用自己那份
  const external = dragToggle === 'external';
  const dragEnabled = external ? !!dragEnabledProp : dragInner;

  const toggleDrag = (v: boolean) => {
    if (!external) {
      setDragInner(v);
      try { localStorage.setItem('bc-layer-drag', v ? '1' : '0'); } catch {}
    }
    onDragEnabledChange?.(v);
  };

  // 拖拽状态
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; pos: 'above' | 'inside' | 'below' } | null>(null);

  const handleRootDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const id = e.dataTransfer.getData('text/plain') || draggedId;
    if (id && id !== root.id) {
      reparent(id, root.id, root.children.length);
    }
    setDraggedId(null);
    setDropTarget(null);
  };

  return (
    <div className="layer-tree">
      {/* 外部模式（竖屏图层面板）左侧栏已经有「拖动 / 关闭」两颗按钮了，
          标题栏里再画一颗就成了同一个开关两个地方 —— 整条 header 直接不渲染。 */}
      {!external && (
        <div className="layer-tree-header">
          <div className="layer-tree-title">
            <span>图层结构</span>
            <HelpButton
              title="图层树功能说明"
              content={'【图层树】\n\n· 单击选中，Ctrl+点击多选。\n· 开启拖拽排序后，可按住节点上下调序，或拖入容器形成嵌套。\n\n注意：跨父容器移动后，元素此前的智能关系选择器（如 .hero > h1）可能失效，建议重新关联。'}
            />
          </div>
          <div className="layer-drag-toggle-wrap">
            <button
              className={"layer-drag-toggle-btn" + (dragEnabled ? ' active' : '')}
              onClick={() => toggleDrag(!dragEnabled)}
              title={dragEnabled ? '拖拽排序已开启（可直接按住节点拖动重排）。点击关闭' : '点击开启拖拽排序模式'}
            >
              <Icon name="hand" size={12} /> {portrait ? '开启拖动' : '拖拽排序'}
            </button>
          </div>
        </div>
      )}

      {dragEnabled && (
        <div className="layer-drag-warn">
          <Icon name="lightbulb" size={12} />
          <span>按住节点上下调序，拖入容器可嵌套；拖到画布根可移出最外层。</span>
        </div>
      )}

      {/* 画布根节点行（可作为拖出到最外层的放置目标） */}
      <div
        className={"layer-row root-row" + (dropTarget?.id === root.id ? ' drop-inside' : '')}
        // v0.4.5：根行以前没有左内边距 → 图标紧贴面板左边框（全界面审计的
        // 「内容行贴左边」规则抓到了它）。和子行一样从 8px 起，视觉上才是一棵树。
        style={{ paddingLeft: 8 }}
        onClick={() => select(root.id)}
        onDragOver={(e) => {
          if (!dragEnabled) return;
          e.preventDefault();
          setDropTarget({ id: root.id, pos: 'inside' });
        }}
        onDragLeave={() => {
          if (dropTarget?.id === root.id) setDropTarget(null);
        }}
        onDrop={handleRootDrop}
      >
        <span className="layer-icon"><Icon name="file" size={12} /></span>
        <span className="layer-name">画布根 (body)</span>
        <span className="field-hint" style={{ fontSize: 10 }}>拖到此处移至最外层</span>
      </div>

      {root.children.map((c, idx) => (
        <LayerRow
          key={c.id}
          node={c}
          depth={0}
          index={idx}
          parentId={root.id}
          selectedIds={selectedIds}
          dragEnabled={dragEnabled}
          portrait={portrait}
          draggedId={draggedId}
          setDraggedId={setDraggedId}
          dropTarget={dropTarget}
          setDropTarget={setDropTarget}
        />
      ))}

      {root.children.length === 0 && (
        <div className="hint" style={{ padding: 12, textAlign: 'center' }}>画布为空，从下方插入元素</div>
      )}
    </div>
  );
}

function LayerRow(props: {
  node: SceneElement;
  depth: number;
  index: number;
  parentId: string;
  selectedIds: string[];
  dragEnabled: boolean;
  /** 竖屏档位：行内操作按钮不渲染，改成"长按出行菜单"（用户要求） */
  portrait?: boolean;
  draggedId: string | null;
  setDraggedId: (id: string | null) => void;
  dropTarget: { id: string; pos: 'above' | 'inside' | 'below' } | null;
  setDropTarget: (t: { id: string; pos: 'above' | 'inside' | 'below' } | null) => void;
}) {
  const {
    node, depth, index, parentId, selectedIds,
    dragEnabled, portrait = false, draggedId, setDraggedId, dropTarget, setDropTarget
  } = props;
  const [expanded, setExpanded] = useState(true);
  const rowRef = useRef<HTMLDivElement>(null);
  /** 竖屏长按菜单的位置（null=关闭）。拖动模式下永远不开（用户："拖动模式不弹右键菜单"） */
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const holdTimer = useRef(0);
  const holdFired = useRef(false);

  const isSelected = selectedIds.includes(node.id);
  const select = useScene((s) => s.selectElement);
  const toggleSelect = useScene((s) => s.toggleSelect);
  const moveChild = useScene((s) => s.moveChild);
  const reparent = useScene((s) => s.reparent);
  const removeElement = useScene((s) => s.removeElement);
  const duplicateElement = useScene((s) => s.duplicateElement);
  const copyElement = useScene((s) => s.copyElement);
  const pasteInto = useScene((s) => s.pasteInto);
  const clipboard = useScene((s) => s.clipboard);
  const toggleHidden = useScene((s) => s.toggleHidden);
  const toggleLocked = useScene((s) => s.toggleLocked);

  const isContainer = CONTAINER_TAGS.has(node.type);
  const canPasteInto = isContainer;

  /** 抬手 / 移出这一行就取消长按计时（否则滑一下就误弹菜单） */
  const cancelHold = () => {
    if (holdTimer.current) { window.clearTimeout(holdTimer.current); holdTimer.current = 0; }
  };
  useEffect(() => cancelHold, []);

  // 选中元素时自动滚动到该行
  //
  // v0.4.5 第十六批（用户反馈）：「图层页面的时候，选中下面的元素，
  // 选中的元素在图层这个页面居然是最后一个，应该在中间一点吧。」
  //
  // 原因：以前用 `scrollIntoView({ block: 'nearest' })` —— 它的语义是"只要可见就不动"，
  // 所以选中的行会贴在容器**最下沿**（看起来像"列表的最后一条"），上方留白极多，
  // 用户没法一眼看出它前后还有哪些兄弟。
  //
  // 改成：只滚**最近的滚动容器**（不用 scrollIntoView，避免把整页也带着滚），
  // 把选中行放到容器**垂直中线**位置。
  useEffect(() => {
    if (!isSelected) return;
    const row = rowRef.current;
    if (!row) return;
    // 往上找第一个真正能滚的祖先
    let scroller: HTMLElement | null = row.parentElement;
    while (scroller) {
      const oy = getComputedStyle(scroller).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && scroller.scrollHeight > scroller.clientHeight + 1) break;
      scroller = scroller.parentElement;
    }
    if (!scroller) return;
    const sr = scroller.getBoundingClientRect();
    const rr = row.getBoundingClientRect();
    // 目标：行的中线对齐容器中线
    const delta = (rr.top + rr.height / 2) - (sr.top + sr.height / 2);
    if (Math.abs(delta) < 2) return;
    scroller.scrollBy({ top: delta, behavior: 'smooth' });
  }, [isSelected]);

  // 拖拽事件处理
  const handleDragStart = (e: React.DragEvent) => {
    if (!dragEnabled) return;
    e.stopPropagation();
    e.dataTransfer.setData('text/plain', node.id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggedId(node.id);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!dragEnabled || !draggedId || draggedId === node.id) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = e.currentTarget.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;
    const h = rect.height;

    let pos: 'above' | 'inside' | 'below';
    if (isContainer && offsetY > h * 0.25 && offsetY < h * 0.75) {
      pos = 'inside';
    } else if (offsetY <= h / 2) {
      pos = 'above';
    } else {
      pos = 'below';
    }
    setDropTarget({ id: node.id, pos });
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.stopPropagation();
    if (dropTarget?.id === node.id) {
      setDropTarget(null);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!dragEnabled) return;
    e.preventDefault();
    e.stopPropagation();
    const targetId = e.dataTransfer.getData('text/plain') || draggedId;
    if (!targetId || targetId === node.id) {
      setDraggedId(null);
      setDropTarget(null);
      return;
    }

    if (dropTarget) {
      if (dropTarget.pos === 'inside' && isContainer) {
        reparent(targetId, node.id, node.children.length);
        setExpanded(true);
      } else if (dropTarget.pos === 'above') {
        reparent(targetId, parentId, index);
      } else if (dropTarget.pos === 'below') {
        reparent(targetId, parentId, index + 1);
      }
    }
    setDraggedId(null);
    setDropTarget(null);
  };

  const isCurrentDrop = dropTarget?.id === node.id;
  const dropClass = isCurrentDrop ? ` drop-${dropTarget.pos}` : '';
  const isDraggingSelf = draggedId === node.id;

  // 关系选择器或类名标记
  const relSel = (node.attrs?.relSelector ?? '').trim();
  const cls = (node.attrs?.className ?? '').trim();

  return (
    <div className={"layer-branch" + (isDraggingSelf ? " is-dragging" : "")}>
      <div
        ref={rowRef}
        className={"layer-row" + (isSelected ? " selected" : "") + (node.hidden ? " row-hidden" : "") + dropClass}
        title={[
          TYPE_LABELS[node.type] ?? node.type,
          relSel ? `[${relSel}]` : cls ? `[.${cls}]` : '',
          node.text ? `· ${node.text}` : '',
          node.hidden ? '（已隐藏）' : '',
          node.locked ? '（已锁定）' : ''
        ].filter(Boolean).join(' ')}
        style={{ paddingLeft: 8 + depth * 12 }}
        draggable={dragEnabled && !node.locked}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onPointerDown={(e) => {
          e.stopPropagation();
          // 竖屏：长按 450ms 弹出这一行的操作菜单（行内按钮已全部删除）。
          // 拖动模式下手势属于拖拽，不许再弹菜单（用户："拖动模式不弹右键菜单"）。
          if (portrait && !dragEnabled) {
            holdFired.current = false;
            if (holdTimer.current) window.clearTimeout(holdTimer.current);
            const x = e.clientX;
            const y = e.clientY;
            holdTimer.current = window.setTimeout(() => {
              holdFired.current = true;
              setMenuAt({ x, y });
            }, 450);
          }
          if (e.ctrlKey || e.metaKey) toggleSelect(node.id);
          else select(node.id);
        }}
        onPointerUp={cancelHold}
        onPointerLeave={cancelHold}
        onPointerCancel={cancelHold}
      >
        {node.children.length > 0 ? (
          <button
            className="layer-toggle"
            onClick={(e) => { e.stopPropagation(); setExpanded(!expanded); }}
            title={expanded ? "收起" : "展开"}
          >
            {expanded ? <Icon name="chevronDown" size={12} /> : <Icon name="chevronRight" size={12} />}
          </button>
        ) : (
          <span className="layer-toggle-placeholder" />
        )}
        <span className="layer-icon">
          {node.hidden
            ? <Icon name="block" size={12} />
            : node.locked
              ? <Icon name="lock" size={12} />
              : <Icon name={typeIcon(node.type)} size={12} />}
        </span>
        <span className="layer-name">{TYPE_LABELS[node.type] ?? node.type}</span>
        {relSel && <span className="layer-rel-badge" title={relSel}><Icon name="bolt" size={10} /></span>}
        {cls && !relSel && <span className="layer-cls-badge" title={cls}>.{cls.split(/\s+/)[0]}</span>}
        {node.text && <span className="layer-text-preview">{"· " + node.text}</span>}
        {/* v0.4.6 竖屏：这排按钮全部不渲染，改成"长按出行菜单"（用户要求） */}
        {!portrait && (
        <span className="layer-actions" onClick={(e) => e.stopPropagation()}>
          <button title="上移" onClick={() => moveChild(node.id, 'up')}><Svg><ChevronUp /></Svg></button>
          <button title="下移" onClick={() => moveChild(node.id, 'down')}><Svg><ChevronDown /></Svg></button>
          <button title={node.hidden ? "显示" : "隐藏"} onClick={() => toggleHidden(node.id)}>
            <Svg>{node.hidden ? <EyeOff /> : <Eye />}</Svg>
          </button>
          <button title={node.locked ? "解锁" : "锁定"} onClick={() => toggleLocked(node.id)}>
            <Svg>{node.locked ? <Lock /> : <LockOpen />}</Svg>
          </button>
          <button title="复制" onClick={() => duplicateElement(node.id)}><Svg><CopyIcon /></Svg></button>
          <button title="拷贝到剪贴板" onClick={() => copyElement(node.id)}><Svg><ClipboardCopy /></Svg></button>
          {canPasteInto && clipboard && (
            <button title="粘贴到此元素" onClick={() => pasteInto(node.id)}><Svg><ClipboardPaste /></Svg></button>
          )}
          <button title="删除" className="layer-del" onClick={() => removeElement(node.id)}><Svg><Trash /></Svg></button>
        </span>
        )}
      </div>
      {expanded && node.children.length > 0 && (
        <div className="layer-children">
          {node.children.map((c, idx) => (
            <LayerRow
              key={c.id}
              node={c}
              depth={depth + 1}
              index={idx}
              parentId={node.id}
              selectedIds={selectedIds}
              dragEnabled={dragEnabled}
              draggedId={draggedId}
              setDraggedId={setDraggedId}
              dropTarget={dropTarget}
              setDropTarget={setDropTarget}
              portrait={portrait}
            />
          ))}
        </div>
      )}

      {/* 竖屏：长按这一行弹出的操作菜单（Portal 到 body，不受面板裁切）。
          往上偏 12px 出在手指上方 —— 松手那一下不会直接点到第一项。 */}
      {portrait && menuAt && (() => {
        const W = 172;
        const H = 3 * 44 + 12;
        const left = Math.min(Math.max(8, menuAt.x - W / 2), Math.max(8, window.innerWidth - W - 8));
        const top = Math.min(Math.max(8, menuAt.y - H - 12), Math.max(8, window.innerHeight - H - 8));
        return createPortal(
          <>
            <div className="layer-menu-scrim" onPointerDown={() => setMenuAt(null)} />
            <div className="layer-menu pt-menu-panel" style={{ left, top, width: W }} role="menu">
              {/* 只放这三项（用户第三问选的是"只放删除 / 复制 / 粘贴"）：
                  调顺序交给「开启拖动」，不在菜单里再放一份。 */}
              <button role="menuitem" onClick={() => { removeElement(node.id); setMenuAt(null); }}>删除</button>
              <button role="menuitem" onClick={() => { duplicateElement(node.id); setMenuAt(null); }}>复制</button>
              <button
                role="menuitem"
                disabled={!canPasteInto || !clipboard}
                onClick={() => { pasteInto(node.id); setMenuAt(null); }}
              >粘贴到内部</button>
            </div>
          </>,
          document.body
        );
      })()}
    </div>
  );
}

function typeIcon(t: string): IconName {
  // 统一走 SVG 图标集，避免单字符字形在不同字体下大小不一、错位重叠
  const m: Record<string, IconName> = {
    div: 'rect', section: 'grid', header: 'rows', nav: 'menu',
    footer: 'rows', main: 'fill', article: 'note', aside: 'columns',
    figure: 'image', blockquote: 'quote',
    h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading',
    p: 'text', span: 'text', strong: 'bold', em: 'italic',
    mark: 'highlighter', small: 'text', code: 'code', del: 'scissors',
    sup: 'text', sub: 'text', label: 'tag', a: 'link',
    ul: 'list', ol: 'list', li: 'dot',
    table: 'grid', tr: 'rows', th: 'columns', td: 'square',
    figcaption: 'comment',
    button: 'radio', input: 'keyboard', textarea: 'note', form: 'rect',
    img: 'image', hr: 'minus', br: 'enter',
    iframe: 'layout', video: 'video', audio: 'play'
  };
  return m[t] ?? 'square';
}

// ============ 行内 SVG 图标 ============
function Svg({ children }: { children: ReactNode }) {
  return (
    <svg
      width="12" height="12" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
const ChevronUp = () => <path d="m18 15-6-6-6 6" />;
const ChevronDown = () => <path d="m6 9 6 6 6-6" />;
const Eye = () => (
  <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>
);
const EyeOff = () => (
  <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><path d="m2 2 20 20" /><circle cx="12" cy="12" r="3" /></>
);
const Lock = () => (
  <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>
);
const LockOpen = () => (
  <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.8-.6" /></>
);
const CopyIcon = () => (
  <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>
);
const ClipboardCopy = () => (
  <><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /></>
);
const ClipboardPaste = () => (
  <><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="m9 12 3 3 3-3" /><path d="M12 9v6" /></>
);
const Trash = () => (
  <><path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /></>
);
