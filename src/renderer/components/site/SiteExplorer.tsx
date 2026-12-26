// ============================================================================
// BlockCanvas · 全屏「网站结构」页（v0.4.7 第 20 批）
// ----------------------------------------------------------------------------
// 用户这一轮的原话（这就是本文件的规格书）：
//   「首先网站结构按钮进去后，我要求是一整个全屏的新页面，左侧是类似文件资源管理器的
//     网站结构编排部分，右侧能预览当前选中的页面，注意不提供编辑功能。（左右的宽度可以
//     中间滑动修改，要记录）」
//   「左侧的网站文件结构编辑器就是一个具备完整功能的编辑器」
//   「此页面的 Ctrl+C / V / X / Z / Y 与外面编辑器的不互通……编辑器里的粘贴可能是元素，
//     而这个文件资源管理器的可能就是一个文件，所以注意隔离。」
//   「上方左侧有 4 个按钮：返回上一级（不是 Alt+左箭头，是返回上一级文件夹）、刷新、
//     撤销（Ctrl+Z）、还原（Ctrl+Y）；空余的右侧是类似浏览器的地址栏，统一按"/"显示，
//     根目录用项目名称。」
//   「地址栏下方是类似 Windows 的操作栏：新建（二级菜单：HTML / CSS / JS / 文件夹）、
//     剪切、复制、粘贴、重命名（F2）、删除。」
//   「下方内容按 a-z 排列……每个文件按类似 Windows 的详细视图显示：文件名（带后缀）、
//     编辑器标签页显示的名称、修改日期、文件大小……表头可以拖动调整，所有目录共用这个宽度」
//   「双击文件名可以修改名称；单击选中；Ctrl 多选、Ctrl+A；双击从右侧预览打开」
//   → v0.4.7 打磨批（第 2 轮）用户改口：「说是双击预览，实则点一下预览，统一改成点一下预览」，
//     现在**单击页行即预览**（enter() 仍是双击进入文件夹 / 双击名字改名）。
//   「左侧内容的下方再做一个菜单（代办菜单），能上下调整高度、能完全折叠」
//
// 设计取舍（改之前先读）：
//   1. **路径真源不变**：HTML 页面 = `pages[].path`；css/js/空文件夹 = `site.files`。
//      本页只是给这两份数据画一个"文件管理器"的皮，绝不另存第三份。
//   2. **撤销只撤文件系统操作**（新建/删除/重命名/移动/粘贴）：整页快照
//      （pages 的元信息 + site.files，页面连 root 一起 JSON 克隆）压栈，
//      撤销 = 一次 `restorePages` 覆盖回去。这样"删了一个页面"也能真回来。
//   3. **键盘隔离**：本页在 window 的**捕获阶段**接管 Ctrl+C/X/V/Z/Y/A、Delete、F2、
//      Escape，并 `stopImmediatePropagation` —— 画布编辑器那套快捷键（bubble 阶段）
//      因此一个都收不到。剪贴板是**本页内部的**（不走系统剪贴板），所以"粘贴元素"
//      和"粘贴文件"永远串不了台。
//   4. 全屏 = 盖住顶部标签栏与左侧工具栏（用户选的方案），只留自己的返回按钮。
// ============================================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useScene } from '@store/sceneStore';
import { useTabStore } from '@store/tabStore';
import { usePresence } from '@lib/motion';
import { useActiveInput } from '@lib/inputMode';
import { collectPages, nextPageId, type ScenePage } from '@shared/scenePages';
import type { SceneElement } from '@lib/types';
import {
  siteOf, pageExportPath, siteRowsIn, parentOf, nameOf, joinFs, normalizeDirPath,
  normalizeRelPath, dedupeName, removeSitePath, moveSitePath, isUnder, fmtBytes,
  normalizeCols, type SiteFile, type SiteFileKind, type SiteDirRow, type SizeUnit
} from '@shared/siteMap';
import { bcImgRef } from '@lib/bcImgRef';
import { exportHTML } from '@lib/exporter';
import { exportSiteFolder, pickSiteFolder, exportHeadOfPage } from '@lib/siteExport';
import { showToast } from '@lib/toast';
import { SiteTodo } from './SiteTodo';

