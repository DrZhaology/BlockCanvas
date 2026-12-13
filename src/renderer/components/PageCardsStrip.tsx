// ============================================================================
// BlockCanvas · 页面卡片栏（v0.4.7 第 9 批，第 11 批改成"和项目标签一模一样"）
// ----------------------------------------------------------------------------
// 用户第 11 批的原话：
//   「各个页面的标签页要求和外面单页面项目的标签页一模一样，现在又重新写了一个。」
//   「最左侧放一个返回按钮，这个按钮也要有进入动画。」
//   「新增标签页加入从下往上进入、删除向下退出、会话焦点丝滑变化。」
//
// 所以这里不再自己发明一套卡片样式，而是**直接复用主标签的 DOM 结构与类名**：
//   .tab-item  >  .tab-rename-btn-front + .tab-title + .tab-indicator-slot(> .tab-close-btn)
// 视觉全部来自主标签那套 CSS，页面卡片只多一个 `.page-card` 作为"这是页面"的标记。
//
// 第 13 批新增两件事：
//   ① 页面标签也能**长按拖动排序**（用户："多页面项目内部，各个标签页不可拖动"）；
//      用的是和项目标签完全相同的 `useTabDrag`，手感一致；
//   ② 右侧不再重复写「N 页」—— 多页标识里已经有页数了（用户指出重复）。
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import { useScene } from '@store/sceneStore';
import { useTabStore } from '@store/tabStore';
import { collectPages, activePageIdOf, DEFAULT_PAGE_NAME } from '@shared/scenePages';
import { appConfirm } from '@lib/appConfirm';
import { useTabDrag } from '@lib/tabDrag';
import { Icon } from './Icon';
import { TabPagesBadge } from './TabPagesBadge';
import type { SceneGraph } from '@lib/types';

