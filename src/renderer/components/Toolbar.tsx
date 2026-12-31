import { useEffect, useRef, useState, useMemo, Fragment } from 'react';
import { useScene } from '@store/sceneStore';
import { exportHTML, type ExportResult } from '@lib/exporter';
import type { SceneElement } from '@lib/types';
import {
  useToolbar, dockOf, getSortedItems,
  type ToolbarItem, type ToolbarDock, type ToolbarGroup
} from '@store/toolbarStore';
import { dragSteps } from '@lib/drag';
import { useHoverPop } from '@lib/hoverPop';
import { widthLabel, widthToDevice, DEVICE_LIST, requestDevice, useEffectiveDevice, type DeviceId } from '@lib/device';
import { runHealthCheck } from '@lib/healthCheck';
import { HealthWizard } from './HealthWizard';
import { AnchoredPanel } from './AnchoredPanel';
import { PortraitToolbar } from './portrait/PortraitToolbar';
import { TaskButton } from './TaskButton';
import { appAlert } from '@lib/appConfirm';
import { useRunScripts, toggleRunScripts } from '@lib/runScripts';
// v0.4.7 第 18 批：导出的统一入口（网站结构面板与工具栏共用同一条流程）
import { exportSiteFolder, exportHeadOfPage } from '@lib/siteExport';
import { Icon, resolveIconName, type IconName } from './Icon';
import { ExportMenu } from './ExportMenu';
import { pageCount, collectPages, activePageIdOf } from '@shared/scenePages';
import { pageExportPath } from '@shared/siteMap';
import { MultiPreviewNotice } from './MultiPreviewNotice';
import { useTabStore } from '@store/tabStore';

// BlockCanvas · 顶部工具栏（全按钮自由池 + 二级工具组）
//
// 所有按钮（编辑操作 / 输出 / 轮廓 / 设备切换 / 缩放 / 体检 / 插件命令）
// 全部注册进 toolbarStore，每个按钮有三个停靠区可选（设置 → 工具栏管理 里调整）：
//   · main  —— 主区：一条可横向滚动的流水线（细滚动条；竖向滚轮即可左右滚）
//   · right —— 右侧固定区：常驻的手边工具（同样可横向滚动、可放工具组）
//   · more  —— 「⋯更多」下拉：不占工具栏位置，点开可用（= 隐藏）
//
// v0.4.2 新增「二级工具组」：把若干按钮打包成一个组按钮，鼠标悬浮在组按钮上
// 即展开组内工具（弹出面板通过 Portal 渲染到 body，不会被工具栏横向滚动区裁切）。
// 默认出厂已把「剪切/复制/粘贴」折成「剪贴板」组、「电脑/平板/手机」折成「设备」组。
// 顺序全局共享一份，跨区拖拽有效；显隐 / 停靠 / 顺序 / 分组全部持久化。

const ZOOM_MIN = 50;   // % 最小
const ZOOM_MAX = 200;  // % 最大

/**
 * 工具栏里的一个内建操作。v0.4.6 竖屏第二条栏（PortraitToolbar）要复用这张表
 * （文案 / 图标 / disabled 判定只写一份，两边不能各说各的），所以把类型提到模块级导出。
 */
export type ToolbarOp = {
  id: string; label: () => string; title: string; cls: string; icon: IconName;
  onClick: () => void; disabled?: () => boolean; dock?: 'main' | 'right';
};