/** 一次文件系统操作之前 / 之后的整站快照（撤销栈的单元） */
interface FsSnapshot {
  pages: ScenePage<SceneElement>[];
  files: SiteFile[];
  activePageId: string;
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * 预览用注入样式（v0.4.7 打磨批）。
 * 用户：「右侧的预览下方会有横向滚动条，应该是页面自适应，不出现横向的。同时所有滚动条
 * 换成别的页面一样的，自己写的，不用自带的」。
 *   · iframe 里的滚动条是**另一个文档**的，编辑器那套全局隐藏 + 自绘层管不到它，
 *     所以在预览文档里自己写一套细滚动条（和设置页/属性面板的观感对齐）；
 *   · 横向：图片/视频/表格按容器宽度收，正文不再横向溢出（预览是只读的，
 *     宁可轻微缩放也不要拖一条横条）。
 */
const PREVIEW_FIT_CSS = [
  'html,body{max-width:100%;overflow-x:hidden;}',
  'body{min-width:0;}',
  'img,video,svg,canvas{max-width:100%;height:auto;}',
  'table{max-width:100%;}',
  'html{scrollbar-width:thin;scrollbar-color:rgba(120,128,140,.45) transparent;}',
  '::-webkit-scrollbar{width:8px;height:8px;}',
  '::-webkit-scrollbar-track{background:transparent;}',
  '::-webkit-scrollbar-thumb{background:rgba(120,128,140,.45);border-radius:999px;}',
  '::-webkit-scrollbar-thumb:hover{background:rgba(96,104,118,.66);}',
  '::-webkit-scrollbar-corner{background:transparent;}'
].join('');

function withPreviewFit(html: string): string {
  const tag = `<style id="bc-sitex-fit">${PREVIEW_FIT_CSS}</style>`;
  return html.includes('</head>') ? html.replace('</head>', `${tag}</head>`) : tag + html;
}

export function SiteExplorer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const scene = useScene((s) => s.scene);
  const renamePage = useScene((s) => s.renamePage);
  const addPage = useScene((s) => s.addPage);
  const removePage = useScene((s) => s.removePage);
  const setSite = useScene((s) => s.setSite);
  const restorePages = useScene((s) => s.restorePages);
  /**
   * ⚠ 所有 hook 必须在 `if (!mounted) return null` **之前**（第 18 批踩过 React #310，
   *    hook 数量一变整个 App 白屏）。
   */
  const tab = useTabStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  /** v0.4.8：进出场动画 —— 关闭后先播 200ms 退场，再由 usePresence 卸载 */
  const { mounted, state } = usePresence(open, 200);
  /**
   * v0.4.7 打磨批（第 2 轮）：分栏条 / 代办高度手柄要和主画布一样区分"手指还是鼠标"。
   * .sitex 是 portal 到 body 的，取不到 .app 上的 data-input-now，所以本页自己订阅一份。
   */
  const inputNow = useActiveInput();

  const site = useMemo(() => siteOf(scene), [scene]);
  const pages = useMemo(() => collectPages(scene), [scene]);

  /** 当前目录（相对导出根；空串 = 根） */
  const [dir, setDir] = useState('');
  /** 选中的行（按 path，大小写不敏感比较） */
  const [sel, setSel] = useState<string[]>([]);
  /** 正在重命名的那一行 */
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  /** 本页自己的剪贴板（**不走系统剪贴板** —— 用户要求两个编辑器完全隔离） */
  const [clip, setClip] = useState<{ mode: 'cut' | 'copy'; paths: string[] } | null>(null);
  const [newMenu, setNewMenu] = useState(false);
  const [undoStack, setUndoStack] = useState<FsSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<FsSnapshot[]>([]);
  const [busy, setBusy] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [refreshAt, setRefreshAt] = useState(0);
  const [todoOpen, setTodoOpen] = useState(true);
  const [todoH, setTodoH] = useState(236);
  /** 左右分栏比例（百分比，存进 site.splitPct，附在工程里跟着走） */
  const [splitPct, setSplitPct] = useState(site.splitPct);
  const [unitMenu, setUnitMenu] = useState(false);
  const listBodyRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  /** 拖动过程中最新的分栏比例（松手才落盘，见 dragSplit） */
  const splitRef = useRef(site.splitPct);

  /** 目录一变就清选中（资源管理器也是这样） */
  useEffect(() => { setSel([]); setRenaming(null); }, [dir]);
  useEffect(() => { if (open) setSplitPct(site.splitPct); }, [open, site.splitPct]);

