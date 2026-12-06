// ============================================================================
// BlockCanvas · 页面卡片栏（v0.4.7 第 9 批）
// ----------------------------------------------------------------------------
// 用户原话：「进入多页面的标签的时候，整个上方的标签栏瞬间变化，变成这个多页面项目的
//   各个页面。各个页面的卡片样式和各个项目的标签页样式差不多。最左侧放一个返回按钮，
//   返回多标签页。但是返回后还要保持返回前的多页面项目的这个页面，然后用户可以选择去
//   别的会话；再次点击这个多项目标签页的标签页就再次进入。」
//
// 所以这一条**顶替**了项目标签条的位置（同一个 38px 行，不新增高度）：
//     ‹ 返回 [多页 2]   [ 首页 / index.html ] [ 关于 / about.html ] [ ＋ 新页 ]
//
// 几处刻意的取舍：
//   1. **卡片和项目标签长得像**（圆角、白底、激活态强调色、hover 抬色），
//      因为用户的语义就是"页 = 这个站的一个标签页"。
//   2. **切页/改名/删页全部复用 store**（setScene 静默载入 + 页表操作入撤销栈），
//      一处页表语义，两种呈现（这条卡片栏 / 画布上方的细页栏），不复制处理逻辑。
//   3. 返回按钮还兼着**当前项目标签**的角色：卡片模式下别的项目标签不显示
//      （用户明确要求"切换项目必须先返回"），所以「当前项目是谁」只剩下它 ——
//      因此它保留 `tab-item active` 这两个类，标签上的「单/多页标识」继续挂在里面。
//   4. 删页的确认框仍然走 `appConfirm`（和细页栏完全一样的话术与撤销承诺）。
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import { useScene } from '@store/sceneStore';
import { useTabStore } from '@store/tabStore';
import { collectPages, activePageIdOf, DEFAULT_PAGE_NAME } from '@shared/scenePages';
import { appConfirm } from '@lib/appConfirm';
import { Icon } from './Icon';
import { TabPagesBadge } from './TabPagesBadge';
import type { SceneGraph } from '@lib/types';

export function PageCardsStrip(props: {
  /** 当前项目名（返回按钮旁边只放"返回"，名字进 tooltip，省宽度） */
  projectName: string;
  /** 返回项目标签条（已进入的页保持不变 —— 这里什么都不改，只是换显示） */
  onBack: () => void;
  /** 点「单/多页标识」→ 打开多页说明弹层（逻辑在 ProjectTabBar 里，一处状态） */
  onOpenInfo: () => void;
}) {
  const { projectName, onBack, onOpenInfo } = props;
  const scene = useScene((s) => s.scene);
  const addPage = useScene((s) => s.addPage);
  const removePage = useScene((s) => s.removePage);
  const renamePage = useScene((s) => s.renamePage);
  const sceneAtPage = useScene((s) => s.sceneAtPage);

  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const pages = collectPages(scene);
  const activeId = activePageIdOf(scene);
  const canDelete = pages.length > 1;

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  /**
   * 进来时把当前页的卡片滚进视野（页多的时候不至于"打开就是第一页"）。
   * 用 `inline: 'nearest'`：已经在视野里就一动不动，避免每次重渲染都抖一下。
   */
  useEffect(() => {
    const el = listRef.current?.querySelector('.page-card.is-active') as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);

  /** 切页：算好新场景 → 静默载入（不算修改、清撤销栈）—— 与细页栏同一套 */
  const switchTo = (pageId: string) => {
    if (pageId === activeId) return;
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
    removePage(pageId);
  };

  return (
    <div className="page-cards" data-page-count={pages.length} data-cards-for={projectName}>
      {/* 返回：回到项目标签条（已停留的页面不变） */}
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
        <TabPagesBadge pages={pages.length} onClick={onOpenInfo} />
      </div>

      {/* 类名与 55-v047-tabanim.css 的 `bcCardsExpand`（"卡片条展开"）对齐：
          那条规则写的是 .page-cards-strip，最早我这里叫 page-cards-list，
          结果展开动画从来没播过（选择器对不上），改回同一个名字。 */}
      <div className="page-cards-strip bc-hscroll" role="tablist" aria-label="页面" ref={listRef}>
        {pages.map((p) => {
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
              className={'page-card' + (isActive ? ' is-active' : '') + (isEditing ? ' is-editing' : '')}
              title={`${p.name} → 导出为 ${p.path}（双击改名）`}
              onClick={() => { if (!isEditing) switchTo(p.id); }}
              onDoubleClick={() => beginRename(p.id, p.name)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isEditing) { e.preventDefault(); beginRename(p.id, p.name); }
              }}
            >
              {isEditing ? (
                <input
                  ref={inputRef}
                  className="page-card-input"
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
                <>
                  <span className="page-card-name">{p.name || DEFAULT_PAGE_NAME}</span>
                  <span className="page-card-path">{p.path}</span>
                </>
              )}
              {canDelete && !isEditing && (
                <button
                  type="button"
                  className="page-card-x"
                  title={`删除页面「${p.name}」`}
                  aria-label={`删除页面 ${p.name}`}
                  onClick={(e) => { e.stopPropagation(); void deletePage(p.id); }}
                >
                  <Icon name="close" size={10} />
                </button>
              )}
            </div>
          );
        })}

        <button type="button" className="page-card-add" title="新建页面" onClick={addNewPage}>
          <Icon name="plus" size={12} />
          <span>新页</span>
        </button>
      </div>
    </div>
  );
}

export default PageCardsStrip;