export function Toolbar({ canvasWidth, onCanvasWidthChange, zoom, onZoomChange, portrait = false }: {
  canvasWidth: string;
  onCanvasWidthChange: (v: string) => void;
  zoom: number;
  onZoomChange: (z: number) => void;
  /** v0.4.6 竖屏档位：固定 9 个按钮 + 三个二级菜单（见 PortraitToolbar），桌面端排序逻辑完全不参与 */
  portrait?: boolean;
}) {
  const scene = useScene((s) => s.scene);
  // 脚本是否运行（工具栏常驻开关；默认开，关掉画布就不执行脚本）
  const runScripts = useRunScripts();
  // ⚠ 剪贴板 / 历史的「是否可用」一律在渲染时用 useScene.getState() 现取：
  //    opMap 是 useMemo(..., []) 缓存的（只建一次），任何把 state 直接闭包进
  //    disabled 谓词的写法都会永远读到首次渲染的值 —— 这正是 v0.4.2
  //    「粘贴按钮永远灰着」的根因。这里只做订阅，用来触发重渲染。
  useScene((s) => s.clipboard);
  useScene((s) => s.history.past.length);
  useScene((s) => s.history.future.length);
  const [tips, setTips] = useState<string | null>(null);
  const tipsTimer = useRef(0);
  // v0.4.7 第 23 批：多页预览首次说明弹窗 + 待执行预览
  const [previewNoticeOpen, setPreviewNoticeOpen] = useState(false);
  const pendingPreviewRef = useRef<{ dir: string; pagePath: string; dirtyWarn: boolean } | null>(null);
  // 缩放：按住百分比拖拽 / 双击手输
  const [zoomDrag, setZoomDrag] = useState<{ startX: number; startPct: number } | null>(null);
  const [zoomEdit, setZoomEdit] = useState(false);
  const [zoomEditVal, setZoomEditVal] = useState('');
  // 「⋯ 更多」下拉开合
  const [moreOpen, setMoreOpen] = useState(false);
  // 竖屏「设备」二级菜单（自适应 / 电脑 / 平板 / 手机 收进一个按钮里）
  const [deviceOpen, setDeviceOpen] = useState(false);
  // 「导出前体检」向导：点 ⚠ 直接打开；**只有导出 HTML 前**会先拦一道
  const [healthOpen, setHealthOpen] = useState(false);
  const pendingAfterHealth = useRef<(() => void) | null>(null);
  /**
   * 体检闸门（v0.4.7 收窄）。
   *
   * 用户原话：「处处前体检你正常就放在哪里，只有导出 HTML 的时候显示一下，
   *   正常预览不要出现拦截了，比较影响」。
   *
   * 以前导出和预览都走这道闸：想看一眼效果，先被一张"1 个关系选择器被多个元素共用"
   * 的红牌拦住，得先点掉才能看 —— 预览是高频动作，这个拦截的代价远大于它挡住的风险
   * （预览不改任何文件）。所以现在：
   *   · **导出 HTML** → 仍然先体检（导出会写盘、会拷媒体、要拿到能用的成品）；
   *   · **预览** → 直接出，不拦；⚠ 按钮本身还在，想体检随时点。
   */
  const finishHealth = () => {
    pendingAfterHealth.current = null;
  };

  // 元素轮廓可视化：开启后所有画布元素显示暗蓝 dotted 边框（仅编辑器可见，不导出）
  const [outlines, setOutlines] = useState<boolean>(() => {
    try { return localStorage.getItem('bc-outlines') === '1'; } catch { return false; }
  });
  useEffect(() => {
    document.body.classList.toggle('bc-outlines-on', outlines);
    try { localStorage.setItem('bc-outlines', outlines ? '1' : '0'); } catch { /* ignore */ }
    return () => document.body.classList.remove('bc-outlines-on');
  }, [outlines]);

  const items = useToolbar((s) => s.items);
  const docks = useToolbar((s) => s.docks);
  const userOrder = useToolbar((s) => s.order);
  const groups = useToolbar((s) => s.groups);
  const pct = Math.round(zoom * 100);
  const device = widthToDevice(canvasWidth);
  // 「设备」按钮的图标要按**画布实际宽度**实时显示：自适应时窗口一变窄，
  // 画布跟着变窄 → 图标应变成平板 / 手机（而不是永远显示电脑）。
  const liveDevice = useEffectiveDevice(canvasWidth);
  const liveDeviceDef = DEVICE_LIST.find((d) => d.id === liveDevice) ?? DEVICE_LIST[0];
  // 「⋯ 更多」按钮锚点（弹出面板走 Portal，不会被工具栏横向滚动区裁切）
  const moreWrapRef = useRef<HTMLDivElement>(null);
  const deviceWrapRef = useRef<HTMLDivElement>(null);

  // ⚠ 角标：只统计"问题条数"，具体清单由「导出前体检」向导展示（同一套 healthCheck 逻辑）
  const issueCount = useMemo(
    () => runHealthCheck(scene.root).reduce((n, i) => n + (i.severity === 'info' ? 0 : 1), 0),
    [scene.root]
  );

  // 4-C：导出/预览后检查样式健康度，toast 提示不打断操作
  const showExportTips = (result: ExportResult) => {
    const parts: string[] = [];
    if (result.warnings.length > 0) {
      const first = result.warnings[0];
      const more = result.warnings.length - 1;
      parts.push(`样式提示 ${result.warnings.length} 处，如 ${first.selector}：${first.reason}${more > 0 ? ` 等 ${more} 处` : ''}`);
    }
    if (result.unclassified.length > 0) {
      parts.push(`${result.unclassified.length} 个元素还没有类名：选中它后在属性面板「+ 类名」回车即可`);
    }
    if (parts.length === 0) return;
    const msg = parts.join('；');
    setTips(msg);
    window.clearTimeout(tipsTimer.current);
    tipsTimer.current = window.setTimeout(() => setTips(null), 6000);
  };

  // —— 内建操作 ——
  /**
   * v0.4.8：导出前体检不再强制（用户：「注意导出前体检不要强制」）。
   * 体检入口仍留在工具栏的 ⚠ 按钮上，用户想查随时可查；导出本身直接走。
   */
  const doExport = () => { void exportNow(); };
  /** 预览**不过体检闸门**（见 runWithHealthGuard 的注释：预览是高频动作，拦它代价太大） */
  const doPreview = () => previewNow();

  const exportNow = async () => {
    /**
     * v0.4.5 第 15 批：导出改为**选一个文件夹**（而不是选单个 html 文件）；
     * v0.4.7 第 4 批：多页逐页导出；
     * v0.4.7 第 18 批：整条流程搬到 lib/siteExport.exportSiteFolder() ——
     *   因为「网站结构」面板也要走同一条路（问要不要带素材 / 按结构重写 a 标签 /
     *   覆盖上次导出的文件 / 把绑定目录记回工程）。两个入口各写一份必然漂移，
     *   所以这里只剩一行：交给统一入口。
     */
    await exportSiteFolder();
  };
  const previewNow = async () => {
    // v0.4.8：预览也用这一页的 title / description（不再显示默认的 "BlockCanvas 导出"）
    const cur = useScene.getState().scene;
    // v0.4.7 第 23 批（用户拍板）：多页项目预览必须「先导出」，直接读导出文件夹（本机静态服务器），
    // 不生成任何临时预览 HTML；单页项目保持原来的临时预览逻辑不变。
    if (!portrait) {
      const pages = collectPages(cur);
      if (pages.length > 1) {
        const site = (cur as unknown as { site?: { lastExportDir?: string; exportDir?: string; lastExportFiles?: string[] } }).site || {};
        const dir = String(site.lastExportDir || '').trim();
        if (!dir || !Array.isArray(site.lastExportFiles) || site.lastExportFiles.length === 0) {
          void appAlert('多页项目需要先「导出到文件夹」，再预览。\n预览直接读取导出的文件，不会生成临时预览页。', '还不能预览');
          return;
        }
        const activeId = activePageIdOf(cur as never);
        const page = pages.find((p) => p.id === activeId) || pages[0];
        const pagePath = pageExportPath(page as never);
        const tabState = useTabStore.getState();
        const tab = tabState.tabs.find((t) => t.id === tabState.activeTabId);
        const dirtyWarn = Boolean(tab && (tab as unknown as { dirty?: boolean }).dirty);
        let dont = false;
        try { dont = localStorage.getItem('bc-multi-preview-notice-off') === '1'; } catch { /* ignore */ }
        if (dont) { await runMultiPreview(dir, pagePath, dirtyWarn); return; }
        pendingPreviewRef.current = { dir, pagePath, dirtyWarn };
        setPreviewNoticeOpen(true);
        return;
      }
    }
    const result = exportHTML(cur, exportHeadOfPage(cur));
    // v0.4.6 竖屏：预览走**程序内**全屏 iframe（第一条栏留着「返回」可以退出）。
    // 手机上"交给系统浏览器"= 跳出应用，回来还得重新找会话，体验是断的。
    if (portrait) {
      window.dispatchEvent(new CustomEvent('bc:inapp-preview', { detail: { html: result.html } }));
      showExportTips(result);
      return;
    }
    const res = await window.bc.previewOpen(result.html);
    if (!res.ok) void appAlert('预览失败：' + (res.error ?? '未知错误'), '预览失败');
    else showExportTips(result);
  };
  /** 启动（或复用）本机预览服务器并用系统浏览器打开导出的当前页 */
  const runMultiPreview = async (dir: string, pagePath: string, dirtyWarn: boolean) => {
    if (typeof window.bc?.previewMultiPage !== 'function') {
      void appAlert('当前环境不支持多页预览（需要桌面版）。', '预览失败');
      return;
    }
    const res = await window.bc.previewMultiPage({ dir, pagePath });
    if (!res?.ok) { void appAlert('预览失败：' + (res?.error || '未知错误'), '预览失败'); return; }
    if (dirtyWarn) { try { const { showToast } = await import('@lib/toast'); showToast('正在预览上次导出的文件；有新修改请重新导出'); } catch { /* ignore */ } }
  };
  const doExportTemplate = async () => {
    const st = useScene.getState();
    const root = st.scene.root;
    const sel = st.scene.selectedId;
    if (!sel || sel === root.id) return;
    const el = findNodeBy(root, sel);
    if (!el || el.id === root.id) return;
    const tree = structuredClone(el);
    const fallbackName = (tree.attrs?.className?.trim() || tree.type || 'template') + '.json';
    const res = await window.bc.exportTemplateSingle(tree, fallbackName);
    if (res.canceled) return;
    if (res.ok) void appAlert('模板已导出：\n' + res.path, '导出成功');
    else void appAlert('导出失败：' + (res.error ?? '未知错误'), '导出失败');
  };

  // —— 全部内建按钮（注册进 toolbarStore，停靠默认值见 dock 字段）——
  const OPS: ToolbarOp[] = [
    {
      id: 'undo', cls: 'tb-btn-ghost', dock: 'main', icon: 'undo', label: () => '撤销',
      title: '撤销 (Ctrl+Z) — 回退上一步操作',
      onClick: () => useScene.getState().undo(),
      disabled: () => useScene.getState().history.past.length === 0
    },
    {
      id: 'redo', cls: 'tb-btn-ghost', dock: 'main', icon: 'redo', label: () => '重做',
      title: '重做 (Ctrl+Y / Ctrl+Shift+Z) — 恢复被撤销的操作',
      onClick: () => useScene.getState().redo(),
      disabled: () => useScene.getState().history.future.length === 0
    },
    {
      id: 'copy', cls: 'tb-btn-ghost', dock: 'main', icon: 'copy', label: () => {
        const n = useScene.getState().scene.selectedIds.length;
        return n > 1 ? `复制(${n})` : '复制';
      },
      title: '复制 (Ctrl+C)\n多选：复制全部选中元素',
      onClick: () => { const st = useScene.getState(); if (st.scene.selectedIds.length) st.copyMany(st.scene.selectedIds); },
      disabled: () => useScene.getState().scene.selectedIds.length === 0
    },
    {
      id: 'cut', cls: 'tb-btn-ghost', dock: 'main', icon: 'scissors', label: () => {
        const n = useScene.getState().scene.selectedIds.length;
        return n > 1 ? `剪切(${n})` : '剪切';
      },
      title: '剪切 (Ctrl+X)\n多选：剪切全部选中元素',
      onClick: () => { const st = useScene.getState(); if (st.scene.selectedIds.length) st.cutMany(st.scene.selectedIds); },
      disabled: () => useScene.getState().scene.selectedIds.length === 0
    },
    {
      id: 'paste', cls: 'tb-btn-ghost', dock: 'main', icon: 'paste', label: () => '粘贴',
      title: '粘贴 (Ctrl+V) — 插入到当前选中元素内部（无选中时插到画布末尾）',
      onClick: () => { const st = useScene.getState(); st.paste(st.scene.selectedId); },
      disabled: () => useScene.getState().clipboard === null
    },
    {
      id: 'duplicate', cls: 'tb-btn-ghost', dock: 'main', icon: 'plusCircle', label: () => '副本', title: '原地创建副本 (Ctrl+D)',
      onClick: () => { const st = useScene.getState(); if (st.scene.selectedId) st.duplicateElement(st.scene.selectedId); },
      disabled: () => !useScene.getState().scene.selectedId
    },
    {
      id: 'delete', cls: 'tb-btn-ghost toolbar-del', dock: 'main', icon: 'trash', label: () => {
        const n = useScene.getState().scene.selectedIds.length;
        return n > 1 ? `删除(${n})` : '删除';
      },
      title: '删除 (Delete) — 多选时批量删除',
      onClick: () => { const st = useScene.getState(); if (st.scene.selectedIds.length) st.removeMany(st.scene.selectedIds); },
      disabled: () => useScene.getState().scene.selectedIds.length === 0
    },
    { id: 'preview', cls: 'tb-btn-ghost', dock: 'main', icon: 'play', label: () => '预览', title: '在默认浏览器中预览 (Ctrl+P)', onClick: doPreview },
    { id: 'export-html', cls: 'tb-btn-primary', dock: 'main', icon: 'download', label: () => '导出 HTML', title: '导出 HTML 网页文件 (Ctrl+E)', onClick: doExport },
    {
      id: 'projects-center', cls: 'tb-btn-ghost', dock: 'main', icon: 'folderOpen', label: () => '全部项目',
      title: '浏览全部本地项目库与专属快照备份',
      onClick: () => window.dispatchEvent(new CustomEvent('bc:open-projects'))
    },
    {
      id: 'export-template', cls: 'tb-btn-ghost', dock: 'main', icon: 'bookmark', label: () => '导出元素模板',
      title: '把选中元素（含子级）导出为模板 JSON 文件',
      onClick: doExportTemplate,
      disabled: () => {
        const st = useScene.getState();
        return !st.scene.selectedId || st.scene.selectedId === st.scene.root.id;
      }
    },
    {
      id: 'clear-selection', cls: 'tb-btn-ghost', dock: 'main', icon: 'close', label: () => '取消选中', title: '取消选中 (Esc)',
      onClick: () => useScene.getState().selectElement(null),
      disabled: () => !useScene.getState().scene.selectedId
    },
    {
      id: 'outline', cls: 'tb-btn-ghost tb-outline-btn', dock: 'main', icon: 'outline', label: () => '轮廓',
      title: '显示元素轮廓：给画布所有元素加暗蓝色虚线框，方便看清 div 占位与嵌套；只是程序里的可视化辅助，导出的 HTML 不含',
      onClick: () => setOutlines((v) => !v)
    }
  ];

  // 块级组件（设备切换 / 缩放 / 体检）的默认停靠
  const BLOCKS: { id: string; label: string; order: number; dock: 'right' }[] = [
    { id: 'blk.jsrun', label: '脚本运行', order: 58, dock: 'right' },
    { id: 'blk.device', label: '设备切换', order: 60, dock: 'right' },
    { id: 'blk.zoom', label: '缩放', order: 62, dock: 'right' },
    { id: 'blk.clsid', label: '导出前体检', order: 64, dock: 'right' }
  ];

  const opMap = useMemo(() => {
    const m = new Map<string, ToolbarOp>();
    for (const o of OPS) m.set(o.id, o);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 注册全部按钮（每次挂载执行一次；重复注册会原地刷新，停靠/顺序记忆不受影响）
  useEffect(() => {
    const orderOf: Record<string, number> = {
      'undo': 4, 'redo': 6,
      'copy': 10, 'cut': 12, 'paste': 14, 'duplicate': 16, 'delete': 18,
      'preview': 30, 'export-html': 32, 'projects-center': 34,
      'export-template': 36, 'clear-selection': 38, 'outline': 40
    };
    const st = useToolbar.getState();
    for (const o of OPS) {
      st.addItem({
        id: o.id, label: o.label, title: o.title, cls: o.cls,
        order: orderOf[o.id] ?? 50,
        defaultDock: o.dock ?? 'main',
        defaultVisible: true
      });
    }
    for (const b of BLOCKS) {
      st.addItem({ id: b.id, label: b.label, block: true, order: b.order, defaultDock: b.dock, defaultVisible: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 画布宽度：自定义像素值显示在设备条上（1920px 是「电脑」预设宽度，不算自定义）
  const WIDTH_OPTIONS = ['auto', '1920px', '1440px', '768px', '375px'];
  const customWidth = canvasWidth !== 'auto' && !WIDTH_OPTIONS.includes(canvasWidth) ? canvasWidth : null;

  // —— 缩放：按住百分比左右拖拽（阻尼，最小 1%）——
  const zoomAccRef = useRef(0);
  const startZoomDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setZoomDrag({ startX: e.clientX, startPct: pct });
    zoomAccRef.current = 0;
    document.body.classList.add('bc-zoom-dragging');
    try {
      const el = e.currentTarget as unknown as { requestPointerLock?: () => unknown };
      if (typeof el.requestPointerLock === 'function') {
        const r = el.requestPointerLock();
        if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => { /* CSS 兜底 */ });
      }
    } catch { /* CSS 兜底 */ }
  };
  const moveZoomDrag = (e: React.PointerEvent) => {
    if (!zoomDrag) return;
    const dx = document.pointerLockElement
      ? Math.round((zoomAccRef.current += e.movementX || 0))
      : e.clientX - zoomDrag.startX;
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoomDrag.startPct + dragSteps(dx)));
    onZoomChange(next / 100);
  };
  const endZoomDrag = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement)?.releasePointerCapture?.(e.pointerId);
    setZoomDrag(null);
    document.body.classList.remove('bc-zoom-dragging');
    try { if (document.pointerLockElement) document.exitPointerLock(); } catch { /* ignore */ }
  };
  const applyZoomEdit = () => {
    setZoomEdit(false);
    const n = parseInt(zoomEditVal, 10);
    if (Number.isNaN(n)) return;
    onZoomChange(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, n)) / 100);
  };

  // —— 块级渲染 ——
  const widgetMap: Record<string, React.ReactNode> = {
    // 脚本是否运行（常驻右侧固定区；默认开，关掉只影响画布，预览/导出照常）
    'blk.jsrun': (
      <button
        className={'tb-btn-ghost tb-jsrun-btn' + (runScripts ? ' is-on' : '')}
        onClick={() => toggleRunScripts()}
        title={'脚本是否运行：' + (runScripts ? '开（画布执行第三方脚本）' : '关（画布不执行脚本；预览/导出照常运行）')}
      >
        <span className="tb-icon"><Icon name="code" size={15} /></span>
        脚本{runScripts ? '开' : '关'}
      </button>
    ),
    // 设备切换：无外框分段（纯胶囊高亮，不再框中框）
    // v0.4.6 竖屏档位：四个按钮**收进一个**「设备」按钮，点开是贴上方的二级菜单。
    // 用户："你为什么把四个按钮全部放出来了，你应该放到二级菜单里"。
    'blk.device': portrait ? (
      <div className="tb-block tb-device-pt" ref={deviceWrapRef}>
        <button
          className={'tb-btn-ghost tb-device-pt-btn' + (deviceOpen ? ' is-open' : '')}
          title="设备断点：自适应 / 电脑 / 平板 / 手机（切换会同时改变画布宽度与编辑断点）"
          onClick={() => setDeviceOpen((o) => !o)}
        >
          <span className="tb-icon"><Icon name={canvasWidth === 'auto' ? 'responsive' : liveDeviceDef.iconName} size={16} /></span>
          {canvasWidth === 'auto' ? '自适应' : liveDeviceDef.label}
        </button>
        <AnchoredPanel
          open={deviceOpen}
          anchorRef={deviceWrapRef}
          onClose={() => setDeviceOpen(false)}
          className="tb-device-panel pt-menu-panel"
          align="left"
        >
          <button
            className={'tb-more-item' + (canvasWidth === 'auto' ? ' active' : '')}
            onClick={() => { onCanvasWidthChange('auto'); setDeviceOpen(false); }}
          >自适应</button>
          {DEVICE_LIST.map((d) => (
            <button
              key={d.id}
              className={'tb-more-item' + (canvasWidth !== 'auto' && device === d.id ? ' active' : '')}
              title={d.hint}
              onClick={() => { requestDevice(d.id); setDeviceOpen(false); }}
            ><span className="tb-icon"><Icon name={d.iconName} size={15} /></span>{d.label}</button>
          ))}
          {customWidth && <div className="tb-device-custom">当前：自定义 {widthLabel(customWidth)}</div>}
        </AnchoredPanel>
      </div>
    ) : (
      <div className="tb-block tb-device" title="设备断点：切换会同时改变画布宽度与编辑断点（也可拖动画布左右边缘自定义宽度）">
        <div className="tb-bp-seg">
          <button
            className={'tb-bp-btn' + (canvasWidth === 'auto' ? ' active' : '')}
            onClick={() => onCanvasWidthChange('auto')}
            title="自适应：画布铺满编辑区，适合日常编辑"
          ><Icon name="responsive" size={14} /> 自适应</button>
          {DEVICE_LIST.map((d) => (
            <button
              key={d.id}
              className={'tb-bp-btn' + (canvasWidth !== 'auto' && device === d.id ? ' active' : '')}
              onClick={() => requestDevice(d.id)}
              title={d.hint}
            ><Icon name={d.iconName} size={14} /> {d.label}</button>
          ))}
        </div>
        <span className="tb-bp-width" title="当前画布宽度">
          {customWidth ? `自定义 ${widthLabel(customWidth)}` : widthLabel(canvasWidth)}
        </span>
      </div>
    ),
    // 缩放：拖百分比 / 双击手输；归位按钮只在偏离 100% 时出现
    'blk.zoom': (
      <div className="tb-zoom" title="按住百分比左右拖动缩放画布（最小 50%）；双击手输数值；Ctrl+滚轮亦可">
        {zoomEdit ? (
          <input
            className="tb-zoom-input"
            value={zoomEditVal}
            autoFocus
            onChange={(e) => setZoomEditVal(e.target.value)}
            onBlur={applyZoomEdit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyZoomEdit();
              if (e.key === 'Escape') setZoomEdit(false);
            }}
          />
        ) : (
          <span
            className={"tb-zoom-drag" + (zoomDrag ? ' dragging' : '')}
            onPointerDown={startZoomDrag}
            onPointerMove={moveZoomDrag}
            onPointerUp={endZoomDrag}
            onPointerCancel={endZoomDrag}
            onDoubleClick={() => { setZoomEdit(true); setZoomEditVal(String(pct)); }}
          >{pct}%</span>
        )}
        {zoom !== 1 && (
          <button className="tb-zoom-reset" onClick={() => onZoomChange(1)} title="恢复 100% 显示"><Icon name="rotate" size={13} /></button>
        )}
      </div>
    ),
    // 导出前体检
    'blk.clsid': (
      <button
        className={"tb-health-btn" + (issueCount > 0 ? ' has-issue' : '')}
        onClick={() => setHealthOpen(true)}
        title="导出前体检：未命名元素、重复 ID、伪类失效、同名样式不统一……按严重度列出并支持一键修复"
      ><Icon name="warning" size={16} />{portrait ? <span className="tb-pt-label">体检</span> : null}{issueCount > 0 && <span className="tb-health-badge">{issueCount}</span>}</button>
    )
  };

  // 按全局排序渲染一个 item（块 / 内建按钮 / 插件按钮）
  const renderItem = (it: ToolbarItem) => {
    if (it.block) return <Fragment key={it.id}>{widgetMap[it.id] ?? null}</Fragment>;
    const op = opMap.get(it.id);
    // v0.4.8：多页项目的导出按钮不再是"导出 HTML"，而是一颗带两级的「导出」菜单
    if (op && it.id === 'export-html' && pageCount(scene) > 1) return <ExportMenu key={it.id} />;
    if (op) {
      return (
        <button
          key={it.id}
          className={op.cls + (it.id === 'outline' && outlines ? ' active' : '')}
          title={op.title}
          onClick={op.onClick}
          disabled={op.disabled ? op.disabled() : false}
        >{op.icon && <span className="tb-icon"><Icon name={op.icon} size={15} /></span>}{op.label()}</button>
      );
    }
    // 插件按钮（label 支持函数 → 插件重注册时自动刷新状态文字）
    return (
      <button
        key={it.id}
        className={it.cls || 'tb-btn-ghost'}
        title={it.title}
        onClick={it.onClick}
        disabled={it.disabled ? it.disabled() : false}
      >{it.icon && <span className="tb-icon">{it.icon}</span>}{typeof it.label === 'function' ? it.label() : it.label}</button>
    );
  };

  // —— 分组查找表 + 三区分配 ——
  // （v0.4.6：竖屏不再走这套 —— 它固定 9 个按钮，见 PortraitToolbar。这里只管桌面端。）
  const sorted = useMemo(() => getSortedItems(items, userOrder), [items, userOrder]);
  const groupByItem = useMemo(() => {
    const m = new Map<string, ToolbarGroup>();
    for (const g of groups) for (const id of g.itemIds) m.set(id, g);
    return m;
  }, [groups]);

  // 组内成员的最终停靠跟随「组」；独立按钮用自身 dock
  const placementOf = (it: ToolbarItem): ToolbarDock => {
    const g = groupByItem.get(it.id);
    return g ? g.dock : dockOf(it, docks);
  };
  const visibleItems = useMemo(() => sorted.filter((it) => placementOf(it) !== 'more'), [sorted, docks, groupByItem]);
  const mainItems = useMemo(() => visibleItems.filter((it) => placementOf(it) === 'main'), [visibleItems, docks, groupByItem]);
  const rightItems = useMemo(() => visibleItems.filter((it) => placementOf(it) === 'right'), [visibleItems, docks, groupByItem]);
  const moreItems = useMemo(() => sorted.filter((it) => placementOf(it) === 'more'), [sorted, docks, groupByItem]);

  // 把一个停靠区的 item 序列渲染出来：组内成员折叠成一个组按钮（位置取组内第一个成员）
  const renderArea = (list: ToolbarItem[]) => {
    const done = new Set<string>();
    const nodes: React.ReactNode[] = [];
    for (const it of list) {
      const g = groupByItem.get(it.id);
      if (!g) { nodes.push(renderItem(it)); continue; }
      if (done.has(g.id)) continue;
      done.add(g.id);
      const members = list.filter((x) => groupByItem.get(x.id)?.id === g.id);
      if (members.length === 0) continue;
      nodes.push(<ToolbarGroupButton key={g.id} group={g} members={members} renderItem={renderItem} canvasWidth={canvasWidth} liveDevice={liveDevice} />);
    }
    return nodes;
  };

  // 选中变化 → 刷新禁用态（复制/粘贴等按钮的 disabled 是渲染时求值的）
  useScene((s) => s.scene.selectedIds.length);

  // 接收菜单"导出/预览"事件（固定按钮已含，事件兜底）
  useEffect(() => {
    const h = () => doExport();
    window.addEventListener('bc:export-html', h);
    const ph = () => doPreview();
    window.addEventListener('bc:preview', ph);
    return () => { window.removeEventListener('bc:export-html', h); window.removeEventListener('bc:preview', ph); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="toolbar" data-bc-avoid="toolbar">
      {previewNoticeOpen && (
        <MultiPreviewNotice
          onCancel={() => { setPreviewNoticeOpen(false); pendingPreviewRef.current = null; }}
          onConfirm={(dont) => {
            try { if (dont) localStorage.setItem('bc-multi-preview-notice-off', '1'); } catch { /* ignore */ }
            setPreviewNoticeOpen(false);
            const p = pendingPreviewRef.current;
            pendingPreviewRef.current = null;
            if (p) void runMultiPreview(p.dir, p.pagePath, p.dirtyWarn);
          }}
        />
      )}
      {portrait ? (
        /* v0.4.6 竖屏：固定 9 个按钮（顶部 操作/设备/更多 + 6 个直出），
           桌面那套排序 / 停靠 / 分组完全不参与。 */
        <PortraitToolbar
          opMap={opMap}
          items={items}
          canvasWidth={canvasWidth}
          onCanvasWidthChange={onCanvasWidthChange}
          zoom={zoom}
          onZoomChange={onZoomChange}
          onExport={doExport}
          onPreview={doPreview}
          onExportTemplate={doExportTemplate}
          outlines={outlines}
          onToggleOutlines={() => setOutlines((v) => !v)}
          issueCount={issueCount}
          onOpenHealth={() => setHealthOpen(true)}
        />
      ) : (
        <Fragment>
          {/* —— 主区：可滚动流水线（竖向滚轮直接左右滚） —— */}
          <div className="tb-main bc-hscroll" title="工具按钮：放不下时可左右滚动（滚轮直接左右滚，不必按 Shift）；在「设置 → 工具栏管理」里可自由调整 / 分组">
            {renderArea(mainItems)}
          </div>

          {/* —— 右侧固定区：常驻手边工具（空间不够时同样可左右滚动） —— */}
          <div className="tb-right bc-hscroll">
            {renderArea(rightItems)}

            {/* 后台任务按钮：常驻在「⋯更多」的**左边**（下载 / 更新都有进度，可暂停 / 继续 / 取消） */}
            <TaskButton />

            {/* 「⋯ 更多」：收纳停靠为 more 的按钮 */}
            {moreItems.length > 0 && (
              <div className="tb-more-wrap" ref={moreWrapRef}>
                <button className="tb-more-btn" title={`还有 ${moreItems.length} 个按钮收在这里`} onClick={() => setMoreOpen((o) => !o)}>
                  ⋯{portrait ? <span className="tb-pt-label">更多</span> : null}
                </button>
                <AnchoredPanel
                  open={moreOpen}
                  anchorRef={moreWrapRef}
                  onClose={() => setMoreOpen(false)}
                  className={'tb-more-panel' + (portrait ? ' pt-menu-panel' : '')}
                  align={portrait ? 'left' : 'right'}
                >
                  {moreItems.map((it) => {
                    // 菜单项要带图标：注册项里的 icon 是"图标名"而不是节点，直接渲染 it.icon
                    // 什么也画不出来（第一版就是这样，菜单里只有干巴巴的文字）。
                    const ico = opMap.get(it.id)?.icon;
                    return (
                      <button
                        key={it.id}
                        className="tb-more-item"
                        title={it.title}
                        onClick={() => { if (!it.block) it.onClick?.(); setMoreOpen(false); }}
                      >{ico && <span className="tb-icon"><Icon name={ico} size={15} /></span>}{typeof it.label === 'function' ? it.label() : it.label}</button>
                    );
                  })}
                </AnchoredPanel>
              </div>
            )}
          </div>
        </Fragment>
      )}

      {tips && <div className="export-tips">{tips}</div>}

      {/* 导出前体检向导（Portal 到 body，不受工具栏高度限制）——
          竖屏也从第二条栏的「体检」按钮打开，所以这里必须两种档位都渲染 */}
      <HealthWizard
        open={healthOpen}
        onClose={() => { setHealthOpen(false); pendingAfterHealth.current = null; }}
        onFinish={finishHealth}
        finishLabel="继续"
      />
    </div>
  );
}

// ============ 二级工具组：悬浮展开组内工具 ============
// 组按钮本身只占一个位置；鼠标浮上去弹出组内工具（走 AnchoredPanel → Portal 到 body）。
// 带开合延迟，避免鼠标扫过时乱闪。
function ToolbarGroupButton(props: {
  group: ToolbarGroup;
  members: ToolbarItem[];
  renderItem: (it: ToolbarItem) => React.ReactNode;
  canvasWidth: string;
  liveDevice: DeviceId;
}) {
  const { group, members, renderItem, canvasWidth, liveDevice } = props;
  // 悬停节奏统一走 lib/hoverPop（500ms 弹出 / 300ms 收起），与 ? 气泡、元素面板一致
  const { open, setOpen, scheduleOpen, scheduleClose, cancel, toggle } = useHoverPop();
  const btnRef = useRef<HTMLButtonElement>(null);

  // 「设备」组：图标跟着当前设备走（自适应时按画布**实际**宽度落回最近的设备）
  const isDevice = group.id === 'grp.device';
  const deviceId = canvasWidth === 'auto' ? liveDevice : widthToDevice(canvasWidth);
  const deviceDef = DEVICE_LIST.find((d) => d.id === deviceId) ?? DEVICE_LIST[0];
  const iconName: IconName = isDevice ? deviceDef.iconName : (resolveIconName(group.icon) ?? 'grid');
  const nowLabel = canvasWidth === 'auto' ? `自适应 · ${deviceDef.label}` : `${deviceDef.label} · ${widthLabel(canvasWidth)}`;

  return (
    <div className="tb-grp" onMouseEnter={scheduleOpen} onMouseLeave={scheduleClose}>
      <button
        ref={btnRef}
        className={'tb-grp-btn' + (open ? ' open' : '')}
        title={isDevice ? `设备：当前 ${nowLabel}（鼠标浮上来切换）` : `${group.label}：鼠标浮上来展开组内 ${members.length} 个工具`}
        onClick={toggle}
      >
        <span className="tb-grp-ico"><Icon name={iconName} size={15} /></span>
        <span className="tb-grp-label">{group.label}</span>
        <Icon name="chevronDown" size={12} className="tb-grp-caret" />
      </button>
      <AnchoredPanel
        open={open}
        anchorRef={btnRef}
        onClose={() => setOpen(false)}
        className="tb-grp-panel"
        onMouseEnter={cancel}
        onMouseLeave={scheduleClose}
      >
        <div className="tb-grp-pop-title">
          <span className="tb-grp-ico"><Icon name={iconName} size={15} /></span>{group.label}
          <span className="tb-grp-pop-count">{isDevice ? `当前：${nowLabel}` : `${members.length} 个工具`}</span>
        </div>
        <div className="tb-grp-pop-body bc-hscroll">{members.map(renderItem)}</div>
      </AnchoredPanel>
    </div>
  );
}

function findNodeBy(root: SceneElement, id: string): SceneElement | null {
  if (root.id === id) return root;
  for (const c of root.children) {
    const r = findNodeBy(c, id);
    if (r) return r;
  }
  return null;
}
