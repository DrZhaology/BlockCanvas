// ============================================================================
// BlockCanvas · 页面栏（v0.4.7 第 4 批：多页工程）
// ----------------------------------------------------------------------------
// 位置：顶部工具栏下方、画布上方的一条细栏 —— `首页 | 关于 | ＋`。
// 作用：一个工程里放多页（= 一个小网站），可切换 / 改名 / 增删。
//
// 设计约束（为什么这么写）：
//   1. **切页不清脏点、也不算修改**：走 `tabStore.loadSceneSilently()`，
//      和切标签页同一套机制（它内部 `setScene` 会清撤销栈 —— 撤销不跨页，符合预期）。
//   2. **改名 / 加页 / 删页都入撤销栈**：这三件事改的是页表，Ctrl+Z 应该能撤回。
//   3. **单页工程不写 pages 字段**：页表的落盘规则全在 `src/shared/scenePages.ts`，
//      这里只调 store，不碰文件格式。
//   4. **只读快照 / 单标签**：快照是只读的，页栏在只读模式下不渲染（见 App.tsx）。
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import { useScene } from '@store/sceneStore';
import { useTabStore } from '@store/tabStore';
import { collectPages, activePageIdOf, DEFAULT_PAGE_NAME } from '@shared/scenePages';
import { appConfirm } from '@lib/appConfirm';
import { useShellLayout } from '@lib/shellMode';
import type { SceneGraph } from '@lib/types';

export function PageBar() {
  const scene = useScene((s) => s.scene);
  const addPage = useScene((s) => s.addPage);
  const removePage = useScene((s) => s.removePage);
  const renamePage = useScene((s) => s.renamePage);
  const sceneAtPage = useScene((s) => s.sceneAtPage);
  const shell = useShellLayout();

  /** 正在就地改名的页 id（null = 没人改名） */
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  /**
   * 刚新建出来的那一页（v0.4.7 第 17 批）。
   *
   * 用户：「多页面项目新增页面也要有新增项目那个一样的动画，不然交互不明显」。
   * 会话页新建项目是"卡片先弹出来再放大进入"，这里给新页签补一段同款的"弹出"，
   * 播完就摘标记（300ms 后清），免得以后改名/切页时又重播一次。
   */
  const [arrived, setArrived] = useState<string | null>(null);

  // 页表：单页工程也返回一页（默认「首页」），所以这里不用区分老文件
  const pages = collectPages(scene);
  const activeId = activePageIdOf(scene);
  const canDelete = pages.length > 1;
  /**
   * v0.4.7 第 9 批：**多页工程在宽屏下把这条细页栏收起来**。
   *
   * 用户原话：「多页时收起画布上方的 PageBar（两处都在列页会重复）」——
   * 宽屏（split）里页的切换/改名/增删已经由顶部的页面卡片栏接管，两条都在列同一份页表
   * 就是重复。竖屏（stack）**不能收**：那里没有项目标签条、也就没有卡片栏，
   * 这条 26px 的细栏是多页工程唯一的切页入口。
   *
   * 注意是"收起"（display:none）而不是不渲染：DOM 里仍保留真实的页表节点，
   * 无脚本的读屏/探针仍能读到"这个工程有几页"，切回单页工程时也不会重建闪烁。
   */
  const collapsed = pages.length > 1 && shell.layout === 'split';

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  /** 切页：算好新场景 → 静默载入（不算修改、清撤销栈） */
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
    // 新建后直接进入改名态：用户几乎一定要给它起名字（和"新建文件"的体验一致）
    const created = collectPages(useScene.getState().scene).find((p) => p.id === id);
    if (created) beginRename(id, created.name);
    // 新页签先弹出来（同"新建项目"那一段），再进入改名
    setArrived(id);
    window.setTimeout(() => setArrived((cur) => (cur === id ? null : cur)), 360);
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
    <div
      className={'page-bar' + (collapsed ? ' is-collapsed' : '')}
      role="tablist"
      aria-label="页面"
      aria-hidden={collapsed ? true : undefined}
      data-page-count={pages.length}
    >
      <span className="page-bar-label" title="一个工程里可以有多个页面，导出时每页各生成一个 HTML">
        页面
      </span>
      <div className="page-bar-list">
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
              className={'page-chip' + (isActive ? ' is-active' : '') + (isEditing ? ' is-editing' : '') + (arrived === p.id ? ' is-arrived' : '')}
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
                  className="page-chip-input"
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
                <span className="page-chip-name">{p.name || DEFAULT_PAGE_NAME}</span>
              )}
              {canDelete && !isEditing && (
                <button
                  type="button"
                  className="page-chip-x"
                  title={`删除页面「${p.name}」`}
                  aria-label={`删除页面 ${p.name}`}
                  onClick={(e) => { e.stopPropagation(); void deletePage(p.id); }}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
        <button type="button" className="page-add" title="新建页面" onClick={addNewPage}>
          ＋
        </button>
      </div>
    </div>
  );
}
