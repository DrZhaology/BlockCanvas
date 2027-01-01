import { useState, useEffect, useRef } from 'react';
import { useScene } from '@store/sceneStore';
import {
  useToolbar, dockOf, getSortedItems, groupOfItem,
  type ToolbarItem, type ToolbarDock, type ToolbarGroupDock
} from '@store/toolbarStore';
import { HelpButton } from './HelpButton';
import { Icon, resolveIconName, type IconName } from './Icon';
import logoUrl from '@renderer/assets/logo.svg';
import { Collapse } from './Collapse';
import { TIPS, TIPS_KEY, setTipsEnabled } from './CanvasOverlays';
import { readSelHighlight, writeSelHighlight } from '@lib/selHighlight';
import { useDrawerSide, DRAWER_SIDE_LABELS } from '@lib/drawerSide';
import { usePortraitPrefs, setPortraitPrefs } from '@lib/portraitPrefs';
import { useNoTextSelect, setNoTextSelect } from '@lib/uiPrefs';
import { useMenuTrigger, setMenuTrigger } from '@lib/menuPrefs';
import { useShellLayout } from '@lib/shellMode';
import { withNavTransition } from '@lib/navTransition';
import { showToast } from '@lib/toast';
import { appAlert, appConfirm } from '@lib/appConfirm';
import type { DataPathsInfo, StorageStatsInfo, StorageBreakdownInfo, StorageCategoryId } from '../global';
import { Select } from '@comp/ui/Select';
import { readCanvasDefaults, writeCanvasDefaults } from '@lib/canvasDefaults';
import { WebDataSection } from './WebDataSection';
import { BackupPanel } from './BackupPanel';
import { GlobalAssetsSection } from './assets/GlobalAssetsSection';
import { InspectorCustomSettings } from './InspectorCustomSettings';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

// BlockCanvas · Windows 11 Fluent 风格全功能偏好设置中枢
// - 整合：个性化/外观、编辑器/画布、存储与自动备份、工具栏管理、扩展与插件管理 (完全内嵌)、关于信息

export type SettingsSection =
  | 'personalization'
  | 'canvas'
  | 'assets'
  | 'editor'
  | 'storage'
  | 'toolbar'
  | 'extensions'
  | 'portrait'
  | 'webdata'
  | 'about';

interface Props {
  onBack: () => void;
  onOpenWebManager?: () => void;
  initialSection?: SettingsSection;
  layout: 'left' | 'bottom';
  onLayoutChange: (l: 'left' | 'bottom') => void;
  canvasWidth: string;
  onCanvasWidthChange: (w: string) => void;
  /** 打开软件内更新中心页（v0.4.1：更新不再走弹窗） */
  onOpenUpdateCenter?: () => void;
  /**
   * v0.4.6 竖屏两级导航：`section === null` = 停在「分类列表」页，
   * 有值 = 站在某一个具体设置页里。状态由 App 持有，因为**下方第一条栏的返回**
   * 要按层级回退（用户："左下角的菜单定位是返回上一层……相当于 Alt+左键"）。
   */
  section?: SettingsSection | null;
  onSectionChange?: (s: SettingsSection | null) => void;
}