export function PageCardsStrip(props: {
  projectName: string;
  /** 整个项目有没有未保存的修改（Ctrl+S 一次保存全部页面） */
  dirty: boolean;
  onBack: () => void;
  onOpenInfo: () => void;
  /** 进入 / 退出动画档位（由 ProjectTabBar 的 Phase 状态机驱动） */
  phase: 'burst' | 'ready' | 'fade' | 'merge' | null;
  /** 进入前那张多页标签的左边位置（相对标签条内容区）—— 分裂 / 聚合的原点 */
  aggX: number;
}) {
  const { projectName, dirty, onBack, onOpenInfo, phase, aggX } = props;
  const scene = useScene((s) => s.scene);
  const addPage = useScene((s) => s.addPage);
  const removePage = useScene((s) => s.removePage);
  const renamePage = useScene((s) => s.renamePage);
  const sceneAtPage = useScene((s) => s.sceneAtPage);

  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  /** 正在播"向下退出"的页面（删除前先让它飞走，和项目标签一致） */
  const [closing, setClosing] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const pages = collectPages(scene);
  const activeId = activePageIdOf(scene);
  const canDelete = pages.length > 1;

  /** 页面拖动排序：和项目标签同一套 hook / 同一套手感 */
  const { drag, beginPress, endPress, offsetOf, suppressedClick } = useTabDrag({
    itemSelector: '.page-card',
    onDrop: (id, to) => useScene.getState().reorderPage(id, to)
  });

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  // 进来时把当前页滚进视野（页多的时候不至于"打开就是第一页"）
  useEffect(() => {
    const el = listRef.current?.querySelector('.page-card.is-active') as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);

  const switchTo = (pageId: string) => {
    if (pageId === activeId) return;
    if (suppressedClick.current) return;
    const next = sceneAtPage(pageId);
    if (!next) return;
    useTabStore.getState().loadSceneSilently(next as SceneGraph);
  };

  const beginRename = (pageId: string, name: string) => {
    setEditing(pageId);
    setDraft(name);
  };

  const commitRename = () => {
    const id = editing;
    const name = draft.trim();
    setEditing(null);
    if (!id || !name) return;
    const cur = pages.find((p) => p.id === id);
    if (cur && cur.name === name) return;
    renamePage(id, { name });
  };

  const addNewPage = () => {
    const id = addPage();
    const created = collectPages(useScene.getState().scene).find((p) => p.id === id);
    if (created) beginRename(id, created.name);
  };

  const doDelete = (pageId: string) => {
    setClosing(pageId);
    window.setTimeout(() => { setClosing(null); removePage(pageId); }, 150);
  };

  const deletePage = async (pageId: string) => {
    if (!canDelete) return;
    const target = pages.find((p) => p.id === pageId);
    if (!target) return;
    const hasContent = Array.isArray(target.root?.children) && target.root.children.length > 0;
    if (hasContent) {
      const ok = await appConfirm({
        title: '删除页面',
        body: `「${target.name}」里还有 ${target.root.children.length} 个元素，删掉这一页会一起删掉。\n\n` +
          '（删完可以直接按 Ctrl + Z 撤回）',
        okText: '删除',
        cancelText: '先留着',
        danger: true
      });
      if (!ok) return;
    }
    doDelete(pageId);
  };

  /**
   * 档位 → CSS 类名（CSS 用的是进行时态 is-bursting / is-fading，别写错）。
   *
   * v0.4.7 第 14 批：ready 档**保留 is-bursting**。
   * 以前 340ms 时把 is-bursting 换成 is-ready，而页面卡片的进场动画（240ms + 每张 40ms 延迟）
   * 还没播完 → 动画被撤掉，卡片从半途啪地跳到终点；随后 `.tab-item` 的基础进场动画又接上，
   * 整条卡片栏再淡入一次。用户看到的就是「进入后标签页闪烁很多下，像刷新」。
   */
  const phaseClass = phase === 'burst' ? ' is-bursting'
    : phase === 'ready' ? ' is-bursting is-ready'
      : phase === 'fade' ? ' is-fading'
        : phase === 'merge' ? ' is-merging' : '';

  return (
    <div
      className={'page-cards' + phaseClass + (drag ? ' is-dragging-any' : '')}
      style={{ ['--agg-x']: aggX + 'px' } as React.CSSProperties}
      data-page-count={pages.length}
      data-cards-for={projectName}
      data-phase={phase ?? ''}
    >
      {/* 返回：回到项目标签条（已停留的页面不变）。它本身就是"当前项目"的代表，
          所以沿用 .tab-item.active 的视觉，并保留单/多页标识。 */}
      <div
        className="page-cards-back tab-item active"
        role="button"
        tabIndex={0}
        aria-label="返回项目标签页"
        title={`返回项目标签页（当前项目：${projectName}）`}
        onClick={onBack}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onBack(); }
        }}
      >
        <Icon name="chevronLeft" size={13} />
        <span className="page-cards-back-text">返回</span>
      </div>

      {/* v0.4.7 第 14 批（用户：「进入了子标签栏，根本不知道保存状态，Ctrl+S 按了不知道有没有效果」）：
          返回按钮旁常驻项目保存状态 —— 多页工程一次 Ctrl+S 保存的是**全部页面**（整个项目）。 */}
      <div
        className="page-cards-status"
        data-dirty={dirty ? '1' : '0'}
        title={dirty
          ? `有未保存的修改：Ctrl+S 一次性保存整个项目的全部 ${pages.length} 页`
          : `已保存到工程文件（Ctrl+S 会保存全部 ${pages.length} 页）`}
        role="status"
        aria-live="polite"
      >
        <span className="page-cards-status-dot" aria-hidden="true" />
        <span className="page-cards-status-text">{dirty ? '未保存' : '已保存'}</span>
      </div>

      {/* v0.4.7 第 18 批（用户：「在多页面项目的标签页的未保存那个显示状态的地方新增一个按钮，
          网站结构」）：紧挨保存状态放一颗入口，打开统一的"网站结构"面板。
          只有多页项目才有这条卡片栏，所以不需要额外判断。 */}
      <button
        className="page-cards-site"
        type="button"
        title="网站结构：每个页面导出成哪个文件夹、素材放在哪个目录"
        aria-label="网站结构"
        onClick={() => window.dispatchEvent(new CustomEvent('bc:open-sitemap'))}
      >
        <Icon name="folderTree" size={13} />
        <span>网站结构</span>
      </button>

      <div className="page-cards-strip bc-hscroll" role="tablist" aria-label="页面" ref={listRef}>
        {pages.map((p, idx) => {
          const isActive = p.id === activeId;
          const isEditing = editing === p.id;
          return (
            <div
              key={p.id}
              role="tab"
              tabIndex={0}
              aria-selected={isActive}
              data-page-id={p.id}
              data-active={isActive ? '1' : undefined}
              style={{
                ['--i']: String(idx),
                ...(offsetOf(idx, p.id) ? { transform: offsetOf(idx, p.id) } : {})
              } as React.CSSProperties}
              className={
                'page-card tab-item'
                + (isActive ? ' is-active active' : '')
                + (isEditing ? ' is-editing' : '')
                + (closing === p.id ? ' is-closing' : '')
                + (drag?.id === p.id && drag.armed ? ' is-dragging' : '')
                + (drag?.settling && drag.id === p.id ? ' is-settling' : '')
                + (drag && drag.armed && drag.id !== p.id ? ' is-shifting' : '')
              }
              title={`${p.name || DEFAULT_PAGE_NAME} → 导出为 ${p.path}（双击改名，长按可拖动排序）`}
              onClick={() => { if (!isEditing) switchTo(p.id); }}
              onPointerDown={(e) => beginPress(e, p.id)}
              onPointerUp={endPress}
              onPointerLeave={endPress}
              onDoubleClick={() => beginRename(p.id, p.name)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isEditing) { e.preventDefault(); beginRename(p.id, p.name); }
              }}
            >
              {/* 和项目标签一模一样：左侧铅笔（就地改名） */}
              <button
                className="tab-rename-btn-front"
                onClick={(e) => { e.stopPropagation(); beginRename(p.id, p.name); }}
                title="重命名此页面"
              >
                <Icon name="pencil" size={12} />
              </button>

              {isEditing ? (
                <input
                  ref={inputRef}
                  className="tab-rename-input page-card-input"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={commitRename}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); commitRename(); }
                    if (e.key === 'Escape') { e.preventDefault(); setEditing(null); }
                    e.stopPropagation();
                  }}
                />
              ) : (
                <span className="tab-title page-card-name">{p.name || DEFAULT_PAGE_NAME}</span>
              )}
              {/* 导出文件名只在 tooltip 里看得到（用户要求"和项目标签一模一样"，所以不再单占一行），
                  但保留这个节点给探针与无障碍读屏用 */}
              <span className="page-card-path" aria-hidden="true" hidden>{p.path}</span>

              {/* 右侧指示槽：未激活时 hover 才出现 ×（与项目标签同一套交互） */}
              {canDelete && !isEditing && (
                <div className="tab-indicator-slot">
                  <button
                    type="button"
                    className="tab-close-btn"
                    title={`删除页面「${p.name}」`}
                    aria-label={`删除页面 ${p.name}`}
                    onClick={(e) => { e.stopPropagation(); void deletePage(p.id); }}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              )}
            </div>
          );
        })}

        {/* 新建页：视觉与标签条里的「新建项目」那一颗完全一致 */}
        <button type="button" className="tab-add-inline page-card-add" title="新建页面" onClick={addNewPage}>
          <Icon name="plus" size={15} />
        </button>
      </div>

      {/* 多页说明入口（从返回按钮上挪出来，避免"想点返回却点到它"）。
          页数已经在标识里了，这里不再重复写「N 页」。 */}
      <div className="page-cards-info">
        <TabPagesBadge pages={pages.length} onClick={onOpenInfo} />
      </div>
    </div>
  );
}

export default PageCardsStrip;