  /** 页面的"文件大小"估算：导出后的 HTML 体量 ≈ 元素树的 JSON 体积，够用作参考 */
  const pageBytes = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of pages) {
      try { map.set(p.id, JSON.stringify(p.root).length); } catch { map.set(p.id, 0); }
    }
    return map;
  }, [pages]);

  /** 哪两个页面导出到同一个路径（导出时主进程会静默改成 xxx-2.html，必须当场提示） */
  const dupPaths = useMemo(() => {
    const seen = new Set<string>();
    const dups = new Set<string>();
    for (const p of pages) {
      const key = pageExportPath(p).toLowerCase();
      if (seen.has(key)) dups.add(key);
      else seen.add(key);
    }
    return [...dups];
  }, [pages]);

  const rows: SiteDirRow[] = useMemo(() => {
    void refreshAt;
    return siteRowsIn(
      pages.map((p) => ({
        id: p.id,
        name: p.name,
        path: p.path,
        // 这一列是「编辑器里那颗标签叫什么」→ 用页名；<title> 是给浏览器标签页 / 搜索引擎的，另有一列
        label: p.name,
        bytes: pageBytes.get(p.id) ?? 0
      })),
      site.files,
      dir
    );
  }, [pages, site.files, dir, pageBytes, refreshAt]);

  const snap = useCallback((): FsSnapshot => ({
    pages: clone(pages),
    files: clone(site.files),
    activePageId: String(scene.activePageId ?? '')
  }), [pages, site.files, scene.activePageId]);

  /** 每次改动前压一次快照（撤销栈只认文件系统操作，见头部取舍 2） */
  const pushBefore = useCallback(() => {
    setUndoStack((h) => [...h.slice(-49), snap()]);
    setRedoStack([]);
  }, [snap]);

  const applySnapshot = useCallback((s: FsSnapshot) => {
    restorePages(clone(s.pages), s.activePageId);
    setSite({ files: clone(s.files) });
  }, [restorePages, setSite]);

  const doUndo = useCallback(() => {
    if (!undoStack.length) { showToast('没有可撤销的文件操作'); return; }
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r.slice(-49), snap()]);
    setUndoStack((h) => h.slice(0, -1));
    applySnapshot(prev);
  }, [undoStack, snap, applySnapshot]);

  const doRedo = useCallback(() => {
    if (!redoStack.length) { showToast('没有可还原的文件操作'); return; }
    const next = redoStack[redoStack.length - 1];
    setUndoStack((h) => [...h.slice(-49), snap()]);
    setRedoStack((r) => r.slice(0, -1));
    applySnapshot(next);
  }, [redoStack, snap, applySnapshot]);

  // ── 工具函数 ─────────────────────────────────────────────────────────────
  const findPage = (path: string) => pages.find((p) => pageExportPath(p).toLowerCase() === path.toLowerCase());
  const findFile = (path: string) => site.files.find((f) => f.path.toLowerCase() === path.toLowerCase());
  const siblingNames = useCallback((target: string) => {
    const p = parentOf(target);
    return [
      ...pages.map((pg) => pageExportPath(pg)).filter((x) => parentOf(x) === p).map(nameOf),
      ...site.files.map((f) => f.path).filter((x) => parentOf(x) === p).map(nameOf)
    ];
  }, [pages, site.files]);

  const setFiles = (next: SiteFile[], undoFirst = true) => {
    if (undoFirst) pushBefore();
    setSite({ files: next });
  };

  // ── 操作：新建 ───────────────────────────────────────────────────────────
  const createHtml = (name: string) => {
    pushBefore();
    const id = addPage(undefined);
    const want = joinFs(dir, name.endsWith('.html') ? name : `${name}.html`);
    const final = normalizeRelPath(want, { ensureHtml: true, fallback: 'index.html' });
    const taken = pages.map((p) => pageExportPath(p).toLowerCase());
    const path = taken.includes(final.toLowerCase()) ? dedupeName(final, 'js' as SiteFileKind, taken) : final;
    renamePage(id, { name: name.replace(/\.html?$/i, ''), path });
    setPreviewId(id);
    showToast(`已新建页面 ${path}`);
  };

  const createFile = (kind: SiteFileKind) => {
    const base = kind === 'folder' ? '新建文件夹' : kind === 'css' ? 'style.css' : 'script.js';
    const taken = siblingNames(joinFs(dir, base));
    const name = dedupeName(base, kind, taken);
    const file: SiteFile = {
      path: kind === 'folder' ? joinFs(dir, name) : joinFs(dir, name),
      kind: kind === 'folder' ? 'folder' : kind,
      content: '',
      mtime: Date.now()
    };
    setFiles([...site.files, file]);
    showToast(`已新建 ${file.path}`);
  };

  // ── 操作：重命名 ─────────────────────────────────────────────────────────
  const commitRename = (row: SiteDirRow) => {
    const nextName = draft.trim();
    setRenaming(null);
    if (!nextName || nextName === robotName(row)) return;
    const page = row.kind === 'page' ? findPage(row.path) : null;
    if (page) {
      const want = joinFs(parentOf(row.path), nextName);
      const next = normalizeRelPath(want, { ensureHtml: true, fallback: pageExportPath(page) });
      if (next === pageExportPath(page)) return;
      pushBefore();
      renamePage(page.id, { path: next });
      return;
    }
    const file = findFile(row.path);
    if (!file) return;
    pushBefore();
    const want = joinFs(parentOf(row.path), nextName);
    if (file.kind === 'folder') {
      const next = normalizeDirPath(want, '');
      // 整棵子树跟着改名
      const to = joinFs(parentOf(next), nameOf(next));
      setFiles(site.files.map((f) => (isUnder(f.path, file.path)
        ? { ...f, path: to + f.path.slice(file.path.length), mtime: Date.now() }
        : f)), false);
    } else {
      const next = normalizeRelPath(want, { fallback: file.path });
      setFiles(site.files.map((f) => (f.path === file.path ? { ...f, path: next, mtime: Date.now() } : f)), false);
    }
  };

  /** 这一行前面的小图：单页 favicon 优先，没设就用全局 favicon（用户明确要求两处都要跟） */
  function rowIconOf(row: SiteDirRow): string {
    if (row.kind !== 'page' || !row.pageId) return '';
    const page = pages.find((x) => x.id === row.pageId);
    return String((page as { icon?: string } | undefined)?.icon || site.globalIcon || '');
  }

  /** 重命名输入框的初值（文件名，不带目录） */
  function robotName(row: SiteDirRow): string {
    return nameOf(row.path);
  }

  // ── 操作：删除 ───────────────────────────────────────────────────────────
  const removeRows = (paths: string[]) => {
    if (!paths.length) return;
    pushBefore();
    let files = site.files;
    let removedPages = 0;
    // 选中的如果是文件夹，先把它下面的页面一起收进来 —— 只删 site.files 的话，
    // 页面还占着那条路径，目录会在列表里"删了又出现"（用户会以为删除没生效）。
    const targets = new Set<string>(paths.map((x) => x.toLowerCase()));
    for (const p of paths) {
      for (const pg of pages) {
        const rel = pageExportPath(pg);
        if (isUnder(rel, p) && rel.toLowerCase() !== p.toLowerCase()) targets.add(rel.toLowerCase());
      }
    }
    for (const target of targets) {
      const page = findPage(target);
      if (page) {
        if (pages.length - removedPages <= 1) { showToast('至少要留一页，最后一页不能删'); continue; }
        const ok = removePage(page.id);
        if (ok) removedPages += 1;
        if (previewId === page.id) setPreviewId(null);
        continue;
      }
      // 目录本身（或被删目录剩下的 css/js 条目）：整棵子树一起清掉
      files = removeSitePath(files, target);
    }
    if (removedPages === 0 || files !== site.files) setSite({ files });
    setSel([]);
  };

  // ── 操作：剪切 / 复制 / 粘贴 ─────────────────────────────────────────────
  const copyRows = (mode: 'cut' | 'copy') => {
    if (!sel.length) return;
    setClip({ mode, paths: sel.slice() });
    showToast(mode === 'cut' ? `已剪切 ${sel.length} 项` : `已复制 ${sel.length} 项`);
  };

  const paste = () => {
    if (!clip?.paths.length) return;
    pushBefore();
    let files = site.files;
    // 页面单独处理（复制页面 = 克隆元素树 + 新建一页；剪切页面 = 改 path）
    for (const src of clip.paths) {
      const page = findPage(src);
      if (page) {
        if (clip.mode === 'cut') {
          const to = joinFs(dir, nameOf(src));
          if (to !== src) renamePage(page.id, { path: to });
        } else {
          /**
           * 复制页面 = **连元素树一起克隆**（只建一个空页会让用户以为"复制丢内容了"）。
           * 用一次 restorePages 整表覆盖而不是 addPage：addPage 会切到新页，
           * 把底下编辑器的当前页也换掉 —— 用户在文件管理器里复制一下，不该被强行切页。
           */
          const list = pages.slice();
          const at = list.findIndex((x) => x.id === page.id);
          const wantName = nameOf(src);
          const to = joinFs(dir, dedupeName(wantName, 'css', siblingNames(joinFs(dir, wantName))));
          const dup = {
            ...clone(page),
            id: nextPageId(list),
            path: normalizeRelPath(to, { ensureHtml: true, fallback: 'index.html' })
          };
          list.splice(at + 1, 0, dup);
          restorePages(list, String(scene.activePageId ?? list[0].id));
        }
        continue;
      }
      const file = files.find((f) => f.path.toLowerCase() === src.toLowerCase());
      if (!file) continue;
      if (clip.mode === 'cut') {
        /**
         * 同目录里「剪切 → 粘贴」什么都不做（Windows 资源管理器就是这样）。
         * 不能直接调 moveSitePath：它按"目标目录同名要避让"的规则走 dedupeName，
         * 同一个文件会被当成撞名，改名成「xxx - 副本.css」—— 用户看到的是
         * "我没搬它，它怎么多了个副本"，而且原文件其实已经不在了（名字被改写）。
         */
        if (parentOf(file.path).toLowerCase() === dir.toLowerCase()) continue;
        const r = moveSitePath(files, file.path, dir);
        files = r.files;
        continue;
      }
      // 复制：连同子树一起复制到目标目录，重名自动加「 - 副本」
      const base = nameOf(file.path);
      const taken = siblingNames(joinFs(dir, base));
      const name = dedupeName(base, file.kind, taken);
      const root = joinFs(dir, name);
      const moved = files.filter((f) => isUnder(f.path, file.path));
      const extra = moved.map((f) => ({ ...f, path: root + f.path.slice(file.path.length), mtime: Date.now() }));
      files = [...files, ...extra];
    }
    setSite({ files });
    if (clip.mode === 'cut') setClip(null);
    setSel([]);
  };

  // ── 操作：进入 / 返回 ────────────────────────────────────────────────────
  const enter = (row: SiteDirRow) => {
    if (row.kind === 'dir') { setDir(row.path); return; }
    if (row.kind === 'page' && row.pageId) setPreviewId(row.pageId);
  };

  /** 返回上一级（不是"上一个浏览位置"，是**上级文件夹** —— 用户特意强调过） */
  const goUp = () => setDir(parentOf(dir));

  // ── 键盘：捕获阶段接管，和外面的编辑器彻底隔离 ───────────────────────────
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable));
      if (e.key === 'Escape') {
        if (renaming) { setRenaming(null); e.stopImmediatePropagation(); e.preventDefault(); return; }
        if (newMenu || unitMenu) { setNewMenu(false); setUnitMenu(false); e.stopImmediatePropagation(); e.preventDefault(); return; }
        e.stopImmediatePropagation();
        e.preventDefault();
        onClose();
        return;
      }
      if (typing) return; // 输入框里打字就交给输入框
      const mod = e.ctrlKey || e.metaKey;
      const map: Record<string, () => void> = {
        Delete: () => removeRows(sel),
        F2: () => { if (sel.length === 1) { setRenaming(sel[0]); setDraft(nameOf(sel[0])); } },
        'ctrl+a': () => setSel(rows.map((r) => r.path)),
        'ctrl+c': () => copyRows('copy'),
        'ctrl+x': () => copyRows('cut'),
        'ctrl+v': () => paste(),
        'ctrl+z': () => doUndo(),
        'ctrl+y': () => doRedo(),
        'ctrl+shift+z': () => doRedo()
      };
      const key = mod ? `ctrl+${e.key.toLowerCase()}` : e.key;
      const fn = map[key];
      if (!fn) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      fn();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, sel, rows, renaming, newMenu, unitMenu, undoStack, redoStack, site.files, pages, dir, clip]);

  // ── 列宽拖动（Windows 的详细视图表头，所有目录共用一份宽度） ───────────────
  const dragCol = (idx: number) => (e: React.PointerEvent<HTMLSpanElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = site.cols.slice();
    const move = (ev: PointerEvent) => {
      const next = normalizeCols(start.map((w, i) => (i === idx ? w + (ev.clientX - startX) : w)));
      if (next[idx] !== site.cols[idx]) setSite({ cols: next });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ── 左右分栏拖动 ─────────────────────────────────────────────────────────
  const dragSplit = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const box = shellRef.current?.getBoundingClientRect();
    if (!box) return;
    const move = (ev: PointerEvent) => {
      const pct = Math.max(28, Math.min(78, ((ev.clientX - box.left) / box.width) * 100));
      splitRef.current = Math.round(pct);
      setSplitPct(splitRef.current);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      // 松手才写回工程（拖动过程每帧 setSite 会把撤销栈刷爆）
      setSite({ splitPct: splitRef.current });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ── 代办菜单高度拖动 ─────────────────────────────────────────────────────
  const dragTodo = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = todoH;
    const move = (ev: PointerEvent) => setTodoH(Math.max(96, Math.min(520, h0 + (y0 - ev.clientY))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /* 预览 HTML 也算在 hook 里 —— 必须在 early return 之前（hook 数量不能随挂载变化） */
  const previewHtml = useMemo(() => {
    if (!previewId) return '';
    /**
     * ⚠ v0.4.8 修：不能用 `sceneAtPage(previewId)` —— 那套 API 是给"切页"用的，
     * 目标正好是**当前活动页**时 `changed=false` 会返回 null，于是活动页永远预览不了
     * （用户看到的现象："好像只能预览第一个页面，别的页面无法预览"）。
     * 预览只需要拿那一页的 root，和"切不切页"无关，直接按页表取。
     */
    const target = pages.find((p) => p.id === previewId);
    if (!target) return '';
    try {
      return withPreviewFit(
        exportHTML({ ...scene, root: target.root, selectedId: null, selectedIds: [] } as never,
          exportHeadOfPage(scene, previewId)).html
      );
    } catch { return ''; }
  }, [previewId, scene, pages, refreshAt]);
  if (!mounted) return null;

  const projectName = tab?.name || '我的网页';
  const crumb = dir ? `${projectName}/${dir}` : projectName;
  const cols = site.cols;



  return createPortal(
    <div className="sitex" ref={shellRef} data-renaming={renaming ? '1' : ''} data-state={state} data-input={inputNow}>
      {/* ── 顶栏：返回上级 / 刷新 / 撤销 / 还原 + 地址栏 ── */}
      <div className="sitex-top">
        <button className="sitex-back" onClick={onClose} title="返回编辑器">← 返回</button>
        <span className="sitex-top-sep" />
        <button className="sitex-tb" onClick={goUp} disabled={!dir} title="返回上一级文件夹">返回上级</button>
        <button className="sitex-tb" onClick={() => { setRefreshAt((v) => v + 1); setPreviewId((v) => v); }} title="刷新">刷新</button>
        <button className="sitex-tb" onClick={doUndo} disabled={!undoStack.length} title="撤销（Ctrl+Z）">撤销</button>
        <button className="sitex-tb" onClick={doRedo} disabled={!redoStack.length} title="还原（Ctrl+Y）">还原</button>
        <div className="sitex-addr" title={crumb}>
          <span className="sitex-addr-root">{projectName}</span>
          {dir.split('/').filter(Boolean).map((seg, i, arr) => (
            <span className="sitex-addr-seg" key={seg + i}>
              <span className="sitex-addr-slash">/</span>
              <button
                className="sitex-addr-part"
                onClick={() => setDir(arr.slice(0, i + 1).join('/'))}
                title={`进入 ${arr.slice(0, i + 1).join('/')}`}
              >{seg}</button>
            </span>
          ))}
        </div>
        <button className={`sitex-tb sitex-export${busy ? ' is-busy' : ''}`} disabled={busy} onClick={async () => {
          if (busy) return;
          setBusy(true);
          try {
            const r = await exportSiteFolder();
            if (r.ok) showToast('已导出到 ' + (r.outDir ?? ''));
          } finally { setBusy(false); }
        }}>导出网站…</button>
        <button className="sitex-bind" onClick={async () => {
          const d = await pickSiteFolder(site.exportDir || undefined);
          if (d) { setSite({ exportDir: d }); showToast('已绑定导出文件夹'); }
        }} title={site.exportDir || '还没绑定导出文件夹'}>
          {site.exportDir ? '已绑定文件夹' : '绑定文件夹'}
        </button>
      </div>

      <div className="sitex-main">
        {/* ── 左：文件管理器 ── */}
        <div className="sitex-left" style={{ ['--split' as string]: `${splitPct}%` } as React.CSSProperties}>
          {/* 操作栏（Windows 资源管理器那一排） */}
          <div className="sitex-ops">
            <div className="sitex-new">
              <button className="sitex-op" onClick={() => setNewMenu((v) => !v)}>新建 ▾</button>
              {newMenu && (
                <div className="sitex-menu">
                  <button onClick={() => { setNewMenu(false); createHtml('新建页面'); }}>新建 HTML</button>
                  <button onClick={() => { setNewMenu(false); createFile('css'); }}>新建 CSS</button>
                  <button onClick={() => { setNewMenu(false); createFile('js'); }}>新建 JS</button>
                  <button onClick={() => { setNewMenu(false); createFile('folder'); }}>新建文件夹</button>
                </div>
              )}
            </div>
            <button className="sitex-op" disabled={!sel.length} onClick={() => copyRows('cut')}>剪切</button>
            <button className="sitex-op" disabled={!sel.length} onClick={() => copyRows('copy')}>复制</button>
            <button className="sitex-op" disabled={!clip?.paths.length} onClick={paste}>粘贴</button>
            <button className="sitex-op" disabled={sel.length !== 1} onClick={() => { setRenaming(sel[0]); setDraft(nameOf(sel[0])); }} title="重命名（F2）">重命名</button>
            <button className="sitex-op is-danger" disabled={!sel.length} onClick={() => removeRows(sel)} title="删除（Delete）">删除</button>
            <span className="sitex-op-fill" />
            <div className="sitex-unit">
              <button className="sitex-op" onClick={() => setUnitMenu((v) => !v)} title="文件大小显示单位">
                {site.sizeUnit === 'bin' ? 'KiB/MiB/GiB' : 'KB/MB/GB'} ▾
              </button>
              {unitMenu && (
                <div className="sitex-menu is-right">
                  <button onClick={() => { setUnitMenu(false); setSite({ sizeUnit: 'bin' }); }}>KiB / MiB / GiB（Windows 口径）</button>
                  <button onClick={() => { setUnitMenu(false); setSite({ sizeUnit: 'dec' }); }}>KB / MB / GB</button>
                </div>
              )}
            </div>
          </div>

          {/* 路径撞名提示（有才显示） */}
          {dupPaths.length > 0 && (
            <div className="sitex-warn">
              ⚠ 有 {dupPaths.length} 个导出路径撞名：<b>{dupPaths.join("、")}</b>
              —— 导出时第二个会被改成 xxx-2.html，点这两行改一下文件名。
            </div>
          )}

          {/* 详细视图表头 */}
          <div className="sitex-head" style={{ gridTemplateColumns: `${cols.join('px ')}px` }}>
            {['名称', '标签页名', '修改日期', '大小'].map((t, i) => (
              <span className="sitex-th" key={t}>
                {t}
                {i < 3 && <span className="sitex-th-grip" onPointerDown={dragCol(i)} title="拖动调整列宽（所有目录共用）" />}
              </span>
            ))}
          </div>

          {/* 列表 */}
          <div className="sitex-list bc-hscroll" ref={listBodyRef}>
            {dir && (
              <div className="sitex-row is-up" style={{ gridTemplateColumns: `${cols.join('px ')}px` }} onDoubleClick={goUp}>
                <span className="sitex-name">..</span><span /><span /><span />
              </div>
            )}
            {rows.length === 0 && (
              <div className="sitex-empty">这个文件夹是空的。用上面的「新建」放点东西进来。</div>
            )}
            {rows.map((row) => {
              const selected = sel.some((p) => p.toLowerCase() === row.path.toLowerCase());
              return (
                <div
                  key={row.kind + ':' + row.path}
                  className={`sitex-row is-${row.kind}${selected ? ' is-sel' : ''}${previewId && row.pageId === previewId ? ' is-previewing' : ''}`}
                  style={{ gridTemplateColumns: `${cols.join('px ')}px` }}
                  onClick={(e) => {
                    if (e.ctrlKey || e.metaKey) {
                      setSel((s) => (selected ? s.filter((x) => x.toLowerCase() !== row.path.toLowerCase()) : [...s, row.path]));
                    } else {
                      setSel([row.path]);
                      // 点选即预览这一页（"右侧能预览当前选中的页面"）；不必只能双击行空白处
                      if (row.kind === 'page' && row.pageId) setPreviewId(row.pageId);
                    }
                  }}
                  onDoubleClick={() => enter(row)}
                >
                  <span className="sitex-name">
                    {row.kind === 'page' && rowIconOf(row) ? (
                      <img className="sitex-favi" src={bcImgRef(rowIconOf(row))} alt="" />
                    ) : (
                      <span className={`sitex-ico is-${row.kind === 'page' ? 'html' : row.fileKind ?? 'dir'}`}>
                        {row.kind === 'dir' ? '📁' : row.kind === 'page' ? '🌐' : (row.fileKind === 'css' ? '#' : 'JS')}
                      </span>
                    )}
                    {renaming === row.path ? (
                      <input
                        className="sitex-rename"
                        autoFocus
                        spellCheck={false}
                        autoComplete="off"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onFocus={(e) => {
                          // 和 Windows 资源管理器一样：进入改名就选中"主文件名"（不含 .html），
                          // 直接打字就是替换，不用先删一遍。
                          const dot = e.currentTarget.value.lastIndexOf('.');
                          if (dot > 0) e.currentTarget.setSelectionRange(0, dot);
                          else e.currentTarget.select();
                        }}
                        onBlur={() => commitRename(row)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') { e.preventDefault(); commitRename(row); }
                          if (e.key === 'Escape') { e.preventDefault(); setRenaming(null); }
                          e.stopPropagation();
                        }}
                      />
                    ) : (
                      <span className="sitex-fname" onDoubleClick={(e) => {
                        e.stopPropagation();
                        /**
                         * 文件夹双击名字 = **进入文件夹**（用户口述的"双击文件夹进入"）。
                         * 只有文件才走"双击名字 = 改名"那条（用户口述"双击文件名可以修改名称"）。
                         * 文件夹改名仍然可达：F2 / 工具栏「重命名」（和 Windows 一样，
                         * 双击名字是打开而不是改名）。
                         */
                        if (row.kind === 'dir') { enter(row); return; }
                        setRenaming(row.path);
                        setDraft(nameOf(row.path));
                      }}>
                        {nameOf(row.path)}
                      </span>
                    )}
                  </span>
                  <span className="sitex-cell">{row.kind === 'page' ? row.label : '—'}</span>
                  <span className="sitex-cell">{row.mtime ? new Date(row.mtime).toLocaleString() : '—'}</span>
                  <span className="sitex-cell is-num">{row.kind === 'dir' ? '—' : fmtBytes(row.bytes, site.sizeUnit as SizeUnit)}</span>
                </div>
              );
            })}
          </div>

          {/* 代办菜单（可折叠、可调高度） */}
          <div className="sitex-todo-wrap" style={{ height: todoOpen ? todoH + 26 : 26 }}>
            <div className="sitex-todo-head">
              <span
                className="sitex-todo-grip"
                onPointerDown={dragTodo}
                title="拖动调整高度"
              />
              <button className="sitex-todo-toggle" onClick={() => setTodoOpen((v) => !v)}>
                {todoOpen ? '▾' : '▸'} 代办（全局设置）
              </button>
            </div>
            {todoOpen && (
              <div className="sitex-todo-body" style={{ height: todoH }}>
                <SiteTodo />
              </div>
            )}
          </div>
        </div>

        {/* ── 中间分栏条 ── */}
        <div className="sitex-splitter" onPointerDown={dragSplit} title="拖动调整左右宽度（会记住）" />

        {/* ── 右：预览（只读，不提供编辑） ── */}
        <div className="sitex-right">
          {previewHtml ? (
            <>
              <div className="sitex-pv-head">
                <span className="sitex-pv-title">{pages.find((p) => p.id === previewId)?.name ?? '预览'}</span>
                <span className="sitex-pv-path">{pages.find((p) => p.id === previewId) ? pageExportPath(pages.find((p) => p.id === previewId)!) : ''}</span>
                <span className="sitex-op-fill" />
                <button className="sitex-op" onClick={() => setPreviewId(null)}>关闭预览</button>
              </div>
              <iframe
                className="sitex-frame"
                title="页面预览"
                srcDoc={previewHtml}
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
              />
            </>
          ) : (
            <div className="sitex-pv-empty">
              <div className="sitex-pv-empty-t">点一下左侧的 .html 文件，在这里预览它</div>
              <div className="sitex-pv-empty-s">预览是只读的：要看效果、要改内容都请回编辑器（左上角「← 返回」）。</div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