export function Settings(props: Props) {
  const { onOpenWebManager, layout, onLayoutChange, canvasWidth, onCanvasWidthChange, initialSection, onOpenUpdateCenter } = props;
  const shell = useShellLayout();
  const stacked = shell.layout === 'stack';
  const [sectionLocal, setSection] = useState<SettingsSection>(initialSection || 'personalization');
  /** 受控值优先（App 拿着它做"返回上一层"）；宽屏没传就是本组件自己的状态 */
  const section = props.section !== undefined ? props.section : sectionLocal;
  const active: SettingsSection = section ?? 'personalization';
  /** 这一版切换的往返方向（只影响转场，不影响任何数据） */
  const navDirRef = useRef<'fwd' | 'back'>('fwd');
  /**
   * 竖屏换页 = **右进右出**（用户：「点进的一个大设置项后，右边相当于页面从右边划入，
   * 退出时从右边从左往右划出」）。
   *
   * 以前这里是裸 setState → 旧内容直接卸载，只有新内容自己的入场 animation，
   * 所以用户看到"只有进没有出"。现在交给 View Transitions：
   * 浏览器给旧内容拍快照，退场动画作用在快照上（真 DOM 早换成新的了）。
   *
   * 宽屏不分两级（导航常驻），保持原来的瞬间切换：那边没有"页"的概念，
   * 给它加滑屏反而是噪音。
   */
  const chooseSection = (s: SettingsSection | null) => {
    const apply = () => {
      setSection(s ?? 'personalization');
      props.onSectionChange?.(s);
    };
    if (!stacked) { apply(); return; }
    // 进下一级 = fwd（新内容从右边划入）；回到列表 = back（旧内容往右划出）
    navDirRef.current = s ? 'fwd' : 'back';
    withNavTransition(navDirRef.current, apply);
  };
  // 竖屏那三条开关（显示第二条栏 / 长按判定 / 图层面板高度）—— 真实生效，不是摆设
  const ptPrefs = usePortraitPrefs();
  /** v0.4.7 第 13 批：页面文字不可选中的开关 */
  const noTextSelect = useNoTextSelect();
  const menuTrigger = useMenuTrigger();
  const [paths, setPaths] = useState<DataPathsInfo | null>(null);
  const [storageStats, setStorageStats] = useState<StorageStatsInfo | null>(null);
  const [breakdown, setBreakdown] = useState<StorageBreakdownInfo | null>(null);
  const [cleaningCache, setCleaningCache] = useState(false);
  const [cleaningId, setCleaningId] = useState<string>('');
  const [appVersion, setAppVersion] = useState<string>('');
  /** v0.4.7：「画布默认」一节的全局开关（存 localStorage，新建画布时同步读到） */
  const [canvasDefs, setCanvasDefs] = useState(() => readCanvasDefaults());
  /** 网页版宿主（数据在 IndexedDB 里，需要专门一节讲清楚 + 备份/清空） */
  const isWeb = typeof document !== 'undefined' && document.documentElement.getAttribute('data-bc-host') === 'browser';
  /** 「应用到当前标签页」的即时反馈（点完要看得见发生了什么，用户反馈过"按了没反应"） */
  const [applyMsg, setApplyMsg] = useState('');
  /** v0.4.7 第 13 批：文件关联状态（便携版没有安装器，得程序自己写 HKCU） */
  const [assoc, setAssoc] = useState<Awaited<ReturnType<typeof window.bc.assocStatus>> | null>(null);

  useEffect(() => {
    window.bc.getLocalVersion().then(setAppVersion).catch(() => {});
    window.bc.assocStatus?.().then(setAssoc).catch(() => { /* 浏览器版没有 */ });
  }, []);

  const registerAssoc = async () => {
    const r = await window.bc.assocRegister?.();
    if (r?.status) setAssoc(r.status);
    showToast(r?.ok ? '已关联：双击 .bcproj / .bcbak 会打开本程序' : ('关联失败：' + (r?.error || '系统拒绝了这次写入')), r?.ok ? 'ok' : 'err');
  };
  const unregisterAssoc = async () => {
    const s = await window.bc.assocUnregister?.();
    if (s) setAssoc(s);
    showToast('已取消文件关联', 'info');
  };

  useEffect(() => {
    window.bc.getLocalVersion().then(setAppVersion).catch(() => {});
  }, []);

  const refreshStorageStats = async () => {
    try {
      const [stats, bd] = await Promise.all([
        window.bc.getStorageStats(),
        window.bc.getStorageBreakdown()
      ]);
      setStorageStats(stats);
      setBreakdown(bd);
    } catch {}
  };

  useEffect(() => {
    if (initialSection) setSection(initialSection);
    refreshStorageStats();
  }, [initialSection]);

  const handleClearCache = async () => {
    const okClear = await appConfirm({
      title: '清理运行缓存',
      body: '确定要清理运行缓存吗？\n\n· 只删除 Chromium/V8 生成的临时缓存文件；\n· 不会碰你的项目工程、快照与任何设计数据。',
      okText: '清理'
    });
    if (!okClear) return;
    setCleaningCache(true);
    try {
      const res = await window.bc.clearAllCleanable();
      if (res.ok) {
        void appAlert(`运行缓存清理成功！\n\n本次已安全释放 ${formatBytes(res.freedBytes)} 临时空间。`, '清理成功');
        refreshStorageStats();
      }
    } catch (e: any) {
      void appAlert('清理失败: ' + (e.message || '未知错误'), '清理失败');
    } finally {
      setCleaningCache(false);
    }
  };

  /** 按分类清理（可清的三类：Chromium 缓存 / 临时文件 / 更新包下载） */
  const handleClearCategory = async (id: StorageCategoryId, label: string) => {
    const okClear = await appConfirm({
      title: `清理「${label}」`,
      body: `确定要清理「${label}」吗？\n\n只删除可再生成的临时文件，不会影响项目工程、快照与界面设置。`,
      okText: '清理'
    });
    if (!okClear) return;
    setCleaningId(id);
    try {
      const res = await window.bc.clearStorageCategory(id);
      if (res.ok) {
        void appAlert(`已清理「${label}」，释放 ${formatBytes(res.freedBytes)}。`, '清理完成');
        refreshStorageStats();
      } else {
        void appAlert('未能清理：' + (res.error || '未知原因'), '清理失败');
      }
    } catch (e: any) {
      void appAlert('清理失败: ' + (e.message || '未知错误'), '清理失败');
    } finally {
      setCleaningId('');
    }
  };

  const handleClearOrphanBackups = async () => {
    const okClear = await appConfirm({
      title: '清理孤立快照',
      body: '确定要清理所有已删除项目遗留的孤立历史快照吗？',
      okText: '清理'
    });
    if (!okClear) return;
    try {
      const res = await window.bc.clearOrphanBackups();
      if (res.ok) {
        void appAlert(`已成功清理 ${res.cleanedCount} 处孤立历史快照，释放 ${formatBytes(res.freedBytes)} 空间！`, '清理完成');
        refreshStorageStats();
      }
    } catch (e: any) {
      void appAlert('清理失败: ' + (e.message || '未知错误'), '清理失败');
    }
  };

  // 场景与全局设置
  const scene = useScene((s) => s.scene);
  const setQuickCss = useScene((s) => s.setQuickCss);
  const beginStyleEdit = useScene((s) => s.beginStyleEdit);
  const endStyleEdit = useScene((s) => s.endStyleEdit);
  const autoInherit = useScene((s) => s.autoInherit);
  const setAutoInherit = useScene((s) => s.setAutoInherit);
  // v0.4.4：新增元素自动定位（滚到可视区 + 橙色闪烁），默认开
  const [autoLocateNew, setAutoLocateNew] = useState<boolean>(() => {
    try { return localStorage.getItem('bc-auto-locate-new') !== '0'; } catch { return true; }
  });
  const changeAutoLocateNew = (v: boolean) => {
    setAutoLocateNew(v);
    try { localStorage.setItem('bc-auto-locate-new', v ? '1' : '0'); } catch { /* ignore */ }
  };

  // 轮廓开关
  const [outlines, setOutlines] = useState<boolean>(() => {
    try { return localStorage.getItem('bc-outlines') === '1'; } catch { return false; }
  });
  const toggleOutlines = (v: boolean) => {
    setOutlines(v);
    document.body.classList.toggle('bc-outlines-on', v);
    try { localStorage.setItem('bc-outlines', v ? '1' : '0'); } catch {}
  };

  // 选中高亮样式（v0.4.4）：橙色光晕闪烁（默认·最醒目）/ 蓝色细线（原始）
  const [selStyle, setSelStyle] = useState<'glow' | 'plain'>(() => readSelHighlight());
  // v0.4.6：窄屏抽屉方位（竖屏专属）
  const [drawerSide, setDrawerSide] = useDrawerSide();
  const changeSelStyle = (v: 'glow' | 'plain') => {
    setSelStyle(v);
    writeSelHighlight(v);
  };

  // 自动保存（默认关）+ 撤销历史阈值 —— 都走 config.json（userData.writeAppConfig）
  const [autoSaveOn, setAutoSaveOn] = useState<boolean>(false);
  const [autoSaveSec, setAutoSaveSec] = useState<number>(300);
  const [undoLimit, setUndoLimit] = useState<number>(100);
  useEffect(() => {
    window.bc.getAppConfig().then((cfg) => {
      setAutoSaveOn(cfg.autoSaveOn === true);
      if (typeof cfg.autoSaveSec === 'number') setAutoSaveSec(cfg.autoSaveSec);
      if (typeof cfg.undoHistoryLimit === 'number') setUndoLimit(cfg.undoHistoryLimit);
    }).catch(() => {});
  }, []);
  const changeAutoSave = (on: boolean, sec: number) => {
    setAutoSaveOn(on);
    setAutoSaveSec(sec);
    void window.bc.setAppConfig({ autoSaveOn: on, autoSaveSec: sec });
  };
  const changeUndoLimit = (n: number) => {
    setUndoLimit(n);
    void window.bc.setAppConfig({ undoHistoryLimit: n });
  };

  // 元素面板模式
  const [elemLabelMode, setElemLabelMode] = useState<'both' | 'zh' | 'tag'>(() => {
    try { return (localStorage.getItem('bc-elem-label-mode') as any) || 'both'; } catch { return 'both'; }
  });
  const changeElemLabelMode = (m: 'both' | 'zh' | 'tag') => {
    setElemLabelMode(m);
    try { localStorage.setItem('bc-elem-label-mode', m); } catch {}
  };

  // 画布左上角技巧提示开关（画布浮层通过 bc:canvas-tips-changed 事件实时响应）
  const [canvasTips, setCanvasTips] = useState<boolean>(() => {
    try { return localStorage.getItem(TIPS_KEY) !== '0'; } catch { return true; }
  });
  const toggleCanvasTips = (v: boolean) => {
    setCanvasTips(v);
    setTipsEnabled(v);
  };

  // 深色模式状态
  const [darkMode, setDarkMode] = useState<'auto' | 'dark' | 'light'>(() => {    try {
      const m = localStorage.getItem('bc-dm:mode');
      return m === 'dark' || m === 'light' ? m : 'auto';
    } catch { return 'auto'; }
  });
  const changeDarkMode = (m: 'auto' | 'dark' | 'light') => {
    setDarkMode(m);
    try { localStorage.setItem('bc-dm:mode', m); } catch {}
    window.dispatchEvent(new CustomEvent('bc:plugins-changed'));
  };

  // 自动备份自定义配置
  const [backupInterval, setBackupInterval] = useState<number>(60000);
  const [maxSnapshots, setMaxSnapshots] = useState<number>(15);
  const [autoCleanCache, setAutoCleanCache] = useState<boolean>(false);
  const [autoCleanOrphans, setAutoCleanOrphans] = useState<boolean>(true);
  const [autoCleanTemp, setAutoCleanTemp] = useState<boolean>(true);

  useEffect(() => {
    window.bc.getAppConfig().then((cfg) => {
      if (typeof cfg.autoBackupInterval === 'number') setBackupInterval(cfg.autoBackupInterval);
      if (typeof cfg.maxSnapshots === 'number') setMaxSnapshots(cfg.maxSnapshots);
      setAutoCleanCache(!!cfg.autoCleanCacheOnStartup);
      setAutoCleanOrphans(cfg.autoCleanOrphansOnStartup !== false);
      setAutoCleanTemp(cfg.autoCleanTempOnStartup !== false);
    });
    window.bc.getDataPaths().then((p) => setPaths(p));
  }, []);

  const changeBackupInterval = (ms: number) => {
    setBackupInterval(ms);
    window.bc.setAppConfig({ autoBackupInterval: ms });
  };

  const changeMaxSnapshots = (num: number) => {
    setMaxSnapshots(num);
    window.bc.setAppConfig({ maxSnapshots: num });
  };

  const toggleAutoCleanCache = (v: boolean) => {
    setAutoCleanCache(v);
    window.bc.setAppConfig({ autoCleanCacheOnStartup: v });
  };

  const toggleAutoCleanOrphans = (v: boolean) => {
    setAutoCleanOrphans(v);
    window.bc.setAppConfig({ autoCleanOrphansOnStartup: v });
  };

  const toggleAutoCleanTemp = (v: boolean) => {
    setAutoCleanTemp(v);
    window.bc.setAppConfig({ autoCleanTempOnStartup: v });
  };

  // 工具栏管理（独立组件 ToolbarManagerSection，见文件末尾）
  const resetToolbar = useToolbar((s) => s.reset);

  // 「快捷助手属性是否显示到下方 CSS 列表」—— v0.4.4 起为全局统一开关
  // （与属性面板内的小开关是同一个，localStorage + 事件双向同步）
  const [helperInCss, setHelperInCss] = useState<boolean>(() => {
    try { return localStorage.getItem('bc-helper-in-css-global') !== '0'; } catch { return true; }
  });
  useEffect(() => {
    const sync = () => {
      try { setHelperInCss(localStorage.getItem('bc-helper-in-css-global') !== '0'); } catch { /* ignore */ }
    };
    window.addEventListener('bc:helper-in-css-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('bc:helper-in-css-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  const changeHelperInCss = (v: boolean) => {
    setHelperInCss(v);
    try { localStorage.setItem('bc-helper-in-css-global', v ? '1' : '0'); } catch { /* ignore */ }
    window.dispatchEvent(new CustomEvent('bc:helper-in-css-changed'));
  };

  const qc = scene.quickCss ?? {};

  // v0.4.6：导航分三块（用户："手机端设置分三块（电脑设置 / 通用设置 / 竖屏设置）"）。
  // 分组不只是竖屏好看：它同时回答了"这一项为什么在这儿"——
  // 「电脑设置」里的项只在并排/桌面形态有意义，「竖屏设置」里的是手机专属开关。
  const NAV_GROUPS: Array<{ title: string; items: Array<{ id: SettingsSection; label: string; desc: string; svg: IconName }> }> = [
    {
      title: '通用设置',
      items: [
        { id: 'personalization', label: '个性化与外观', svg: 'palette', desc: '深浅主题、同类高亮、技巧提示' },
        { id: 'canvas', label: '画布默认', svg: 'pageReset', desc: '新画布的默认行为：白边清零、标题段距重置' },
        // v0.4.7 第 8 批：全局素材管理（底部面板里是"边做边用"，这里是"我的素材仓库"）
        { id: 'assets', label: '素材库', svg: 'image', desc: '导入、预览、删除全局素材' },
        /**
         * 「存储与自动备份」是**桌面端专属**的（v0.4.7 第 8 批修）。
         *
         * 用户原话：「网页版的占用部分为空的时候，显示的是电脑桌面端的页面但是什么都没有」。
         * 真因：网页版把这一项也列进了导航，点进去是桌面端那套「运行缓存 / 占用明细 /
         * 自动备份策略 / 便携 data 目录」，而浏览器宿主里这些接口全返回空（没有 data 目录、
         * 没有 Chromium 缓存可清），于是就成了一张什么都没有的桌面页面。
         * 网页版的数据管理在「网页版数据」那一节，这里直接不列（不是禁用，是不出现）。
         */
        ...(isWeb
          ? [{ id: 'webdata' as SettingsSection, label: '网页版数据', svg: 'database' as IconName, desc: '存在哪、会不会丢、备份与清空' }]
          : [
            { id: 'storage' as SettingsSection, label: '存储与自动备份', svg: 'database' as IconName, desc: '备份周期、快照数量、便携 data/ 目录' },
            { id: 'extensions' as SettingsSection, label: '扩展与插件中心', svg: 'puzzle' as IconName, desc: '管理、启停、导入插件与模板资源包' }
          ]),
        { id: 'about', label: '关于与系统', svg: 'info', desc: '版本号、开源协议与技术栈' }
      ]
    },
    {
      title: '电脑设置',
      items: [
        { id: 'editor', label: '编辑器与画布', svg: 'sliders', desc: '布局模式、画布默认宽度、继承机制' },
        { id: 'toolbar', label: '工具栏管理', svg: 'tool', desc: '每个按钮的停靠区与顺序自由编排' }
      ]
    },
    {
      title: '竖屏设置',
      items: [
        { id: 'portrait', label: '竖屏与触摸', svg: 'phone', desc: '操作栏、长按判定、图层面板、多页横条' }
      ]
    }
  ];
  const NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);
  /**
   * 按形态过滤分组（v0.4.6 第 46 批）。
   *
   * 用户原话：「设置分成三个内容：通用设置（竖屏，横屏都有的设置项，通用），
   *   横屏设置项（横屏才有，竖屏不显示），竖屏设置项（同理）。按需显示。」
   * 现在竖屏看不到「电脑设置」（布局模式 / 工具栏编排这些在 412px 里既没法用、
   * 又正是"文字被压成一列单字"的来源），宽屏也看不到「竖屏设置」。
   */
  /**
   * 按形态过滤分组（v0.4.6 第 46 批）。
   *
   * 用户原话：「设置分成三个内容：通用设置（竖屏，横屏都有的设置项，通用），
   *   横屏设置项（横屏才有，竖屏不显示），竖屏设置项（同理）。按需显示。」
   * 现在竖屏看不到「电脑设置」（布局模式 / 工具栏编排这些在 412px 里既没法用、
   * 又正是"文字被压成一列单字"的来源），宽屏也看不到「竖屏设置」。
   *
   * v0.4.7 第 47 批追加：「第二层菜单的排列不可在设置中修改，以及竖屏设置里面
   *   不可以修改下方菜单的排布」。竖屏第二条栏是**固定九个按钮**（PortraitToolbar），
   * 桌面那套排序/停靠/分组根本不参与渲染 —— 把入口摆在这里只会让人改了没反应。
   * 所以「工具栏管理」在竖屏下一并隐藏（它本来就在「电脑设置」组里，这里是显式双保险）。
   */
  const HIDDEN_IN_STACK = new Set<SettingsSection>(['toolbar', 'editor']);
  const visibleGroups = NAV_GROUPS
    .filter((g) => (stacked ? g.title !== '电脑设置' : g.title !== '竖屏设置'))
    .map((g) => ({ ...g, items: stacked ? g.items.filter((it) => !HIDDEN_IN_STACK.has(it.id)) : g.items }))
    .filter((g) => g.items.length > 0);
  // 形态切换后当前详情页可能已经被隐藏 → 退回第一项，避免停在一个"列表里没有"的页面
  const activeVisible = visibleGroups.some((g) => g.items.some((it) => it.id === active));

  return (
    <div className="fluent-settings-page" data-level={stacked ? (section ? 'detail' : 'list') : 'split'}>
      {/* 宽屏：左侧 Fluent 导航栏常驻。
          竖屏：导航整条不渲染 —— 改成"一级 = 分类列表页，二级 = 具体设置页"（用户要求），
          页面内也不再放「返回编辑器」，回退交给下方第一条栏。 */}
      {!stacked && (
      <div className="fluent-sidebar">
        <div className="fluent-sidebar-top">
          <button className="fluent-back-btn" onClick={props.onBack} title="返回画布编辑器">
            <Icon name="chevronLeft" size={13} /> 返回编辑器
          </button>
          <div className="fluent-app-brand">
            <img className="fluent-brand-logo" src={logoUrl} alt="BlockCanvas" />
            <span className="fluent-brand-text">BlockCanvas 设置</span>
          </div>
        </div>

        <div className="fluent-nav-list">
          {visibleGroups.map((g) => (
            <div className="fluent-nav-group" key={g.title}>
              <div className="fluent-nav-group-title">{g.title}</div>
              {g.items.map((item) => (
                <button
                  key={item.id}
                  className={"fluent-nav-item" + (active === item.id ? " active" : "")}
                  onClick={() => chooseSection(item.id)}
                >
                  <span className="fluent-nav-icon"><Icon name={item.svg} /></span>
                  <div className="fluent-nav-meta">
                    <span className="fluent-nav-title">{item.label}</span>
                    <span className="fluent-nav-desc">{item.desc}</span>
                  </div>
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      )}

      {/* 竖屏一级：分类列表（点一张卡片进具体设置页） */}
      {stacked && (!section || !activeVisible) && (
        <div className="set-list">
          <div className="set-list-head">
            <div className="set-list-brand">
              <img className="fluent-brand-logo" src={logoUrl} alt="BlockCanvas" />
              <span>设置</span>
            </div>
          </div>
          {visibleGroups.map((g) => (
            <div className="set-list-group" key={g.title}>
              <div className="set-list-group-title">{g.title}</div>
              {g.items.map((item) => (
                <button key={item.id} className="set-list-card" onClick={() => chooseSection(item.id)}>
                  <span className="set-list-icon"><Icon name={item.svg} size={18} /></span>
                  <span className="set-list-meta">
                    <span className="set-list-title">{item.label}</span>
                    <span className="set-list-desc">{item.desc}</span>
                  </span>
                  <Icon name="chevronRight" size={14} />
                </button>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* 内容区：宽屏一直在；竖屏只在"进了某一项"之后出现 */}
      {(!stacked || (section && activeVisible)) && (
      <div className="fluent-content">
        {stacked ? (
          <div className="set-detail-head">
            <span className="set-detail-icon"><Icon name={NAV_ITEMS.find((n) => n.id === active)?.svg ?? 'sliders'} size={18} /></span>
            <span className="set-detail-text">
              <span className="set-detail-title">{NAV_ITEMS.find((n) => n.id === active)?.label}</span>
              <span className="set-detail-desc">{NAV_ITEMS.find((n) => n.id === active)?.desc}</span>
            </span>
          </div>
        ) : (
          <div className="fluent-content-header">
            <div className="fluent-breadcrumb">
              <span>设置</span>
              <span className="fluent-slash">/</span>
              <span className="fluent-current">{NAV_ITEMS.find((n) => n.id === active)?.label}</span>
            </div>
            <h2 className="fluent-page-title">{NAV_ITEMS.find((n) => n.id === active)?.label}</h2>
          </div>
        )}

        {/* v0.4.4：分区切换不再瞬变 —— key 变化重挂载 + 轻量入场动画（bcSwapIn） */}
        <div className="fluent-cards-container" key={active}>
          {/* ——— 0. 竖屏与触摸（v0.4.6 新增，三条都真的生效）——— */}
          {active === 'portrait' && (
            <>
              <div className="fluent-group-title">底部操作栏</div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="sliders" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">显示第二条操作栏</div>
                  <div className="fluent-card-desc">屏幕最下面第一条是撤销/会话/入口；第二条固定放 9 个工具按钮（操作、设备、更多、预览、轮廓、体检、导出 HTML、全部项目、导出元素模板），放不下可左右滑。关掉它画布就多 48px 高。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={ptPrefs.bar2}
                      onChange={(e) => setPortraitPrefs({ bar2: e.target.checked })}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              <div className="fluent-group-title">触摸手感</div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="hand" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">长按判定时长</div>
                  <div className="fluent-card-desc">在画布上按住多久算"长按选中"。短一点更跟手，长一点更不容易手滑误选。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={String(ptPrefs.holdMs)}
                    onChange={(e) => setPortraitPrefs({ holdMs: Number(e.target.value) })}
                  >
                    <option value="300">300 毫秒（灵敏）</option>
                    <option value="420">420 毫秒（默认）</option>
                    <option value="600">600 毫秒（防误触）</option>
                  </Select>
                </div>
              </div>

              <div className="fluent-group-title">图层面板</div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="rows" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">面板高度</div>
                  <div className="fluent-card-desc">竖屏的图层结构从屏幕下方升起，这块给它多高。越高看得越多，留给自己看画布的地方越少。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={String(ptPrefs.sheetVh)}
                    onChange={(e) => setPortraitPrefs({ sheetVh: Number(e.target.value) })}
                  >
                    <option value="35">35%（多看画布）</option>
                    <option value="42">42%（默认）</option>
                    <option value="55">55%（多看层级）</option>
                  </Select>
                </div>
              </div>

              {/* v0.4.7 第 17 批：用户「多页工程的切换全部放到会话，保持画布整洁统一」
                  → 顶部横条改成开关且默认关；关掉之后页面的看/切/增删都在「会话」页里做。 */}
              <div className="fluent-group-title">多页项目</div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="layers" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">在画布上方显示多页横条</div>
                  <div className="fluent-card-desc">打开后，多页项目在画布上方有一条能切页、双击改名、增删页面的横条。关掉（默认）则画布上只留内容，页面的切换与增删都进「会话」页——一个多页项目在那里是一张大卡片，里面每页一张小卡。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={ptPrefs.pageBar}
                      onChange={(e) => setPortraitPrefs({ pageBar: e.target.checked })}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              {/* v0.4.7 第 17 批：三个板块按钮原本竖着贴在抽屉左边（58px 一条，还吃掉内容宽），
                  用户要挪到下方；上方/下方给个开关。 */}
              <div className="fluent-group-title">板块切换按钮</div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="grid" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">元素 / 模板 / 素材 按钮放在</div>
                  <div className="fluent-card-desc">手机上这三个按钮是一条横排的切换栏，固定在面板的边上、不随内容滚动。默认在下方，单手拇指够得着；放到上方则贴住屏幕顶。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={ptPrefs.panelSide}
                    onChange={(e) => setPortraitPrefs({ panelSide: e.target.value === 'top' ? 'top' : 'bottom' })}
                  >
                    <option value="bottom">屏幕下方（默认）</option>
                    <option value="top">屏幕上方</option>
                  </Select>
                </div>
              </div>
            </>
          )}

          {/* ——— 1. 个性化与外观 ——— */}
          {active === 'personalization' && (
            <>
              <div className="fluent-group-title">主题与界面色彩</div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="moon" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">深浅颜色模式 (Theme Mode)</div>
                  <div className="fluent-card-desc">自动跟随 Windows 操作系统明暗，或手动指定浅色/深色主题。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={darkMode}
                    onChange={(e) => changeDarkMode(e.target.value as any)}
                  >
                    <option value="auto">自动跟随系统 (推荐)</option>
                    <option value="dark">常驻深色模式 (Dark)</option>
                    <option value="light">常驻浅色模式 (Light)</option>
                  </Select>
                </div>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="outline" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">画布同类元素彩色轮廓描边 (Outlines)</div>
                  <div className="fluent-card-desc">为相同类名与选择器的元素赋予专属配色描边，直观一眼看清区块归属。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={outlines}
                      onChange={(e) => toggleOutlines(e.target.checked)}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="sparkle" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">选中元素的高亮样式</div>
                  <div className="fluent-card-desc">
                    点选元素后画布上的"选中框"用哪种画法：
                    <b>橙色光晕 + 呼吸闪烁</b>（默认，复杂页面里也一眼可见）或
                    <b>蓝色细线</b>（v0.4.4 之前的原始样式，安静无动效）。
                  </div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={selStyle}
                    onChange={(e) => changeSelStyle(e.target.value as 'glow' | 'plain')}
                    title="切换画布选中框的样式"
                  >
                    <option value="glow">橙色光晕 + 闪烁（醒目）</option>
                    <option value="plain">蓝色细线（原始）</option>
                  </Select>
                </div>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="sparkle" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">画布左上角技巧提示 (Tips)</div>
                  <div className="fluent-card-desc">
                    在画布左上角每 30 秒轮播一条编辑器使用小技巧（共 <b>{TIPS.length}</b> 条）。
                    在画布上点一下提示条可立即换下一条，点它右侧的 × 也能快速关闭。熟悉软件后可以在这里永久关掉，让画布更干净。
                  </div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={canvasTips}
                      onChange={(e) => toggleCanvasTips(e.target.checked)}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              {/* v0.4.7 第 15 批：用户要的「顶部菜单触发方式」开关（默认悬停，可改点击） */}
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="menu" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">顶部菜单的触发方式</div>
                  <div className="fluent-card-desc">
                    悬停：鼠标停在「文件 / 编辑 / 视图…」上就展开，移到隔壁立刻切换（默认，速度最快）。
                    点击：点一下才展开，不点不弹 —— 适合菜单栏就在画布上沿、容易误触的时候。
                    两种方式都能用键盘操作（←/→ 切换、↓ 展开、Esc 收起）。
                  </div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={menuTrigger}
                    onChange={(e) => setMenuTrigger(e.target.value === 'click' ? 'click' : 'hover')}
                  >
                    <option value="hover">悬停展开 (推荐)</option>
                    <option value="click">点击展开</option>
                  </Select>
                </div>
              </div>

              {/* v0.4.7 第 13 批：用户明确要的开关 —— 开了以后页面上的文字怎么拖都选不中 */}
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="hand" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">页面文字不可被选中</div>
                  <div className="fluent-card-desc">
                    开启后，画布与预览里的文字用鼠标拖选、双击选词都选不中（像原生应用里的界面文字）。
                    改名框、数值输入框这些要打字的地方不受影响；导入导出与编辑功能都不变。
                    这个开关只影响你这台机器的操作习惯，不写进工程文件。
                  </div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={noTextSelect}
                      onChange={(e) => setNoTextSelect(e.target.checked)}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>
            </>
          )}

          {/* ——— 1b. 画布默认（v0.4.7 第 5 批：从"个性化"里搬出来统一管理） ——— */}
          {active === 'canvas' && (
            <>
              <div className="fluent-group-title">新建画布的默认设置</div>
              <div className="fluent-hint">
                这里的开关只影响「以后新建的画布」（以及下面那颗「应用到当前标签页」按钮）。
                每个工程自己的值仍然在右侧「页面」面板里，互不干扰 —— 也就是说
                某个工程临时关掉不会改到别的工程。
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="pageReset" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">去掉浏览器默认白边 (body margin reset)</div>
                  <div className="fluent-card-desc">浏览器默认给页面四周留 8px 白边。开启后画布与导出都贴边展示。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={canvasDefs.resetMargin}
                      onChange={(e) => setCanvasDefs(writeCanvasDefaults({ resetMargin: e.target.checked }))}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="headingReset" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">重置标题/段落默认外边距 (CSS Reset)</div>
                  <div className="fluent-card-desc">把 h1~h6、段落、列表自带的浏览器原始间距清零，还原真实网站排版。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={canvasDefs.resetHeadingMargin}
                      onChange={(e) => setCanvasDefs(writeCanvasDefaults({ resetHeadingMargin: e.target.checked }))}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              <div className="fluent-group-title">立即生效</div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="sparkle" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">把上面两项应用到当前标签页</div>
                  <div className="fluent-card-desc">
                    不想等下一个新画布？点一下这里，直接把**当前打开着的这个标签页**的这两项设成上面的值
                    （可 Ctrl + Z 撤回）。其它标签页、以及每个工程页面里单独调过的其它设置都不受影响。
                  </div>
                  {/* v0.4.7 第 6 批：以前点完没有任何反馈（用户："现在按了没有任何提问"），
                      这里给一条会自己消失的结果行，说明"改了哪两样、改成了什么"。 */}
                  {applyMsg && (
                    <div className="fluent-card-desc" data-applied="1" style={{ color: 'var(--accent)', fontWeight: 600 }}>
                      {applyMsg}
                    </div>
                  )}
                </div>
                <div className="fluent-card-ctrl">
                  <button
                    type="button"
                    className="fluent-action-btn"
                    disabled={!scene.root}
                    onClick={() => {
                      beginStyleEdit();
                      setQuickCss({
                        resetMargin: canvasDefs.resetMargin ? '1' : '',
                        resetHeadingMargin: canvasDefs.resetHeadingMargin ? '1' : ''
                      });
                      endStyleEdit();
                      const parts = [
                        canvasDefs.resetMargin ? '白边已清零' : '白边恢复默认',
                        canvasDefs.resetHeadingMargin ? '标题段距已重置' : '标题段距恢复默认'
                      ];
                      setApplyMsg(`✓ 已应用到当前标签页：${parts.join('、')}（可 Ctrl + Z 撤回）`);
                      window.setTimeout(() => setApplyMsg(''), 4000);
                    }}
                  >
                    应用到当前标签页
                  </button>
                </div>
              </div>

              <div className="fluent-hint">
                当前画布的两项实际状态：白边 {qc.resetMargin === '1' ? '已清零' : '仍保留'} ·
                标题段距 {qc.resetHeadingMargin === '1' ? '已重置' : '仍保留'}。
              </div>
            </>
          )}

          {/* ——— 1c. 素材库（v0.4.7 第 8 批：全局素材管理） ——— */}
          {active === 'assets' && <GlobalAssetsSection />}

          {/* ——— 2. 编辑器与画布 ——— */}
          {active === 'editor' && (
            <>
              <InspectorCustomSettings />
              {/* v0.4.6（R6-9）：竖屏验收 —— 把窗口一键设成手机尺寸。
                  用户提到"电脑完全支持屏幕竖屏"，竖屏显示器就是现成的手机验收台；
                  但手动把窗口拖到 412×915 很难精确，所以给三个真机尺寸的按钮。 */}
              <div className="fluent-group-title fluent-area-head" data-area="portrait">竖屏 · 手机尺寸验收（仅窗口状态）</div>
              {/* v0.4.6（用户："这个仅限窗口状态可以用要说明一下"） */}
              <div className="fluent-group-note">
                只改<strong>窗口大小</strong>（窗口状态），不动画布内容与断点；竖屏显示器可以当现成的手机验收台。
              </div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="phone" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">一键切换到手机窗口尺寸 (Portrait Acceptance)</div>
                  <div className="fluent-card-desc">
                    窗口小于 900px 时，编辑器外壳会自动换成<b>窄屏形态</b>：左右面板改抽屉，
                    画布占满。用真机尺寸看一眼，比在宽屏上想象准确得多。
                  </div>
                </div>
                <div className="fluent-card-ctrl portrait-accept-ctrl">
                  <button className="fluent-btn" onClick={() => void window.bc.setAcceptanceSize('android')} title="412 × 915（Pixel 7 / 多数安卓）">
                    安卓 412×915
                  </button>
                  <button className="fluent-btn" onClick={() => void window.bc.setAcceptanceSize('iphone')} title="390 × 844（iPhone 14/15）">
                    iPhone 390×844
                  </button>
                  <button className="fluent-btn" onClick={() => void window.bc.setAcceptanceSize('compact')} title="360 × 800（国产安卓偏窄档，最容易挤爆）">
                    窄档 360×800
                  </button>
                  <button className="fluent-btn is-ghost" onClick={() => void window.bc.setAcceptanceSize('reset')} title="恢复 1280 × 800 编辑尺寸">
                    恢复编辑尺寸
                  </button>
                </div>
              </div>

              {/* v0.4.6：抽屉方位 —— 竖屏专属的访问性项（左手/右手、单手拇指） */}
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="layout" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">抽屉方位（竖屏）</div>
                  <div className="fluent-card-desc">
                    窄屏/竖屏时两个抽屉从哪一侧滑出。宽屏（≥900px）下左右面板是并排的，不受影响。
                  </div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={drawerSide}
                    onChange={(e) => setDrawerSide(e.target.value as never)}
                  >
                    {DRAWER_SIDE_LABELS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="fluent-group-title fluent-area-head" data-area="landscape">横屏 · 工作区排版布局</div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="layout" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">工作区布局方式 (Workspace Layout)</div>
                  <div className="fluent-card-desc">选择元素面板与画布的相对摆放位置（底部横向背包 / 左侧传统列栏）。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={layout}
                    onChange={(e) => onLayoutChange(e.target.value as any)}
                  >
                    <option value="bottom">底部横栏模式 (默认 · 画布最大化)</option>
                    <option value="left">左侧坚排模式 (传统侧边栏)</option>
                  </Select>
                </div>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="responsive" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">画布默认基准宽度 (Canvas Width)</div>
                  <div className="fluent-card-desc">自适应铺满当前窗口，或指定固定断点（桌面 1440px / 平板 768px / 手机 375px）。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={canvasWidth}
                    onChange={(e) => onCanvasWidthChange(e.target.value)}
                  >
                    <option value="auto">自适应窗口 (随编辑区伸缩)</option>
                    <option value="1440px">桌面电脑 (1440px)</option>
                    <option value="768px">平板设备 (768px)</option>
                    <option value="375px">移动手机 (375px)</option>
                  </Select>
                </div>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="save" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">自动保存（默认关闭）</div>
                  <div className="fluent-card-desc">
                    面向<b>写入次数有限</b>的场景（如 U 盘 / 部分固态盘）：默认<b>绝不自动写盘</b>，
                    保存只看 Ctrl+S（第一次保存会弹位置选择框）。开启后相当于每隔一段时间自动按一次
                    Ctrl+S —— <b>只对已保存过、且有实际修改的工程生效</b>；完全没有更改就不写盘。
                    与历史快照备份无关。
                  </div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={String(autoSaveSec)}
                    onChange={(e) => changeAutoSave(autoSaveOn, Number(e.target.value))}
                    title="自动保存间隔"
                  >
                    <option value="60">每 1 分钟</option>
                    <option value="120">每 2 分钟</option>
                    <option value="300">每 5 分钟</option>
                    <option value="600">每 10 分钟</option>
                    <option value="1800">每 30 分钟</option>
                  </Select>
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={autoSaveOn}
                      onChange={(e) => changeAutoSave(e.target.checked, autoSaveSec)}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="undo" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">撤销历史随工程保存（Ctrl+Z / Ctrl+Y）</div>
                  <div className="fluent-card-desc">
                    保存工程时把最近的操作历史一起写进 .bcproj —— 下次打开还能继续撤销 / 重做，
                    不会一关就清零。条数越多文件越大：默认 100 步；设为 0 = 不保存历史（文件最小）。
                  </div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={String(undoLimit)}
                    onChange={(e) => changeUndoLimit(Number(e.target.value))}
                    title="随工程保存的撤销历史条数"
                  >
                    <option value="0">不保存历史</option>
                    <option value="25">最近 25 步</option>
                    <option value="50">最近 50 步</option>
                    <option value="100">最近 100 步（默认）</option>
                    <option value="200">最近 200 步</option>
                  </Select>
                </div>
              </div>

              <div className="fluent-group-title fluent-area-head" data-area="common">公共 · 插入与构建习惯</div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="wand" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">快捷助手属性显示到下方 CSS 列表（全局）</div>
                  <div className="fluent-card-desc">
                    开启后，快捷助手（布局 / 文字渐变）生成的属性会同步出现在右侧面板下方的「CSS 样式属性」列表里。
                    <b>这是全局开关，对所有元素生效</b>（不是每个元素单独记录）；关闭只是不显示，样式依然生效。
                  </div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={helperInCss}
                      onChange={(e) => changeHelperInCss(e.target.checked)}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="bolt" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">同级样式智能继承 (Auto Inherit)</div>
                  <div className="fluent-card-desc">在已有子元素的容器内插入新元素时，自动套用同级已有的选择器与样式。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={autoInherit}
                      onChange={(e) => setAutoInherit(e.target.checked)}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              {/* v0.4.4：新增元素自动定位（滚到可视区 + 橙色闪烁） */}
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="target" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">新增元素自动定位</div>
                  <div className="fluent-card-desc">插入元素后自动滚动画布到它所在位置，并用橙色边框闪两下，方便立刻调整。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={autoLocateNew}
                      onChange={(e) => changeAutoLocateNew(e.target.checked)}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="tag" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">元素按钮标签展示模式</div>
                  <div className="fluent-card-desc">控制元素面板中按钮的文字表现形式。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={elemLabelMode}
                    onChange={(e) => changeElemLabelMode(e.target.value as any)}
                  >
                    <option value="both">中文名称 + HTML 代码标签 (推荐)</option>
                    <option value="zh">仅中文友好名称</option>
                    <option value="tag">仅英文 HTML 代码标签 (&lt;div&gt;)</option>
                  </Select>
                </div>
              </div>
            </>
          )}

          {/* ——— 3. 存储与自动备份 + 更新 ——— */}
          {active === 'storage' && (
            <>
              {/* 分组 1：运行缓存与自动清洁 */}
              <div className="fluent-group-title">
                <span>运行缓存与自动清洁</span>
                <HelpButton
                  title="什么是运行缓存？"
                  content={'【运行缓存与自动清洁说明】：\n\n· 运行缓存：Chromium 渲染引擎、V8 脚本编译及 GPU 生成的临时文件。清理缓存完全不会影响你的项目工程和设计数据！\n· 自动清洁：开启后，每次打开软件会自动清除临时缓存与孤立快照，保持软件轻盈敏捷。'}
                />
              </div>

              {/* 卡片 1：一键清理运行缓存 */}
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="broom" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">一键清理运行缓存与临时文件</div>
                  <div className="fluent-card-desc">
                    当前可清理: <b style={{ color: 'var(--accent)', fontFamily: 'Consolas' }}>{breakdown ? formatBytes(breakdown.categories.filter((c) => c.cleanable).reduce((a, c) => a + c.bytes, 0)) : (storageStats ? formatBytes(storageStats.cacheSize) : '扫描中…')}</b>（只清可再生成的临时文件，不碰项目工程与界面设置）
                  </div>
                </div>
                <div className="fluent-card-ctrl" style={{ display: 'flex', gap: 6, flexShrink: 0, alignSelf: 'center' }}>
                  <button className="btn-secondary btn-mini" onClick={refreshStorageStats} title="重新扫描大小">
                    <Icon name="refresh" size={13} /> 刷新
                  </button>
                  <button
                    className="btn-primary btn-mini"
                    disabled={cleaningCache}
                    onClick={handleClearCache}
                  >
                    {cleaningCache ? '清理中…' : '一键立即清理'}
                  </button>
                </div>
              </div>

              {/* 卡片 2：启动时自动清理临时文件 */}
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="broom" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">启动时自动清理临时文件 (Auto Clean Temp)</div>
                  <div className="fluent-card-desc">
                    每次启动自动回收程序留在系统 Temp 里的文件（浏览器预览页、更新脚本工作目录）。
                    关闭后这些文件会一直留着，需要你自己去系统临时目录删。
                  </div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={autoCleanTemp}
                      onChange={(e) => toggleAutoCleanTemp(e.target.checked)}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              {/* 卡片 3：启动时自动清理缓存 */}
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="bolt" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">启动时自动清理临时缓存 (Auto Clean Cache)</div>
                  <div className="fluent-card-desc">开启后每次启动程序会自动清空渲染与编译缓存，保持轻盈无冗余。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={autoCleanCache}
                      onChange={(e) => toggleAutoCleanCache(e.target.checked)}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              {/* 卡片 4：启动时自动清理孤立快照 */}
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="trash" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">启动时自动清理孤立残留快照 (Auto Clean Orphans)</div>
                  <div className="fluent-card-desc">
                    {storageStats && storageStats.orphanBackupsCount > 0 ? (
                      <span style={{ color: '#d97706' }}>检测到 <b>{storageStats.orphanBackupsCount}</b> 处已删除项目残留快照。开启后启动时自动粉碎。</span>
                    ) : (
                      '自动扫描已在外部删除的项目遗留历史快照并自动清理，保持备份目录整洁。'
                    )}
                  </div>
                </div>
                <div className="fluent-card-ctrl" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {storageStats && storageStats.orphanBackupsCount > 0 && (
                    <button className="btn-mini btn-danger" onClick={handleClearOrphanBackups}>
                      立即清理
                    </button>
                  )}
                  <label className="fluent-switch">
                    <input
                      type="checkbox"
                      checked={autoCleanOrphans}
                      onChange={(e) => toggleAutoCleanOrphans(e.target.checked)}
                    />
                    <span className="fluent-slider" />
                  </label>
                </div>
              </div>

              {/* 分组 2：存储占用明细（分类互斥、可加和） */}
              <div className="fluent-group-title">
                <span>存储占用明细</span>
                <HelpButton
                  title="这些分类是什么？"
                  content={'【占用明细说明】：\n\n· 每一类都是「互斥」的，加起来正好等于总占用（不会出现"对不上账"）。\n· 标了「可清理」的三类只包含可再生成的临时文件，清掉不会丢任何数据。\n· 「界面偏好与会话」「项目工程文件」「历史快照」「扩展」属于你的数据，只能自己手动删。'}
                />
              </div>

              <div className="fluent-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div className="fluent-card-icon"><Icon name="folder" /></div>
                    <div>
                      <div className="fluent-card-title">存储总览</div>
                      <div className="fluent-card-desc" style={{ fontFamily: 'Consolas', fontSize: 11 }}>
                        {breakdown?.dataRoot || paths?.dataRoot || '正在获取…'}
                      </div>
                    </div>
                  </div>
                  <div className="fluent-card-ctrl">
                    <button className="btn-secondary btn-mini" onClick={() => window.bc.openDataPath('data')}>
                      打开 data 目录
                    </button>
                  </div>
                </div>

                {/* 明细行：标签 / 说明 / 大小 / 清理按钮 */}
                <div className="bc-storage-list">
                  {(breakdown?.categories ?? []).map((c) => (
                    <div key={c.id} className={'bc-storage-row' + (c.cleanable ? ' is-cleanable' : '')} data-storage-cat={c.id}>
                      <div className="bc-storage-main">
                        <span className="bc-storage-name">{c.label}</span>
                        <span className="bc-storage-hint">{c.hint}</span>
                      </div>
                      <span className="bc-storage-size" style={{ color: c.cleanable ? 'var(--accent)' : 'var(--text)' }}>
                        {formatBytes(c.bytes)}
                      </span>
                      {c.cleanable ? (
                        <button
                          className="btn-secondary btn-mini bc-storage-btn"
                          disabled={cleaningId === c.id || c.bytes === 0}
                          onClick={() => handleClearCategory(c.id, c.label)}
                          title={`清理「${c.label}」`}
                        >
                          {cleaningId === c.id ? '清理中…' : '清理'}
                        </button>
                      ) : (
                        <span className="bc-storage-keep" title="这是你的数据，只能手动删除">保留</span>
                      )}
                    </div>
                  ))}
                  {!breakdown && <div className="hint" style={{ padding: 12 }}>正在扫描占用…</div>}
                </div>

                {/* 合计：data/ + 系统 Temp（我们自己的文件） */}
                <div className="bc-storage-total">
                  <span>
                    data/ 目录 <b>{formatBytes(breakdown?.dataTotal ?? 0)}</b>
                    <span className="bc-storage-plus">+</span>
                    系统 Temp 遗留 <b>{formatBytes(breakdown?.systemTempBytes ?? 0)}</b>
                  </span>
                  <span>
                    合计 <b style={{ color: 'var(--accent)' }}>{formatBytes(breakdown?.grandTotal ?? storageStats?.totalSize ?? 0)}</b>
                  </span>
                </div>
              </div>

              {/* 分组 3：自动备份策略 */}
              <div className="fluent-group-title">
                <span>自动备份与快照策略</span>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="clock" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">自动备份时间间隔 (Auto Backup Interval)</div>
                  <div className="fluent-card-desc">系统在后台自动为你创建备份快照的频率周期。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={backupInterval}
                    onChange={(e) => changeBackupInterval(Number(e.target.value))}
                  >
                    <option value={30000}>每 30 秒 (高频防丢)</option>
                    <option value={60000}>每 1 分钟 (默认推荐)</option>
                    <option value={180000}>每 3 分钟</option>
                    <option value={300000}>每 5 分钟</option>
                    <option value={600000}>每 10 分钟</option>
                    <option value={0}>关闭自动备份</option>
                  </Select>
                </div>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="package" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">历史快照最大保留数量 (Max Snapshots)</div>
                  <div className="fluent-card-desc">每个项目专属保留的历史版本上限，超出后自动轮转覆盖最旧版本。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <Select
                    className="fluent-select"
                    value={maxSnapshots}
                    onChange={(e) => changeMaxSnapshots(Number(e.target.value))}
                  >
                    <option value={5}>最多 5 份</option>
                    <option value={10}>最多 10 份</option>
                    <option value={15}>最多 15 份 (默认)</option>
                    <option value={30}>最多 30 份</option>
                    <option value={50}>最多 50 份 (大量历史)</option>
                  </Select>
                </div>
              </div>

              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="globe" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">本地全部项目与备份中心</div>
                  <div className="fluent-card-desc">查看全部 .bcproj 项目工程，或按项目载入历史快照。</div>
                </div>
                <div className="fluent-card-ctrl">
                  <button className="btn-primary btn-mini" onClick={onOpenWebManager}>
                    打开项目与备份列表
                  </button>
                </div>
              </div>

              {/* 分组 4：整站备份（v0.4.7 第 7 批）—— 一个 .bcbak 装下整个数据区 */}
              <div className="fluent-group-title">
                <span>整站备份（.bcbak）</span>
                <HelpButton
                  title="整站备份是什么？"
                  content={
                    '【整站备份说明】：\n\n' +
                    '· 一个 .bcbak 文件里装的是你的全部工程、应用配置与界面偏好，相当于把整个数据区打包带走。\n' +
                    '· 默认不带历史快照（快照体积通常是工程本体的好几倍），需要时打开开关再导出。\n' +
                    '· 缓存、日志、临时文件不进备份 —— 它们都能再生成。\n' +
                    '· 网页版用的是同一种格式，两边可以互相导入。'
                  }
                />
              </div>
              <BackupPanel variant="export" />

              {/* v0.4.7 第 13 批：导入从"设置页内联"改成全局弹窗，这里只留一个入口 */}
              <div className="fluent-card backup-card backup-import-entry">
                <div className="fluent-card-icon"><Icon name="importFolder" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">导入整站备份（.bcbak）</div>
                  <div className="fluent-card-desc">
                    在弹窗里先看清单、再选冲突处理方式，最后才真正写入。双击 .bcbak 文件也会直接打开这个弹窗。
                  </div>
                </div>
                <div className="fluent-card-ctrl">
                  <button
                    type="button"
                    className="fluent-action-btn"
                    onClick={() => window.dispatchEvent(new CustomEvent('bc:open-backup-import'))}
                  >打开导入弹窗…</button>
                </div>
              </div>

              {/* 分组 5：文件关联（v0.4.7 第 13 批）
                  便携版没有安装器 → 关联不能靠打包配置，必须程序自己写 HKCU。 */}
              <div className="fluent-group-title">
                <span>文件关联</span>
                <HelpButton
                  title="为什么要手动关联？"
                  content={
                    '【文件关联说明】：\n\n' +
                    '· 本程序是绿色便携版（解压即用、不写系统目录），没有安装过程，所以系统不会自动把 .bcproj / .bcbak 交给它。\n' +
                    '· 点下面的按钮会把这两种文件关联到你现在运行的这份 exe（只写当前用户，不需要管理员权限）。\n' +
                    '· 关联后：双击 .bcproj 直接进会话标签、双击 .bcbak 直接弹「导入整站备份」。\n' +
                    '· 把程序挪到别的目录后要重新关联一次（关联记的是绝对路径）。'
                  }
                />
              </div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="file" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">
                    {assoc && assoc.isOurs ? '已关联到本程序' : '把 .bcproj / .bcbak 交给 BlockCanvas 打开'}
                  </div>
                  <div className="fluent-card-desc">
                    {assoc && !assoc.supported
                      ? (assoc.note || '当前平台不需要这套注册表。')
                      : assoc && assoc.isOurs
                        ? `双击这两种文件会直接打开本程序。当前指向：${assoc.exePath}`
                        : assoc && (assoc.bcprojCommand || assoc.bcbakCommand)
                          ? `现在打开这两种文件的是另一个程序：${assoc.bcprojCommand || assoc.bcbakCommand}。点右边可改回由本程序打开。`
                          : assoc
                            ? '双击 .bcproj / .bcbak 目前不会打开本程序（系统还不知道该用谁）。'
                            : '正在读取当前关联状态…'}
                  </div>
                </div>
                <div className="fluent-card-ctrl" style={{ gap: 8 }}>
                  {assoc?.supported && !assoc.isOurs && (
                    <button type="button" className="btn-primary btn-mini" onClick={() => void registerAssoc()}>
                      关联到本程序
                    </button>
                  )}
                  {assoc?.supported && assoc.isOurs && (
                    <button type="button" className="btn-secondary btn-mini" onClick={() => void unregisterAssoc()}>
                      取消关联
                    </button>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ——— 3b. 自动更新（紧接存储区块内） ——— */}
          {active === 'storage' && (
            <>
              <div className="fluent-group-title" style={{ marginTop: 16 }}>自动更新</div>
              <div className="fluent-card">
                <div className="fluent-card-icon"><Icon name="refresh" /></div>
                <div className="fluent-card-info">
                  <div className="fluent-card-title">更新中心</div>
                  <div className="fluent-card-desc">
                    连接 GitHub Releases（含预发布版）检查最新版本；下载走 gh-proxy 镜像加速，
                    自动替换程序文件并完整保留 data/ 数据。
                    <br /><span style={{ color: '#c62828', fontWeight: 600 }}>注意：请确保后台关闭 Watt Toolkit（原 Clash Verge），否则镜像无法使用。</span>
                  </div>
                </div>
                <div className="fluent-card-ctrl">
                  <button className="btn-primary btn-mini" onClick={() => onOpenUpdateCenter?.()}>
                    打开更新中心
                  </button>
                </div>
              </div>
            </>
          )}

          {/* ——— 4. 工具栏管理（v0.4.3 重写：真实样式预览 + 拖拽排序 + 独立开关） ——— */}
          {active === 'toolbar' && <ToolbarManagerSection
            resetToolbar={resetToolbar}
          />}

          {/* ——— 5. 扩展与插件 (完全内嵌) ——— */}
          {active === 'extensions' && (
            <EmbeddedExtensionsSection onOpenDir={() => window.bc.openExtensionsDir()} />
          )}

          {/* ——— 5b. 网页版数据（仅浏览器宿主） ——— */}
          {active === 'webdata' && isWeb && (
            <WebDataSection />
          )}

          {/* ——— 6. 关于与系统 ——— */}
          {active === 'about' && (
            <>
              <div className="fluent-group-title">软件信息</div>
              <div className="fluent-about-box">
                <div className="fluent-about-hero">
                  <img className="fluent-hero-logo" src={logoUrl} alt="BlockCanvas" />
                  <div className="fluent-hero-text">
                    <div className="fluent-hero-title">BlockCanvas 积木画布</div>
                    <div className="fluent-hero-ver">版本 {appVersion || '…'}</div>
                  </div>
                </div>

                <p className="fluent-about-p">
                  专为零基础用户打造的现代化可视化网页工厂。底层基于纯净 CSS 选择器引擎与响应式流式布局架构，产物为手写级极简 HTML + CSS 代码。
                </p>

                <div className="fluent-tech-tags">
                  <span className="fluent-tech-tag">纯便携 data/ 架构</span>
                  <span className="fluent-tech-tag">Electron 33</span>
                  <span className="fluent-tech-tag">React 18</span>
                  <span className="fluent-tech-tag">TypeScript</span>
                  <span className="fluent-tech-tag">Zustand</span>
                  <span className="fluent-tech-tag">AGPL-3.0</span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      )}
    </div>
  );
}

// ============ 内嵌扩展与插件管理组件 ============
function EmbeddedExtensionsSection(props: { onOpenDir: () => void }) {
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);
  const [makeForm, setMakeForm] = useState({ name: '', id: '', version: '1.0.0', author: '', description: '' });

  const rescan = () => {
    setScan(null);
    window.bc.scanExtensions().then(setScan);
  };
  useEffect(() => { rescan(); }, []);

  const toggleExpand = (id: string) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  const run = async (label: string, fn: () => Promise<{ ok: boolean; error?: string; canceled?: boolean; path?: string }>) => {
    try {
      const r = await fn();
      if (r.ok) {
        if (r.path) void appAlert(label + '成功：' + r.path, label + '成功');
      } else if (!r.canceled) {
        void appAlert(label + '失败：' + (r.error ?? '未知错误'), label + '失败');
      }
      rescan();
      return r.ok;
    } catch (e) {
      void appAlert(label + '异常：' + (e as Error).message, label + '异常');
      return false;
    }
  };

  const pluginsChanged = () => window.dispatchEvent(new CustomEvent('bc:plugins-changed'));

  const onToggleEnabled = async (kind: 'plugins' | 'resources', id: string, enabled: boolean) => {
    const ok = await run(enabled ? '启用' : '禁用', () => window.bc.setExtensionEnabled(kind, id, enabled));
    if (kind === 'plugins' && ok) pluginsChanged();
  };

  const onDelete = async (kind: 'plugins' | 'resources', id: string) => {
    const okDel = await appConfirm({
      title: '删除扩展',
      body: `确定要删除扩展「${id}」吗？`,
      okText: '删除',
      danger: true
    });
    if (okDel) {
      const ok = await run('删除', () => window.bc.deleteExtension(kind, id));
      if (kind === 'plugins' && ok) pluginsChanged();
    }
  };

  const onCreatePackage = async () => {
    if (!makeForm.name.trim()) { void appAlert('请填写资源包名称', '缺少名称'); return; }
    const r = await window.bc.createResourcePackage({ ...makeForm, id: makeForm.id || undefined });
    if (r.ok) {
      void appAlert('已生成资源包结构：\n' + (r.path ?? ''), '生成成功');
      setCreating(false);
      setMakeForm({ name: '', id: '', version: '1.0.0', author: '', description: '' });
      rescan();
    } else {
      void appAlert('生成失败：' + (r.error ?? '未知错误'), '生成失败');
    }
  };

  return (
    <>
      <div className="fluent-group-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>扩展管理动作</span>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn-secondary btn-mini" onClick={props.onOpenDir}><Icon name="external" size={14} /> 打开扩展文件夹</button>
          <button className="btn-secondary btn-mini" onClick={rescan}><Icon name="refresh" size={14} /> 重新扫描</button>
        </div>
      </div>

      <div className="fluent-card fluent-ext-toolbar-card">
        <div className="fluent-ext-btn-grid">
          <button className="fluent-ext-action-btn" onClick={() => run('导入模板包', () => window.bc.importExtensionFolder('resources'))}>
            <span className="action-icon"><Icon name="importFolder" /></span>
            <div className="action-texts">
              <span className="action-title">导入模板包文件夹</span>
              <span className="action-sub">包含 manifest.json 的目录</span>
            </div>
          </button>

          <button className="fluent-ext-action-btn" onClick={() => run('导入模板包 ZIP', () => window.bc.importExtensionZip('resources'))}>
            <span className="action-icon"><Icon name="importZip" /></span>
            <div className="action-texts">
              <span className="action-title">导入模板包 ZIP</span>
              <span className="action-sub">解包导入模板资源</span>
            </div>
          </button>

          <button className="fluent-ext-action-btn" onClick={() => run('导入插件', () => window.bc.importExtensionFolder('plugins'))}>
            <span className="action-icon"><Icon name="plug" /></span>
            <div className="action-texts">
              <span className="action-title">导入插件文件夹</span>
              <span className="action-sub">包含入口代码的插件目录</span>
            </div>
          </button>

          <button className="fluent-ext-action-btn" onClick={() => run('导入插件 ZIP', () => window.bc.importExtensionZip('plugins'))}>
            <span className="action-icon"><Icon name="importZip" /></span>
            <div className="action-texts">
              <span className="action-title">导入插件 ZIP</span>
              <span className="action-sub">自动安装并加载插件</span>
            </div>
          </button>

          <button className="fluent-ext-action-btn" onClick={() => setCreating(!creating)}>
            <span className="action-icon"><Icon name="plus" /></span>
            <div className="action-texts">
              <span className="action-title">{creating ? '取消骨架生成' : '新建模板包结构'}</span>
              <span className="action-sub">在 data/extensions 快速生成骨架</span>
            </div>
          </button>
        </div>

        {creating && (
          <div className="ext-make-box" style={{ padding: '12px 0 0', borderTop: '1px solid var(--border)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input
                className="fluent-select"
                placeholder="资源包名称 (如：酷炫卡片包)"
                value={makeForm.name}
                onChange={(e) => setMakeForm({ ...makeForm, name: e.target.value })}
              />
              <input
                className="fluent-select"
                placeholder="目录 ID (留空自动按拼音/英文)"
                value={makeForm.id}
                onChange={(e) => setMakeForm({ ...makeForm, id: e.target.value })}
              />
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <button className="btn-primary btn-mini" onClick={onCreatePackage}>立即在 data/extensions/ 创建结构</button>
            </div>
          </div>
        )}
      </div>

      {/* 资源包列表 */}
      <div className="fluent-group-title">模板资源包 ({scan?.resources.length || 0})</div>
      {scan?.resources.map((r) => (
        <div key={r.id} className={"fluent-ext-card" + (!r.enabled ? " is-disabled" : "")}>
          <div className="fluent-ext-main">
            <span className="fluent-ext-icon"><Icon name="folder" /></span>
            <div className="fluent-ext-text">
              <div className="fluent-ext-name-row">
                <span className="fluent-ext-name">{r.name}</span>
                <span className="fluent-ext-tag">{r.id}</span>
                <span className="fluent-ext-ver">v{r.version || '1.0'}</span>
              </div>
              <div className="fluent-ext-desc">{r.description || '暂无描述'} · 包含 {r.templates.length} 个模板</div>
            </div>
            <div className="fluent-ext-actions">
              <button className="btn-secondary btn-mini" onClick={() => toggleExpand(r.id)}>
                {expanded[r.id] ? <>收起模板 <Icon name="chevronUp" size={13} /></> : <>查看 {r.templates.length} 个模板 <Icon name="chevronDown" size={13} /></>}
              </button>
              <label className="fluent-switch" title={r.enabled ? '已启用（点击禁用）' : '已禁用（点击启用）'}>
                <input
                  type="checkbox"
                  checked={r.enabled}
                  onChange={(e) => onToggleEnabled('resources', r.id, e.target.checked)}
                />
                <span className="fluent-slider" />
              </label>
              <button className="btn-mini wm-del-btn" onClick={() => onDelete('resources', r.id)} title="从扩展库删除">
                删除
              </button>
            </div>
          </div>

          {expanded[r.id] && (
            <Collapse open={!!expanded[r.id]}>
              <div className="fluent-ext-sublist">
                {r.templates.map((t) => (
                  <div key={t.id} className="fluent-ext-subitem">
                    <span className="fluent-ext-subname"><Icon name="file" size={13} /> {t.name}</span>
                    <span className="fluent-ext-subdesc">{t.description || ''}</span>
                  </div>
                ))}
              </div>
            </Collapse>
          )}
        </div>
      ))}

      {/* 插件列表 */}
      <div className="fluent-group-title">功能插件 ({scan?.plugins.length || 0})</div>
      {scan?.plugins.map((p) => (
        <div key={p.id} className={"fluent-ext-card" + (!p.enabled ? " is-disabled" : "")}>
          <div className="fluent-ext-main">
            <span className="fluent-ext-icon"><Icon name="plug" /></span>
            <div className="fluent-ext-text">
              <div className="fluent-ext-name-row">
                <span className="fluent-ext-name">{p.name}</span>
                <span className="fluent-ext-tag">{p.id}</span>
                <span className="fluent-ext-ver">v{p.version || '1.0'}</span>
              </div>
              <div className="fluent-ext-desc">{p.description || '暂无描述'}</div>
            </div>
            <div className="fluent-ext-actions">
              <label className="fluent-switch" title={p.enabled ? '已启用（点击禁用）' : '已禁用（点击启用）'}>
                <input
                  type="checkbox"
                  checked={p.enabled}
                  onChange={(e) => onToggleEnabled('plugins', p.id, e.target.checked)}
                />
                <span className="fluent-slider" />
              </label>
              <button className="btn-mini wm-del-btn" onClick={() => onDelete('plugins', p.id)} title="从扩展库删除">
                删除
              </button>
            </div>
          </div>
        </div>
      ))}
    </>
  );
}

// ============ 工具栏管理（v0.4.4 · 全按钮自由池） ============
// 预览 = 一条真实样式的工具栏（主区 + 右侧区），chips 可直接拖拽排序；
// 列表 = 每个按钮一行（拖拽手柄 + 名称 + 停靠三段开关：主区 / 右侧 / 更多）。
// 「更多」= 不直接显示，点工具栏右端「⋯」可用 —— 任何按钮（含编辑操作、设备切换、
// 缩放、体检、设置）都能收进去。数据与主程序共用 toolbarStore，改完立即生效。

type TbDrag = { id: string } | null;

const DOCK_LABEL: Record<ToolbarDock, string> = { main: '主区', right: '右侧', more: '更多' };
const DOCK_HINT: Record<ToolbarDock, string> = {
  main: '显示在工具栏主区（可滚动）',
  right: '固定在工具栏右端',
  more: '收进「⋯更多」，不占工具栏位置'
};

/** 取按钮展示名（label 可能是动态函数） */
function tbName(it: ToolbarItem): string {
  return typeof it.label === 'function' ? it.label() : (it.label ?? it.id);
}

/**
 * 「＋ 插入按钮」选择器（v0.4.4）
 * ----------------------------------------------------------------------------
 * 停在目标区域（主区 / 右侧 / ⋯更多）右端的 ＋ 打开：列出"当前不在这个区域"的
 * 全部按钮，点一条即把它插到这个区域末尾。
 * 插件按钮也走这里 —— 插件自己再也不能把自己直接塞到工具栏上（见 lib/pluginHost.ts）。
 */
function InsertPicker(props: {
  area: ToolbarDock;
  candidates: ToolbarItem[];
  groupOf: (id: string) => string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const { area, candidates, groupOf, onPick, onClose } = props;
  const [q, setQ] = useState('');
  const kw = q.trim().toLowerCase();
  const list = kw
    ? candidates.filter((it) => tbName(it).toLowerCase().includes(kw) || it.id.toLowerCase().includes(kw))
    : candidates;

  return (
    <div className="tbman-picker" onClick={(e) => e.stopPropagation()}>
      <div className="tbman-picker-head">
        <span className="tbman-picker-title">插入到「{DOCK_LABEL[area]}」</span>
        <input
          className="tbman-picker-search"
          value={q}
          autoFocus
          spellCheck={false}
          placeholder="搜索按钮名…"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
        />
        <button className="tbman-picker-x" onClick={onClose} title="收起（Esc）">×</button>
      </div>
      <div className="tbman-picker-list">
        {list.length === 0 && (
          <span className="tbman-empty">
            {candidates.length === 0 ? '没有可插入的按钮 —— 这个区域已经放满全部按钮了。' : '没有匹配「' + q + '」的按钮。'}
          </span>
        )}
        {list.map((it) => (
          <button
            key={it.id}
            className="tbman-picker-item"
            title={it.title || `插入「${tbName(it)}」到${DOCK_LABEL[area]}`}
            onClick={() => onPick(it.id)}
          >
            {it.icon && <span className="tbman-picker-ico">{it.icon}</span>}
            <span className="tbman-picker-name">{tbName(it)}</span>
            {it.id.startsWith('plg.') && <span className="tbman-tag">插件</span>}
            <span className="tbman-picker-where">{groupOf(it.id) || '未分组'}</span>
            <span className="tbman-picker-plus">＋</span>
          </button>
        ))}
      </div>
      <div className="tbman-picker-foot">点一下就插到「{DOCK_LABEL[area]}」末尾；插入后可直接在上面的预览里拖动调顺序。</div>
    </div>
  );
}

function ToolbarManagerSection(props: { resetToolbar: () => void }) {
  const { resetToolbar } = props;
  const items = useToolbar((s) => s.items);
  const docks = useToolbar((s) => s.docks);
  const userOrder = useToolbar((s) => s.order);
  const groups = useToolbar((s) => s.groups);
  const setOrder = useToolbar((s) => s.setOrder);
  const setDock = useToolbar((s) => s.setDock);
  const addGroup = useToolbar((s) => s.addGroup);
  const removeGroup = useToolbar((s) => s.removeGroup);
  const renameGroup = useToolbar((s) => s.renameGroup);
  const setGroupDock = useToolbar((s) => s.setGroupDock);
  const addToGroup = useToolbar((s) => s.addToGroup);
  const removeFromGroup = useToolbar((s) => s.removeFromGroup);

  // 全局顺序（用户排序优先，其余按注册 order 兜底）
  const ordered = getSortedItems(items, userOrder);
  // v0.4.2：组内成员的停靠跟随「组」（组移到右侧，成员一起走）
  const placeOf = (it: ToolbarItem): ToolbarDock => {
    const g = groupOfItem(it.id, groups);
    return g ? g.dock : dockOf(it, docks);
  };
  const mainRows = ordered.filter((it) => placeOf(it) === 'main');
  const rightRows = ordered.filter((it) => placeOf(it) === 'right');
  const moreRows = ordered.filter((it) => placeOf(it) === 'more');
  // 还没被收进任何组的按钮（供「加入按钮…」下拉选择）
  const ungrouped = ordered.filter((it) => !groupOfItem(it.id, groups));

  // —— 「＋ 插入按钮」：往某个区域（主区 / 右侧 / 更多）里插一个按钮 ——
  const [insertArea, setInsertArea] = useState<ToolbarDock | null>(null);
  // 点别处 / Esc 收起选择器
  useEffect(() => {
    if (!insertArea) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (t && t.closest('.tbman-picker')) return;
      if (t && t.closest('.tbman-insert-btn')) return;
      setInsertArea(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setInsertArea(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [insertArea]);

  /**
   * 把某按钮插到目标区域末尾。
   * ⚠ 组内成员的停靠跟随「组」，所以必须先移出组，否则 setDock 完全不生效
   *   —— 这就是"插件按钮 / 组内按钮改不动停靠区"的根因。
   */
  const insertInto = (id: string, area: ToolbarDock) => {
    if (groupOfItem(id, groups)) removeFromGroup(id);
    setDock(id, area);
    const seq = ordered.map((it) => it.id).filter((x) => x !== id);
    const placeWith = (it: ToolbarItem): ToolbarDock => {
      if (it.id === id) return area;
      const g = groupOfItem(it.id, groups);
      return g ? g.dock : dockOf(it, docks);
    };
    let at = -1;
    seq.forEach((x, i) => {
      const it = items.find((m) => m.id === x);
      if (it && placeWith(it) === area) at = i;
    });
    seq.splice(at + 1, 0, id);
    setOrder(seq);
  };

  const whereOf = (id: string): string => {
    const g = groupOfItem(id, groups);
    if (g) return '组·' + g.label;
    const it = items.find((m) => m.id === id);
    return it ? DOCK_LABEL[dockOf(it, docks)] : '未知';
  };

  /** 某个区域右端的「＋ 插入按钮」+ 展开后的选择器 */
  const renderInsertRow = (area: ToolbarDock) => (
    <>
      <div className="tbman-preview-head">
        <span className="tbman-preview-label">
          {area === 'main'
            ? '主区（放不下时横向滚动，滚轮可直接左右滚）'
            : area === 'right'
              ? '右侧固定区（贴着工具栏右端，空间不够时同样可横向滚动）'
              : '「⋯ 更多」收纳（不占工具栏位置，点右端「⋯」才可见）'}
        </span>
        <button
          className={'tbman-insert-btn' + (insertArea === area ? ' is-open' : '')}
          onClick={() => setInsertArea(insertArea === area ? null : area)}
          title={`往「${DOCK_LABEL[area]}」插入一个按钮：会列出当前不在这个区域的全部按钮（含插件注册的）`}
        ><Icon name="plus" size={13} /> 插入按钮</button>
      </div>
      {insertArea === area && (
        <InsertPicker
          area={area}
          candidates={ordered.filter((it) => placeOf(it) !== area)}
          groupOf={whereOf}
          onPick={(id) => insertInto(id, area)}
          onClose={() => setInsertArea(null)}
        />
      )}
    </>
  );

  // —— 拖拽状态（列表行与预览 chips 共用同一套逻辑）——
  const [drag, setDrag] = useState<TbDrag>(null);
  const [dropAt, setDropAt] = useState<{ id: string; before: boolean } | null>(null);

  const commitReorder = (targetId: string, before: boolean) => {
    if (!drag || drag.id === targetId) return;
    const seq = ordered.map((it) => it.id);
    const from = seq.indexOf(drag.id);
    if (from < 0) return;
    seq.splice(from, 1);
    const to = seq.indexOf(targetId);
    if (to < 0) return;
    seq.splice(before ? to : to + 1, 0, drag.id);
    setOrder(seq);
  };

  const endDrag = () => { setDrag(null); setDropAt(null); };

  const rowDragProps = (id: string) => ({
    draggable: true,
    onDragStart: () => setDrag({ id }),
    onDragEnd: endDrag,
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      if (!drag || drag.id === id) return;
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const before = e.clientX < r.left + r.width / 2;
      setDropAt({ id, before });
    },
    onDragLeave: (e: React.DragEvent) => {
      if (dropAt?.id === id) setDropAt(null);
      e.preventDefault();
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      if (dropAt) commitReorder(dropAt.id, dropAt.before);
      endDrag();
    }
  });

  const chipClass = (id: string) =>
    'tbman-chip' + (drag?.id === id ? ' is-dragging' : '') + (dropAt?.id === id && dropAt.before ? ' is-drop-before' : '');

  const rowCls = (id: string) =>
    'tbman-row' + (drag?.id === id ? ' is-dragging' : '') +
    (dropAt?.id === id ? (dropAt.before ? ' is-drop-before' : ' is-drop-after') : '');

  const nameOf = (it: ToolbarItem) => (typeof it.label === 'function' ? it.label() : (it.label ?? it.id));

  // 预览区把「组」折叠成一个组 chip（组内工具不逐条铺开）
  const previewChips = (list: ToolbarItem[], side: 'main' | 'right' | 'more') => {
    const done = new Set<string>();
    const out: React.ReactNode[] = [];
    for (const it of list) {
      const g = groupOfItem(it.id, groups);
      if (!g) {
        out.push(
          <span
            key={it.id}
            className={chipClass(it.id) + (side === 'right' ? ' is-right' : '') + (side === 'more' ? ' is-more' : '')}
            {...(side === 'more' ? {} : rowDragProps(it.id))}
            title={side === 'more' ? '收在工具栏右端「⋯」里，点开才可见' : it.title}
          >
            {side !== 'more' && <span className="tbman-chip-grip"><Icon name="grip" size={12} /></span>}
            {nameOf(it)}
          </span>
        );
        continue;
      }
      if (done.has(g.id)) continue;
      done.add(g.id);
      const gi = resolveIconName(g.icon) ?? 'grid';
      out.push(
        <span
          key={g.id}
          className={'tbman-chip tbman-chip-group' + (g.dock === 'right' ? ' is-right' : '')}
          title={`工具组「${g.label}」· 悬浮展开 ${g.itemIds.length} 个工具：` + g.itemIds.map((id) => {
            const m = items.find((x) => x.id === id);
            return m ? nameOf(m) : id;
          }).join(' / ')}
        >
          <Icon name={gi} size={13} /> {g.label}
          <span className="tbman-chip-count">{g.itemIds.length}</span>
        </span>
      );
    }
    return out;
  };

  const renderRow = (it: ToolbarItem) => {
    const cur = dockOf(it, docks);
    const g = groupOfItem(it.id, groups);
    return (
      <div
        key={it.id}
        className={rowCls(it.id)}
        {...rowDragProps(it.id)}
        title="按住拖动可调整按钮的顺序（跨停靠区有效）"
      >
        <span className="tbman-grip"><Icon name="grip" size={13} /></span>
        <span className="tbman-name">{nameOf(it)}</span>
        {it.id.startsWith('plg.') && <span className="tbman-tag">插件</span>}
        {g ? (
          <>
            <span className="tbman-tag tbman-tag-group" title={`已收进工具组「${g.label}」`}><Icon name={resolveIconName(g.icon) ?? 'grid'} size={12} /> 组·{g.label}</span>
            <button className="btn-mini" onClick={() => removeFromGroup(it.id)} title="移出工具组，回到自身停靠区">移出组</button>
          </>
        ) : (
          <div className="tbman-dock" role="group" aria-label="停靠区">
            {(['main', 'right', 'more'] as ToolbarDock[]).map((d) => (
              <button
                key={d}
                className={'tbman-dock-btn' + (cur === d ? ' active' : '')}
                onClick={() => setDock(it.id, d)}
                title={DOCK_HINT[d]}
              >{DOCK_LABEL[d]}</button>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* ——— v0.4.2 二级工具组 ——— */}
      <div className="tbman-group-title">
        <span>工具组</span>
        <small>把多个按钮折叠成一个组按钮，鼠标悬浮即展开里面的工具</small>
      </div>
      <div className="fluent-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        {groups.length === 0 && (
          <span className="tbman-empty">还没有工具组。点下方「+ 新建工具组」创建，再把按钮加进去。</span>
        )}
        {groups.map((g) => (
          <div key={g.id} className="tbman-grp-row">
            <span className="tbman-grp-ico"><Icon name={resolveIconName(g.icon) ?? 'grid'} size={14} /></span>
            <input
              className="tbman-grp-name"
              value={g.label}
              spellCheck={false}
              onChange={(e) => renameGroup(g.id, e.target.value)}
              title="工具组名称（显示在组按钮上）"
            />
            <div className="tbman-dock" role="group" aria-label="工具组停靠区">
              {(['main', 'right'] as ToolbarGroupDock[]).map((d) => (
                <button
                  key={d}
                  className={'tbman-dock-btn' + (g.dock === d ? ' active' : '')}
                  onClick={() => setGroupDock(g.id, d)}
                  title={d === 'main' ? '工具组放在主区（可滚动）' : '工具组固定在工具栏右端'}
                >{DOCK_LABEL[d]}</button>
              ))}
            </div>
            <div className="tbman-grp-members">
              {g.itemIds.length === 0 && <span className="tbman-empty">空组 —— 从右侧「+ 加入按钮」添加</span>}
              {g.itemIds.map((id) => {
                const it = items.find((x) => x.id === id);
                return (
                  <span key={id} className="tbman-grp-chip">
                    {it ? nameOf(it) : id}
                    <button className="tbman-grp-chip-x" title="移出该按钮" onClick={() => removeFromGroup(id)}><Icon name="close" size={11} /></button>
                  </span>
                );
              })}
            </div>
            <Select
              className="tbman-grp-add"
              value=""
              onChange={(e) => { if (e.target.value) addToGroup(g.id, e.target.value); }}
              title="把一个按钮加入本组"
            >
              <option value="">＋ 加入按钮…</option>
              {ungrouped.map((it) => <option key={it.id} value={it.id}>{nameOf(it)}</option>)}
            </Select>
            <button className="btn-mini tbman-grp-del" onClick={() => removeGroup(g.id)} title="删除工具组（成员回到各自停靠区）">删除组</button>
          </div>
        ))}
        <div>
          <button className="btn-mini" onClick={() => addGroup('新工具组', 'main')} title="新建一个二级工具组">＋ 新建工具组</button>
        </div>
      </div>

      <div className="fluent-group-title">工具栏预览（与编辑器里的工具栏一致，可直接拖动调整顺序）</div>
      <div className="fluent-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        {renderInsertRow('main')}
        <div className="tbman-preview bc-hscroll">
          {mainRows.length === 0 && <span className="tbman-empty">主区没有按钮 —— 点右上「＋ 插入按钮」加一个</span>}
          {previewChips(mainRows, 'main')}
          <button className="tbman-chip-add" onClick={() => setInsertArea('main')} title="往主区末尾插入一个按钮">＋</button>
        </div>
        {renderInsertRow('right')}
        <div className="tbman-preview bc-hscroll">
          {rightRows.length === 0 && <span className="tbman-empty">右区没有按钮 —— 点右上「＋ 插入按钮」加一个</span>}
          {previewChips(rightRows, 'right')}
          <button className="tbman-chip-add" onClick={() => setInsertArea('right')} title="往右侧固定区末尾插入一个按钮">＋</button>
        </div>
        {renderInsertRow('more')}
        <div className="tbman-preview bc-hscroll">
          {moreRows.length === 0 && <span className="tbman-empty">没有隐藏的按钮</span>}
          {previewChips(moreRows, 'more')}
          <button className="tbman-chip-add" onClick={() => setInsertArea('more')} title="把一个按钮收进「⋯更多」">＋</button>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            虚线框 chip = 工具组（鼠标悬浮在组按钮上即展开组内工具）；灰色 chip = 收进「⋯更多」的按钮；
            插件注册的按钮默认就在这里，想放到工具栏上就点「＋ 插入按钮」。
          </span>
          <button
            className="btn-mini"
            onClick={async () => {
              const okReset = await appConfirm({
                title: '恢复默认布局',
                body: '确定要恢复默认布局吗？\n\n· 会清空全部「排序 / 停靠区 / 工具组」的自定义记忆；\n· 按钮回到出厂位置与分组（操作组、设备组），\n  收进「⋯更多」的按钮也会重新显示；\n· 此操作立即生效，且没有撤销。',
                okText: '恢复默认'
              });
              if (!okReset) return;
              resetToolbar();
            }}
            title="清除排序 / 停靠 / 分组记忆，恢复出厂布局（会二次确认）"
          >恢复默认布局</button>
        </div>
      </div>

      <div className="tbman-group-title">
        <span>全部按钮</span>
        <small>{ordered.length} 个 · 含插件注册的按钮</small>
      </div>
      <div className="fluent-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
        <div className="tbman-list">
          {ordered.length === 0 && <span className="tbman-empty">尚未注册（回到编辑器后自动出现）</span>}
          {ordered.map(renderRow)}
        </div>
      </div>
    </>
  );
}
