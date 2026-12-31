import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { Toolbar } from '@comp/Toolbar';
import { Icon } from '@comp/Icon';
import { ElementPanel } from '@comp/ElementPanel';
import { Canvas } from '@comp/Canvas';
import { CanvasOverlays } from '@comp/CanvasOverlays';
import { TouchAdjustButton } from '@comp/canvas/TouchAdjustButton';
import { ExportProgressOverlay } from '@comp/ExportProgressOverlay';
import { Inspector } from '@comp/Inspector';
import { LayerTree } from '@comp/LayerTree';
import { ErrorBoundary } from '@comp/ErrorBoundary';
import { ProjectsCenter } from '@comp/ProjectsCenter';
import { UpdateCenter } from '@comp/UpdateCenter';
import { Settings, type SettingsSection } from '@comp/Settings';
import { TableEditor } from '@comp/TableEditor';
import { ProjectTabBar } from '@comp/ProjectTabBar';
import { PageBar } from '@comp/PageBar';
import { AboutModal } from '@comp/About';
import { HelpCenter, type DocKey } from '@comp/HelpCenter';
import { ShortcutsModal } from '@comp/ShortcutsModal';
import { PositionSwitchHost } from '@lib/posSwitch';
import { useScene, findNode } from '@store/sceneStore';
import { useTabStore, isSnapshotTab } from '@store/tabStore';
import { pageCount } from '@shared/scenePages';
import { useUpdateBusy } from '@store/updateStore';
import { useTasks, subscribeTasks } from '@store/taskStore';
import { refreshPlugins } from '@lib/pluginHost';
import { withViewTransition } from '@lib/viewTransition';
import { useHorizontalWheel } from '@lib/hScroll';
import { DEVICE_LIST, widthToBreakpoint, type DeviceId } from '@lib/device';
import { tokensToRootCss } from '@lib/designTokens';
import { nextFrame, nextFrames } from '@lib/nextFrame';
import { applySelHighlightClass } from '@lib/selHighlight';
import { showToast, type ToastType } from '@lib/toast';
import { requestPropFocus } from '@lib/propFocus';
import { EmptyHome } from '@comp/EmptyHome';
import { TitleBar } from '@comp/TitleBar';
import { SnapshotInfoPanel } from '@comp/SnapshotBar';
import { LoadingScreen } from '@comp/LoadingScreen';
import { useLoadScreen } from '@store/loadStore';
import { useShellLayout } from '@lib/shellMode';
import { useInputMode, useTouchCapable, useActiveInput } from '@lib/inputMode';
import { useTouchCanvas } from '@lib/useTouchCanvas';
import { useAltMode, setAltMode } from '@lib/altMode';
import { PortraitBar1, PortraitBar2 } from '@comp/portrait/PortraitBars';
import type { PortraitContextAction } from '@comp/portrait/PortraitContextBar';
import { SessionsView } from '@comp/portrait/SessionsView';
import { PortraitLayers } from '@comp/portrait/PortraitLayers';
import { TabCloseGuard } from '@comp/TabCloseGuard';
import { ConfirmHost } from '@comp/ConfirmHost';
import { OverlayScrim } from '@comp/OverlayScrim';
import { BackupModal } from '@comp/BackupModal';
// v0.4.7 第 18 批：网站结构（页面与素材放进导出文件夹的哪里）+ 导出到文件夹
import { SiteExplorer } from '@comp/site/SiteExplorer';
import { EmbedDialog } from '@comp/EmbedDialog';
import { ImportHtmlDialog } from '@comp/ImportHtmlDialog';
import { scanAssetRefs } from '@comp/assets/useAssetLibrary';
import { retainProjectAsset } from '@lib/assetOps';
import { useEdgeSwipe } from '@lib/useEdgeSwipe';
import { useDrawerSide } from '@lib/drawerSide';
import { usePortraitPrefs } from '@lib/portraitPrefs';
import { usePanelLayout } from '@lib/panelLayout';
import { resetCanvasView } from '@lib/canvasView';
import { DrawerHandle } from '@comp/DrawerHandle';
// v0.4.6：抽屉把手已抽成 <DrawerHandle>（它自带长按调位置的三个状态），App 不再直接用 Icon

// BlockCanvas · 主界面
// - 顶部：Windows 11 记事本风格项目多标签栏 (ProjectTabBar)
// - 视图中枢：'editor' (画布编辑) | 'web-manager' (项目与网页管理库) | 'settings' (Fluent 偏好设置)
// - 会话自愈：启动自动从 data/session.json 恢复上次打开的所有标签页与草稿
// - 自动备份：根据用户设定时间间隔自动快照至 data/backups/

type RightTab = 'layers' | 'inspector';
const RIGHT_TAB_KEY = 'bc-right-tab';
const CANVAS_WIDTH_KEY = 'bc-canvas-width';
// 布局 key 现在归 lib/panelLayout.ts 管（面板自己要读，必须全局单例，否则两份 state 不同步）
const BOTTOM_HEIGHT_KEY = 'bc-bottom-height';
const RIGHT_WIDTH_KEY = 'bc-right-width';
const LEFT_WIDTH_KEY = 'bc-left-width';
const LEFT_WIDTH_DEFAULT = 230;
/**
 * 左侧元素面板最小宽度：160 → 190（v0.4.7 打磨批，用户「左侧菜单的最小宽度稍微加大，
 * 同时确保最小宽度的时候不会有内容溢出」）。190 是"元素两列按钮 + 中文标签"不换行挤断的下限，
 * 再窄就会出现按钮文字被压成两行 / 横向溢出（见 06 号分片末尾的 min-width:0 链）。
 */
const LEFT_WIDTH_MIN = 190;
const BOTTOM_HEIGHT_DEFAULT = 250;
const BOTTOM_HEIGHT_MIN = 175;
const RIGHT_WIDTH_DEFAULT = 456;
const RIGHT_WIDTH_MIN = 340;
/** 只读快照预览的右侧面板固定宽度（不写进持久化，退出后编辑器宽度原样恢复） */
const SNAPSHOT_PANE_WIDTH = 372;

export type AppView = 'home' | 'editor' | 'projects' | 'settings' | 'update' | 'table' | 'help' | 'sessions' | 'preview';

/**
 * 竖屏下整页切换走「右进右出」（View Transitions）的视图。
 *
 * 用户原话：「进入和退出动画应该是右侧进入，右侧退出的样式，不要单纯刷新一下。」
 * 后来追加：「所有别的页面都要修改一下」—— 所以除了两处有专属动画的页面，
 * 其余整页视图都归这一档：
 *   · editor：画布本身有平移/缩放那套，不能被通用滑屏顶掉；
 *   · sessions：有"画布缩小成缩略图"的专属转场。
 */
const SLIDE_VIEWS: ReadonlySet<string> = new Set<AppView>([
  'projects', 'settings', 'update', 'table', 'help', 'preview'
]);

export default function App() {
  // v0.4.2：全局「横向滚动区直接滚轮」桥接（容器加 .bc-hscroll 即生效）
  useHorizontalWheel();
  /**
   * v0.4.6（R6-7）：外壳断点。
   *
   * ⚠ 别和画布断点混了：`BREAKPOINTS`（768/480）是**被设计的那张网页**的断点，
   * 这个 `shell.layout` 是**编辑器自己的界面**在窄窗口下换形态（左右面板变抽屉）。
   * 以前窗口锁在 ≥960，所以"外壳窄屏"这件事根本不存在 —— 现在放开到 360。
   *
   * v0.4.6 拆轴：布局看宽度（split/stack），输入看设备能力（pointer/touch），
   * 两者不正交时 —— 1280px 的平板横放够宽但没有 Alt/悬停，窄窗桌面有鼠标却被塞触摸手势。
   */
  const shell = useShellLayout();
  const inputMode = useInputMode();
  /**
   * v0.4.8：这台机器有没有手指（与"首选输入方式""窗口宽度"都无关的第三个判断）。
   * 只用来决定"触摸手势 / 触摸手柄该不该在横屏下也出现"，不改布局、不改按钮尺寸。
   */
  const touchCap = useTouchCapable();
  /**
   * v0.4.8：此刻这次操作来自手指还是鼠标。与"机器有没有手指"分开 —— 触屏笔记本
   * 用鼠标时仍是 pointer，只有真的用手指（pointerType=touch/pen）才切成 touch。
   */
  const activeInput = useActiveInput();
  // 窄屏下的抽屉：'left' 元素面板 / 'right' 属性面板 / null 都收起
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null);
  /** v0.4.6 竖屏：下方图层面板（只能通过「属性」离开，见 PortraitLayers） */
  const [layerSheet, setLayerSheet] = useState(false);
  /** 竖屏设置项（显示第二条栏 / 长按时长 / 面板高度）—— 设置页改完立刻生效 */
  const ptPrefs = usePortraitPrefs();
  /** v0.4.6 竖屏：程序内预览的 HTML（交给全屏 iframe，第一条栏留返回） */
  const [previewHtml, setPreviewHtml] = useState<string>('');

  // 窄屏切回宽屏时把抽屉收掉（否则回到宽屏还挂着一个半透明遮罩）
  useEffect(() => {
    if (shell.layout === 'split' && drawer !== null) setDrawer(null);
  }, [shell.layout, drawer]);
  // 切回宽屏时把下方图层面板也收掉（宽屏的图层在右侧面板里，不叠一块浮层）
  useEffect(() => {
    if (shell.layout === 'split' && layerSheet) setLayerSheet(false);
  }, [shell.layout, layerSheet]);
  // 竖屏右侧抽屉只显示属性（图层在下方那块面板里）→ 进来先把它拨回属性
  useEffect(() => {
    if (shell.layout === 'stack') setRightTabRaw('inspector');
  }, [shell.layout]);
  // 程序内预览：工具栏在竖屏下发这个事件（宽屏仍走系统浏览器）
  useEffect(() => {
    const onPreview = (e: Event) => {
      const html = (e as CustomEvent<{ html?: string }>).detail?.html;
      if (!html) return;
      setPreviewHtml(html);
      switchView('preview');
    };
    window.addEventListener('bc:inapp-preview', onPreview);
    return () => window.removeEventListener('bc:inapp-preview', onPreview);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 「新建页面」统一入口：第一条栏的加号、会话页底部的按钮都发这个事件
  useEffect(() => {
    const onNew = () => { void requestNewPage(); };
    window.addEventListener('bc:new-page', onNew);
    return () => window.removeEventListener('bc:new-page', onNew);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * v0.4.7 · 竖屏标签页策略（用户原话）：
   *   「竖屏没有多标签页的管理，横屏切换到竖屏就保留当前的页面，别的标签关闭。」
   *
   * 所以切到窄屏壳（<900px，含手机竖屏与窄窗口）时只保留当前标签：
   *   · **干净的**（isDirty === false）直接关 —— 工程文件本来就在磁盘上，关掉不丢东西；
   *   · **有未保存修改的保留下来** —— 为了"看起来符合规则"而静默丢用户的活，这条红线不碰。
   *     这种残留标签在竖屏下只能通过工具条切回去，属于安全兜底。
   * 关掉的数量走一条轻提示，避免"我的标签怎么自己没了"。
   */
  useEffect(() => {
    if (shell.layout !== 'stack') return;
    const { tabs, activeTabId, closeTab } = useTabStore.getState();
    if (tabs.length <= 1) return;
    const closable = tabs.filter((t) => t.id !== activeTabId && !t.isDirty);
    if (closable.length === 0) return;
    closable.forEach((t) => closeTab(t.id));
    showToast(`竖屏只保留当前页面，已关闭 ${closable.length} 个其它标签`, 'info' as ToastType);
  }, [shell.layout]);
  // v0.4.6：窄屏抽屉的边缘滑动手势（往内滑打开 / 往边缘滑关闭，含方向判定与打断）
  useEdgeSwipe({
    enabled: shell.layout === 'stack',
    drawer,
    setDrawer,
    paneWidth: () => Math.round(window.innerWidth * 0.86)
  });
  // v0.4.6：抽屉方位（左右分布 / 反向 / 都收一边）—— 只影响窄屏外壳
  const [drawerSide] = useDrawerSide();
  const [rightTab, setRightTabRaw] = usePersistentState<RightTab>(RIGHT_TAB_KEY, 'inspector');
  // v0.4.4：页签切换不再走 View Transition —— VT 的旧帧快照会让文字"停一会儿"。
  // 改为内容重挂载 + **方向性**滑入（v0.4.7 打磨批：用户说"图层切属性动画还是老旧的"，
  // 原来是一条向上平移 6px 的通用淡入，和真正的"左→右换页"对不上）。
  // 现在记录切换方向，复用属性面板内部那套 bcInspInFromRight/Left 关键帧（42 号分片的统一动效）。
  const [rightDir, setRightDir] = useState<1 | -1>(1);
  const setRightTab = (t: RightTab) => {
    if (t !== rightTab) setRightDir(t === 'inspector' ? 1 : -1);
    setRightTabRaw(t);
  };
  const [canvasWidth, setCanvasWidth] = usePersistentState<string>(CANVAS_WIDTH_KEY, 'auto');
  const [layout, setLayout] = usePanelLayout();
  /**
   * v0.4.7 第 14 批（用户："给左侧面板和底部面板的切换做一个动画，两者菜单布局之间的切换
   * 的动画都要做，不要只有单向有"）：两种布局的 grid 轨道条数不同，CSS 无法插值，
   * 所以切换时给三块区域挂一个短命的进场类（淡入 + 轻微位移），双向共用同一段。
   */
  const [layoutAnim, setLayoutAnim] = useState(false);
  const prevLayoutRef = useRef(layout);
  useEffect(() => {
    if (prevLayoutRef.current === layout) return;
    prevLayoutRef.current = layout;
    setLayoutAnim(true);
    const t = window.setTimeout(() => setLayoutAnim(false), 300);
    return () => window.clearTimeout(t);
  }, [layout]);
  const [bottomHeight, setBottomHeight] = usePersistentState<number>(BOTTOM_HEIGHT_KEY, BOTTOM_HEIGHT_DEFAULT);
  const [rightWidth, setRightWidth] = usePersistentState<number>(RIGHT_WIDTH_KEY, RIGHT_WIDTH_DEFAULT);
  const [leftWidth, setLeftWidth] = usePersistentState<number>(LEFT_WIDTH_KEY, LEFT_WIDTH_DEFAULT);
  const [zoom, setZoom] = useState(1);
  /* v0.4.6 竖屏：画布触屏手势层 —— 长按选中 / 长按加选 / 单指平移 / 双指缩放。
     v0.4.8 拆轴：挂载条件从"窗口窄"改成"窗口窄 **或** 这台机器有手指"，
     并且宽屏档只接 touch/pen（`touchOnly`），鼠标事件原样放过 —— 见 lib/useTouchCanvas.ts 顶部。
     ⚠ v0.4.6 第 46 批改：Alt 模式**不再关掉**手势层。以前"开了 Alt 就整个让位给桌面逻辑"，
     可触摸屏没有 hover —— 元素既选不上也拖不动。现在手势层照常：长按=单选（altMode 档位
     不允许加选）、单指=平移、双指=缩放；"改位置 / 改宽高"由画布上的触摸手柄显式触发。 */
  const altOn = useAltMode();
  /**
   * 触摸调整（= 触摸版 Alt）在宽屏下的自动收尾（v0.4.8，用户要求）：
   * 桌面本来就靠键盘上的 Alt 键；用户切回鼠标操作时，按钮消失、这个模式也跟着关。
   */
  useEffect(() => {
    // 宽屏下只要切到鼠标操作，就关掉"触摸调整"（它是对标键盘 Alt 的触摸模式）。
    // 竖屏仍保留原来的「更多 → Alt 模式」，不在这里收。
    if (shell.layout === 'split' && activeInput === 'pointer' && altOn) setAltMode(false);
  }, [shell.layout, activeInput, altOn]);
  useTouchCanvas({
    enabled: shell.layout === 'stack' || touchCap,
    touchOnly: shell.layout !== 'stack',
    zoom,
    onZoomChange: setZoom,
    altMode: altOn
  });
  /**
   * v0.4.6 第 43 批：竖屏「情境栏」（第三层菜单）要显示哪些按钮。
   *
   * 用户原话：「还有个第三层菜单，但不是一直放固定按钮的，需要时出现按钮，
   *   按钮从右到左依次出现，没有固定位置，先到的先排右边。
   *   选中元素时，二层菜单上面的第三层菜单显示一个按钮：取消选中。
   *   画布被缩放的时候（宽度被调整不算），显示按钮：还原大小。」
   *
   * 判定放在 App（这里是唯一知道"选中没""缩放没"的地方），
   * PortraitContextBar 只管怎么显示 —— 它不该知道这些业务概念。
   *
   * ⚠ 宽度变了不算"缩放"：用户明确说了「（宽度被调整不算）」，
   *   所以这里只看 zoom，不看 canvasWidth。
   */
  const selectedCount = useScene((s) => s.scene.selectedIds.length);
  /**
   * 画布里"选中了一段文字"的状态（v0.4.7）。
   *
   * 用户原话：「选中文字的时候，第三层菜单出现全选和取消选中。」
   * 就地编辑框里选区一变就发 `bc:text-sel`，这里只记一个布尔值，
   * 两个按钮通过事件回传给编辑框执行（App 不碰 textarea 的细节）。
   */
  const [textSel, setTextSel] = useState(false);
  useEffect(() => {
    const on = (e: Event) => setTextSel(Boolean((e as CustomEvent<{ selected?: boolean }>).detail?.selected));
    window.addEventListener('bc:text-sel', on);
    return () => window.removeEventListener('bc:text-sel', on);
  }, []);
  const ctxActions = useMemo<PortraitContextAction[]>(() => {
    const out: PortraitContextAction[] = [];
    // 「还原大小」先来（画布缩放比选中更早发生）→ 先到的排右边
    if (zoom !== 1) {
      out.push({
        key: 'reset-zoom',
        label: '还原大小',
        // 不只是把缩放拉回 100%：还要把画布"回正"（滚回左上、清掉手势残留位移），
        // 否则屏幕上看不到画布的顶部（用户：「有些在屏幕外面」）。
        onClick: () => resetCanvasView(setZoom)
      });
    }
    if (textSel) {
      // 选中文字时：全选 / 取消选中（针对**文字选区**，不是元素选区）
      out.push({
        key: 'text-select-all',
        label: '全选',
        onClick: () => window.dispatchEvent(new CustomEvent('bc:text-sel-all'))
      });
      out.push({
        key: 'clear-text-sel',
        label: '取消选中',
        onClick: () => window.dispatchEvent(new CustomEvent('bc:text-sel-clear'))
      });
    } else if (selectedCount > 0) {
      out.push({
        key: 'clear-selection',
        label: '取消选中',
        onClick: () => useScene.getState().selectElement(null)
      });
    }
    return out;
  }, [zoom, selectedCount, textSel]);
  const [view, setView] = useState<AppView>('editor');
  // 标签数（用于空页面判断）。⚠ 必须在组件顶部调用 —— 不能放进 JSX 的 view 分支里，
  // 否则切到"表格编辑器/设置"等视图时这个 hook 不执行，hooks 数量前后不一致，
  // React 直接抛 #300 把整个视图渲染崩掉（踩过一次，表格编辑器打不开就是它）。
  const tabCount = useTabStore((s) => s.tabs.length);
  /**
   * v0.4.6：新建页面动画（用户："原来的画布往左移动，右边进来一个新的"）。
   * 两段式：先让**旧画布**左移淡出 160ms，再 newTab()，再让**新画布**从右侧滑入 260ms。
   * 只在"真的多出一页"时播；切标签不播。宽屏同样播（这个动画在桌面也不难看）。
   */
  /**
   * v0.4.6 第 46 批：离开编辑器时，第二条操作栏不要"啪一下没了"。
   * 用户原话：「会话页面的进入和退出动画，下方的工具栏不要死板的闪烁一下……
   *   第二层从下方退出，不要闪烁像刷新一下一样。」
   *
   * 做法：切走之后让它继续挂 220ms，期间 is-leaving 把它从下方滑出（脱流，不顶布局），
   * 播完再真正卸载。进入编辑器时它是直接挂上来的，不用特殊处理。
   */
  const [bar2Leaving, setBar2Leaving] = useState(false);
  const prevViewForBar2 = useRef(view);
  useEffect(() => {
    const was = prevViewForBar2.current;
    prevViewForBar2.current = view;
    if (was === 'editor' && view !== 'editor') {
      setBar2Leaving(true);
      const t = window.setTimeout(() => setBar2Leaving(false), 220);
      return () => window.clearTimeout(t);
    }
    if (view === 'editor') setBar2Leaving(false);
    return undefined;
  }, [view]);

  const [pageAnim, setPageAnim] = useState<'out' | 'in' | null>(null);
  const pageAnimBusy = useRef(false);
  const requestNewPage = async () => {
    if (pageAnimBusy.current) return;
    pageAnimBusy.current = true;
    setPageAnim('out');
    await new Promise((r) => window.setTimeout(r, 160));
    useTabStore.getState().newTab();
    setPageAnim('in');
    await new Promise((r) => window.setTimeout(r, 280));
    setPageAnim(null);
    pageAnimBusy.current = false;
  };
  /**
   * 兜底：有些入口（Ctrl+N、首页的"新建"、插件的 newTab）不经过 requestNewPage，
   * 直接往 store 里加一页。这里按"标签数变多"补播**右进**那半段，
   * 保证任何路径新建页面都有反馈（probe-tab-close-guard ⓪ 就是查这个）。
   */
  const prevTabCount = useRef(tabCount);
  useEffect(() => {
    if (tabCount > prevTabCount.current && !pageAnimBusy.current) {
      setPageAnim('in');
      const t = window.setTimeout(() => setPageAnim(null), 280);
      prevTabCount.current = tabCount;
      return () => window.clearTimeout(t);
    }
    prevTabCount.current = tabCount;
    return undefined;
  }, [tabCount]);
  // 当前激活标签 + 是否"只读快照预览"（v0.4.5）
  const activeTab = useTabStore((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  /**
   * v0.4.6 第 46 批：切页 / 新建页时把画布滚回左上。
   *
   * 用户原话：「新建画布的时候，如果上一个画布在下面，不是页面最顶部，
   *   下面一个画布也会在底部，超过的画布，修一下。」
   * 真因：滚动位置属于 `.canvas-wrap` 这个容器，换标签只换内容、容器不动 ——
   * 于是新页面直接继承了上一页的滚动量（看着就像"新画布也在底部"）。
   */
  const activeTabId = activeTab?.id ?? '';
  useEffect(() => {
    if (!activeTabId) return;
    // 等一帧：新画布挂上之后才能滚（首帧容器高度还是旧页面的）
    const raf = requestAnimationFrame(() => {
      const w = document.querySelector('.canvas-wrap') as HTMLElement | null;
      if (!w) return;
      w.scrollLeft = 0;
      w.scrollTop = 0;
    });
    return () => cancelAnimationFrame(raf);
  }, [activeTabId]);
  const readonly = isSnapshotTab(activeTab);
  // 自动保存节流锚点：手动 Ctrl+S / 自动保存成功都会刷新（见下方自动保存循环）
  const autoSaveLastRef = useRef(0);
  // 全局快捷键在一个"依赖里没有 view"的 useEffect 里注册 → 闭包里的 view 永远是首次渲染的值。
  // 用 ref 读当前视图，否则在表格编辑器 / 设置 / 项目中心里按 Del、Ctrl+A 会悄悄打到画布上。
  const viewRef = useRef<AppView>(view);
  useEffect(() => { viewRef.current = view; }, [view]);
  // v0.4.3 表格编辑器：记录"要编辑哪张表"，由 bc:open-table-editor 事件带入
  const [tableEditId, setTableEditId] = useState<string>('');
  // 帮助中心默认打开哪份文档（菜单「使用手册」→ manual；别处要开特定文档可先 setHelpDoc）
  const [helpDoc, setHelpDoc] = useState<DocKey>('manual');
  // 首页搜索点中某节文档时，带一个精确跳转目标（文档 + 段落 id）
  const [helpTarget, setHelpTarget] = useState<{ doc: DocKey; id: string; q?: string } | null>(null);
  // 所有「整页切换」都走原生视图过渡：旧页面淡出 + 新页面淡入
  // （不重挂载视图、不丢状态；宿主不支持或系统开了"减少动态效果"时自动降级为直接切换）
  const switchView = useCallback((next: AppView) => {
    // v0.4.3：更新进行中锁死视图切换 —— 更新要替换程序文件，
    // 这期间绝不能再去动工程数据（全屏遮罩会兜底拦住鼠标操作）。
    if (useUpdateBusy.getState().busy) return;
    /**
     * v0.4.6 第 46 批：**设置页**的进出改成"右侧进入 / 右侧退出"。
     *
     * 用户原话：「设置页面变成了类似手机App设置的样式…但是进入和退出动画应该是右侧进入，
     *   右侧退出的样式，不要单纯刷新一下。」
     * 第 47 批追加：「所有别的页面都要修改一下」→ 扩到 SLIDE_VIEWS 里的所有整页视图。
     *
     * 做法：切进 / 切出这些页面时，在 <html> 上打个标记，交给 CSS 改写
     * `::view-transition-old(root)` / `-new(root)` 两段动画（旧页往右滑出、新页从右侧滑入）。
     * 只挂整页视图 —— 会话页那套"画布缩小成缩略图"是专门做的，不能被通用滑屏顶掉。
     */
    const html = document.documentElement;
    const involvesSlide = SLIDE_VIEWS.has(next) || SLIDE_VIEWS.has(viewRef.current);
    html.dataset.vtslide = involvesSlide && shell.layout === 'stack' ? 'page' : '';
    try {
      withViewTransition(() => setView((cur) => (cur === next ? cur : next)));
    } finally {
      // 过渡结束后摘掉标记（留一帧，别在动画中途撤样式）
      window.setTimeout(() => { html.dataset.vtslide = ''; }, 420);
    }
  }, [shell.layout]);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  /**
   * v0.4.7 第 9 批：**从会话页进入项目 = 放大进入**（用户："会话页面进入项目也要是放大进入"）。
   *
   * 走 View Transitions 的 root 快照做 scale + fade，而不是给 `.workspace` 挂 transform 动画：
   * 后者会让整个编辑区在动画期间变成 fixed 定位的包含块（浮层/抽屉会整体错位一拍）。
   * 标记 `html[data-vtzoom='in']` 只活 460ms —— 动画结束后必须摘掉，
   * 否则后续任何一次整页切换都会被这条规则改写（包括设置页的右进右出）。
   * 不支持 VT / 系统开了"减少动态效果"时由 CSS 侧降级（见 53-v047-pagecards.css）。
   */
  const enterEditorZoom = useCallback(() => {
    const html = document.documentElement;
    html.dataset.vtzoom = 'in';
    switchView('editor');
    window.setTimeout(() => { if (html.dataset.vtzoom === 'in') html.dataset.vtzoom = ''; }, 460);
  }, [switchView]);
  const [showAbout, setShowAbout] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  /**
   * 「网站结构」面板（v0.4.7 第 18 批）。
   *
   * 入口不挂在每个页面上（用户：「不要给每个多页面项目的标签页新增一些功能，这样配置很麻烦」）：
   * 只有一处 —— 多页项目的卡片栏里那颗「网站结构」。它通过 `bc:open-sitemap`
   * 事件把面板叫出来（与 `bc:new-page` / `bc:open-backup` 同一套跨组件通路）。
   */
  const [sitemapOpen, setSitemapOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setSitemapOpen(true);
    window.addEventListener('bc:open-sitemap', onOpen);
    return () => window.removeEventListener('bc:open-sitemap', onOpen);
  }, []);
  /** v0.4.7：「嵌入第三方应用」大弹窗，入口在 标题栏 → 功能 → 页面功能。
   *  带 detail.id 时 = 双击画布上已有的嵌入块，进入"编辑这一块"；不带 = 全新插入。 */
  const [embedOpen, setEmbedOpen] = useState(false);
  const [embedEditId, setEmbedEditId] = useState<string | null>(null);
  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id ?? null;
      setEmbedEditId(id);
      setEmbedOpen(true);
    };
    window.addEventListener('bc:open-embed', onOpen as EventListener);
    return () => window.removeEventListener('bc:open-embed', onOpen as EventListener);
  }, []);
  /** v0.4.7 第 6 轮：「导入 HTML」弹窗，入口在 标题栏 → 功能。 */
  const [importHtmlOpen, setImportHtmlOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setImportHtmlOpen(true);
    window.addEventListener('bc:open-import-html', onOpen);
    return () => window.removeEventListener('bc:open-import-html', onOpen);
  }, []);
  /**
   * v0.4.7 第 6 轮：项目素材粘性 —— 画布上一旦引用过某个素材（或被 HTML 导入带进来），
   * 就把它记进 scene.projectAssets；以后从画布删掉元素，项目素材栏里那张卡还在，直到用户手动移除。
   */
  useEffect(() => {
    let timer = 0;
    const sweep = () => {
      try {
        const sc = useScene.getState().scene;
        // v0.4.7 第 23 批（方案 R）：把项目素材的源引用同步给主进程（file / html-inline / url / global）
        try {
          const regFn = (window.bc as unknown as { registerAssetSources?: (l: unknown) => Promise<unknown> })?.registerAssetSources;
          if (typeof regFn === 'function' && sc.projectAssets?.length) void regFn(sc.projectAssets);
        } catch { /* ignore */ }
        const refs = scanAssetRefs(sc);
        const cur = new Set((sc.projectAssets ?? []).map((x) => x.name));
        for (const n of refs.keys()) {
          if (!cur.has(n)) { cur.add(n); retainProjectAsset({ name: n }); }
        }
      } catch { /* 扫描失败不影响编辑 */ }
    };
    const unsub = useScene.subscribe((st, prev) => {
      if (!prev || st.scene === prev.scene) return;
      if (st.scene.root === prev.scene.root && st.scene.embeddedAssets === prev.scene.embeddedAssets && st.scene.projectAssets === prev.scene.projectAssets) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(sweep, 300);
    });
    sweep();
    return () => { window.clearTimeout(timer); unsub(); };
  }, []);
  const [pocketExpanded, setPocketExpanded] = useState(() => {
    try {
      return localStorage.getItem('bc-elem-tab') === 'templates' && localStorage.getItem('bc-pocket-expanded') === 'true';
    } catch {
      return false;
    }
  });
  const applyZoom = (fn: (z: number) => number) => setZoom(fn);

  // 属性面板内容越来越多，旧的 384px 默认宽度会显得很挤。
  // 这里做一次性迁移：老用户若仍是窄面板，悄悄放宽到新的默认宽度（之后可再手动拖窄）。
  useEffect(() => {
    try {
      if (localStorage.getItem('bc-right-width-widened') === '1') return;
      localStorage.setItem('bc-right-width-widened', '1');
      if (rightWidth < 400) setRightWidth(RIGHT_WIDTH_DEFAULT);
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // v0.4.5（用户反馈 C补13）：图层树里长名字被截得太狠，"层叠多的时候看不到后面的元素"。
  // 再做一次一次性加宽：416 → 456。仍然可以手动拖窄（拖过就不会被覆盖）。
  useEffect(() => {
    try {
      if (localStorage.getItem('bc-right-width-widened-2') === '1') return;
      localStorage.setItem('bc-right-width-widened-2', '1');
      if (rightWidth < RIGHT_WIDTH_DEFAULT) setRightWidth(RIGHT_WIDTH_DEFAULT);
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useKeyboardShortcuts(switchView, () => setShowShortcuts(true), viewRef);

  // 0. 后台任务：主进程是唯一真相，这里挂一次订阅（工具栏「任务」按钮与更新中心共用同一份数据）
  useEffect(() => subscribeTasks(), []);

  // 0.1 「更新任务进入替换阶段」→ 才锁死编辑器（下载阶段不锁，用户可以继续干活）
  useUpdateTaskBridge();

  /**
   * 自适应档位下的**实际画布宽度**（v0.4.7）。
   *
   * 用户原话：「这个三段点的切换有点问题，竖屏和横屏之间样式不一样，但是这个切换要等
   *   一段时间，或者鼠标点一下元素才触发，应该像网页一样是实时监测变换的。」
   *
   * 真因：`widthToBreakpoint("auto")` 永远返回 desktop，所以"自适应"档位的断点根本
   * 不跟窗口走 —— 只有等别的操作把 canvasWidth 改成 px 才会重算。
   * 现在用 ResizeObserver 盯住 `.canvas` 的真实宽度（÷ zoom，因为缩放是 transform），
   * 窗口一变、面板一拖，断点立刻跟上。
   */
  const [autoCanvasW, setAutoCanvasW] = useState(0);
  useEffect(() => {
    /**
     * Canvas 会在挂载后 / 尺寸变化时广播真实宽度（含 ResizeObserver）。
     * 不在这里自己 querySelector：首帧还没有 `.canvas`（首页 / 空标签），
     * 查不到就再也不会重试 —— 断点会永远停在 desktop（用户报的就是这个）。
     */
    const on = (e: Event) => {
      const w = (e as CustomEvent<{ w?: number }>).detail?.w ?? 0;
      if (w > 0) setAutoCanvasW(Math.round(w));
    };
    window.addEventListener('bc:canvas-size', on);
    return () => window.removeEventListener('bc:canvas-size', on);
  }, []);

  // 0. 设备 / 断点 / 画布宽度 三合一同步
  //    - 画布宽度变化 → 自动推导当前编辑断点（电脑 / 平板 / 手机）
  //    - 任意地方广播 bc:set-device → 反推标准画布宽度
  useEffect(() => {
    const effective = canvasWidth === 'auto' ? (autoCanvasW ? autoCanvasW + 'px' : 'auto') : canvasWidth;
    const bp = widthToBreakpoint(effective);
    if (useScene.getState().activeBreakpoint !== bp) {
      useScene.getState().setActiveBreakpoint(bp);
    }
    // 广播给关心"画布是否自适应"的组件（如属性面板断点栏的「自适应」按钮高亮）
    window.dispatchEvent(new CustomEvent('bc:canvas-width-changed', { detail: canvasWidth }));
  }, [canvasWidth, autoCanvasW]);

  /** 预览交给 iframe 的最终 HTML：补一条"不要横向滚动条"（只影响预览，不动导出） */
  const previewDoc = useMemo(() => (
    previewHtml ? previewHtml.replace('</head>', '<style>html,body{overflow-x:hidden}</style></head>') : ''
  ), [previewHtml]);
  /** 预览宽度 = 当前画布宽度（auto 时用实测值） */
  const previewW = useMemo(() => {
    if (canvasWidth !== 'auto') return parseInt(canvasWidth, 10) || 0;
    return autoCanvasW || 0;
  }, [canvasWidth, autoCanvasW]);

  useEffect(() => {
    const onSetDevice = (e: Event) => {
      const d = (e as CustomEvent).detail as DeviceId | 'auto';
      if (d === 'auto') { setCanvasWidth('auto'); return; } // 与工具栏「自适应」同一逻辑
      const target = DEVICE_LIST.find((x) => x.id === d);
      if (target) setCanvasWidth(target.width);
    };
    window.addEventListener('bc:set-device', onSetDevice);
    return () => window.removeEventListener('bc:set-device', onSetDevice);
  }, [setCanvasWidth]);

  // 设计变量 → 注入文档根，让画布里的 var(--bc-*) 立刻生效（所见即所得，无需额外解析）
  const tokens = useScene((s) => s.scene.tokens);
  useEffect(() => {
    let el = document.getElementById('bc-design-tokens') as HTMLStyleElement | null;
    const css = tokensToRootCss(tokens ?? []);
    if (!css) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement('style');
      el.id = 'bc-design-tokens';
      document.head.appendChild(el);
    }
    el.textContent = css;
  }, [tokens]);

  // 1. 启动时像 Windows 11 记事本一样秒级恢复上次会话
  // v0.4.4 修：恢复是异步的 —— 如果先渲染首页、再恢复出标签，用户会看到"首页一闪 → 画布"。
  // 这里加一个 ready 闸门：会话读回来之前只显示纯背景，读完再一次性渲染正确视图。
  const [sessionReady, setSessionReady] = useState(false);
  useEffect(() => {
    (async () => {
      // v0.4.5：加载页 —— 启动这一步的进度是**真的**（读会话 → 恢复标签 → 准备画布），
      // 不是定时器凑出来的。会话读回来之前一直盖着，所以不会"首页一闪 → 画布"。
      useLoadScreen.getState().begin('正在恢复上次的会话…');
      useLoadScreen.getState().report('正在恢复上次的会话…', 24);
      try {
        const session = await window.bc.getSession();
        if (session && session.tabs && session.tabs.length > 0) {
          useLoadScreen.getState().report(`正在恢复 ${session.tabs.length} 个标签…`, 62);
          useTabStore.getState().initFromSession(session);
        } else {
          useLoadScreen.getState().report('准备空页面…', 62);
        }
      } catch (e) {
        console.warn('恢复会话失败:', e);
      } finally {
        useLoadScreen.getState().report('正在准备界面…', 92);
        // 等主界面真正渲染出来（下一帧）再放开闸门并淡出加载页。
        // ⚠ 用 nextFrames 而不是裸 rAF：窗口最小化时 rAF 会被 Chromium 暂停，
        //   那样加载页会永远挡在最上层（用户最小化着等启动就会遇到）。
        nextFrames(() => {
          setSessionReady(true);
          nextFrame(() => useLoadScreen.getState().finish());
        });
      }
    })();
  }, []);

  // 1b. 主进程在"打开工程"过程中播报的真实进度（解包素材 N/M 等）
  useEffect(() => {
    const off = window.bc.onLoadProgress((p) => {
      if (!p || typeof p.percent !== 'number') return;
      const st = useLoadScreen.getState();
      if (!st.visible) st.begin(p.label);
      st.report(p.label, p.percent);
      // ⚠ 关键：进度到 100% 必须**自己收尾**。
      // 有些打开路径（首页「最近打开」卡片、只读快照）是组件自己调 openProjectFile 的，
      // 不会经过 App 的 openProjectAt → 如果只靠那边调 finish()，
      // 加载页会永远挂在最上层（z-index 最高档）把整个界面挡死（探针抓到过一次）。
      if (p.percent >= 100) {
        window.setTimeout(() => useLoadScreen.getState().finish(), 140);
      }
    });
    return () => off?.();
  }, []);

  // 2. 定时自动备份：按用户配置的毫秒数执行，按项目名称分别隔离保存
  useEffect(() => {
    let timer: number = 0;
    const startBackupTimer = async () => {
      const cfg = await window.bc.getAppConfig();
      const interval = typeof cfg.autoBackupInterval === 'number' ? cfg.autoBackupInterval : 60000;
      if (interval <= 0) return;

      timer = window.setInterval(() => {
        const sc = useScene.getState().scene;
        const tabs = useTabStore.getState().tabs;
        const activeId = useTabStore.getState().activeTabId;
        const curTab = tabs.find((t) => t.id === activeId);
        if (sc.root.children.length > 0) {
          window.bc.saveBackupSnapshot(sc, curTab?.name, true);
        }
      }, interval);
    };

    startBackupTimer();
    return () => {
      if (timer) window.clearInterval(timer);
    };
  }, []);

  // 3. 启动 / 刷新插件宿主
  useEffect(() => {
    refreshPlugins();
    const onPluginsChanged = () => refreshPlugins();
    window.addEventListener('bc:plugins-changed', onPluginsChanged);
    return () => window.removeEventListener('bc:plugins-changed', onPluginsChanged);
  }, []);

  // 3b. 启动时恢复"选中高亮样式"（橙色光晕闪烁 / 蓝色细线，设置里可切换）
  useEffect(() => {
    applySelHighlightClass();
  }, []);

  // 3c. 自动保存循环（v0.4.4，默认**关**）：
  //  · 面向"写入次数有限"的场景：默认绝不自动写盘，保存 = Ctrl+S（首次弹位置选择框）；
  //  · 开启后相当于每隔 N 秒替用户按一次 Ctrl+S：**只保存已有文件路径的脏标签**，
  //    完全没有修改（不脏）就不写，第一次保存仍由用户手动完成（要选位置）；
  //  · 与历史快照备份完全无关 —— 它只是"定时 Ctrl+S"。
  useEffect(() => {
    const tick = async () => {
      try {
        if (useUpdateBusy.getState().busy) return;
        const cfg = await window.bc.getAppConfig();
        if (cfg.autoSaveOn !== true) return;
        const sec = Math.max(30, Math.floor(Number(cfg.autoSaveSec) || 300));
        const now = Date.now();
        if (now - autoSaveLastRef.current < sec * 1000) return;
        const st = useTabStore.getState();
        const tab = st.tabs.find((t) => t.id === st.activeTabId);
        if (!tab || !tab.isDirty || !tab.filePath) return;   // 没修改 / 没存过位置 → 不写
        const hist = useScene.getState().history;
        const res = await window.bc.saveProject(
          { name: tab.name, scene: useScene.getState().scene, history: { past: hist.past, future: hist.future } },
          false,
          tab.filePath
        );
        if (res.ok) {
          st.setTabSaved(tab.id, tab.filePath, tab.name);
          autoSaveLastRef.current = Date.now();
        }
      } catch { /* 自动保存失败不打扰用户，下一轮再试 */ }
    };
    const timer = window.setInterval(tick, 5000);
    return () => window.clearInterval(timer);
  }, []);

  // 4. 启动延迟检测更新（5秒后静默检查，有更新则打开软件内更新中心页面）
  useEffect(() => {
    const checkAndNotify = async () => {
      try {
        const cfg = await window.bc.getAppConfig();
        const lastCheck = cfg.lastCheckUpdate as string | undefined;
        if (lastCheck && Date.now() - new Date(lastCheck).getTime() < 24 * 3600 * 1000) return;
        await window.bc.setAppConfig({ lastCheckUpdate: new Date().toISOString() });
      } catch {}

      try {
        const result = (await window.bc.checkUpdate()) as unknown as { ok: boolean; hasUpdate: boolean };
        /*
         * v0.4.5 第十六批修正：**不再强行把视图切到「更新中心」**。
         *
         * 老行为（v0.4.1 起）：发现新版本就 `switchView('update')`。
         * 副作用很大 —— 用户刚打开软件 5 秒、正在画东西，界面突然整个换成更新页；
         * 对自动化测试更致命：任何跑超过 5 秒的探针都会被切走视图，
         * 画布/右侧面板全部卸载，后续断言全崩（probe-inspector 就是这样超时的）。
         *
         * 现在改成：底部飘一条提示（不抢视图、不锁操作），用户想看再点进去。
         */
        if (result.ok && result.hasUpdate) showToast('发现新版本 —— 点工具栏右侧的「任务」或「设置 → 更新中心」查看');
      } catch {}
    };
    const timer = window.setTimeout(checkAndNotify, 5000);
    return () => window.clearTimeout(timer);
  }, [switchView]);

  // v0.4.1：更新相关 UI 全部收敛到软件内「更新中心」页面（UpdateCenter），
  // 旧的 confirm 弹窗流程已删除。菜单"检查更新" = 跳转到该页面。
  const openUpdateCenter = useCallback(() => switchView('update'), [switchView]);

  // 4. 菜单 & 事件路由监听
  useEffect(() => {
    // 更新进行中：所有会改动工程数据的菜单动作一律无效
    const blocked = () => useUpdateBusy.getState().busy;
    const onSetLayout = (e: Event) => {
      const v = (e as CustomEvent).detail;
      if (v === 'left' || v === 'bottom') setLayout(v);
    };
    const toLeft = () => setLayout('left');
    const toBottom = () => setLayout('bottom');
    const openProjects = () => switchView('projects');
    const openSettings = (sec?: SettingsSection) => {
      // 竖屏两级导航：不带参数 = 停在分类列表页（一级）
      setSettingsSection(sec ?? null);
      switchView('settings');
    };
    const openClass = () => {
      switchView('editor');
      setRightTab('inspector');
      window.dispatchEvent(new CustomEvent('bc:open-class'));
    };
    const openAbout = () => setShowAbout(true);
    // 「使用手册」入口统一打开《使用手册》文档（不是项目介绍）
    const openHelp = (doc: DocKey = 'manual', target: { doc: DocKey; id: string; q?: string } | null = null) => {
      if (useUpdateBusy.getState().busy) return;
      setHelpDoc(doc);
      setHelpTarget(target);
      // 走 switchView 而不是 setView：手册页也要"右进右出"的转场（第 47 批）
      switchView('help');
    };
    // 事件回调：允许携带 detail 指定文档（默认 manual）
    const onOpenHelpEvent = (e: Event) => {
      const d = (e as CustomEvent).detail as DocKey | undefined;
      openHelp(d === 'intro' || d === 'history' || d === 'manual' ? d : 'manual');
    };
    // 首页搜索：直达某份文档的某一节。
    // v0.4.5：把搜索词一起带过去 —— 落地后要把**关键词**用黄色荧光笔标出来，
    // 而不是只让整段淡一下（用户原话："关键词要黄色标记背景，现在只有一个淡入"）。
    const onOpenHelpDocEvent = (e: Event) => {
      const d = (e as CustomEvent).detail as { doc?: DocKey; id?: string; q?: string } | undefined;
      if (!d?.doc) return;
      openHelp(d.doc, d.id ? { doc: d.doc, id: d.id, ...(d.q ? { q: d.q } : {}) } : null);
    };

    const onNewTab = () => {
      if (blocked()) return;
      useTabStore.getState().newTab();
      switchView('editor');
    };

    const onSaveProject = async () => {
      if (blocked()) return;
      const tabs = useTabStore.getState().tabs;
      const activeId = useTabStore.getState().activeTabId;
      const curTab = tabs.find((t) => t.id === activeId);
      if (!curTab) return;
      const curScene = useScene.getState().scene;
      const hist = useScene.getState().history;
      /**
       * v0.4.7 第 14 批（用户：「多页面项目……保存快捷键按了不知道有没有效果」）：
       * 多页工程一次 Ctrl+S 保存的是**整个项目**（scene.pages 全部页会由主进程 toStoredScene
       * 写进同一个文件），所以保存成功要明确回执，并把页数说出来。
       */
      const pn = pageCount(curScene);
      const okTip = pn > 1 ? `已保存整个项目（共 ${pn} 页）` : '已保存工程文件';
      if (curTab.filePath) {
        const res = await window.bc.saveProject({ name: curTab.name, scene: curScene, history: { past: hist.past, future: hist.future } }, false, curTab.filePath);
        if (res.ok) {
          useTabStore.getState().setTabSaved(curTab.id, curTab.filePath, curTab.name);
          autoSaveLastRef.current = Date.now();
          showToast(okTip);
        } else {
          showToast('保存失败：' + (res.error || '未知原因'), 'err');
        }
      } else {
        const res = await window.bc.saveProject({ name: curTab.name, scene: curScene, history: { past: hist.past, future: hist.future } }, true);
        if (res.ok && res.path) {
          useTabStore.getState().setTabSaved(curTab.id, res.path, res.name);
          autoSaveLastRef.current = Date.now();
          showToast(okTip);
        } else if (!res.canceled) {
          showToast('保存失败：' + (res.error || '未知原因'), 'err');
        }
      }
    };

    const onSaveProjectAs = async () => {
      if (blocked()) return;
      const tabs = useTabStore.getState().tabs;
      const activeId = useTabStore.getState().activeTabId;
      const curTab = tabs.find((t) => t.id === activeId);
      if (!curTab) return;
      const curScene = useScene.getState().scene;
      const hist = useScene.getState().history;
      const res = await window.bc.saveProject({ name: curTab.name, scene: curScene, history: { past: hist.past, future: hist.future } }, true);
      if (res.ok && res.path) { useTabStore.getState().setTabSaved(curTab.id, res.path, res.name); autoSaveLastRef.current = Date.now(); }
    };

    /**
     * 打开工程。
     *
     * v0.4.5：`path` 由系统层给出（双击 .bcproj / 第二个实例 / macOS open-file），
     * 这时**一定**要挂加载页 —— 用户双击文件后看到的是一个空白壳子会以为没反应。
     * 从菜单 / 首页打开时不开加载页（那边本来就有自己的动效，且用户看得见文件选择框）。
     */
    const openProjectAt = async (path?: string) => {
      if (blocked()) { if (path) useLoadScreen.getState().finish(); return; }
      const withSplash = Boolean(path);
      if (withSplash) {
        useLoadScreen.getState().begin('正在打开工程…');
        useLoadScreen.getState().report('正在打开工程…', 4);
      }
      try {
        const res = await window.bc.openProjectFile(path);
        if (res.ok && res.project?.scene) {
          // v0.4.4：同一个文件重复打开 → 不再开新标签，切到已打开的那个并轻提示
          const st = useTabStore.getState();
          const norm = (p: string) => String(p || '').replace(/[\\/]+/g, '/').toLowerCase();
          const existing = st.tabs.find((t) => t.filePath && norm(t.filePath) === norm(res.path || ''));
          if (existing) {
            st.switchTab(existing.id);
            showToast(`「${existing.name}」已经打开着，已为你切换到那个标签页`, 'info');
            switchView('editor');
          } else {
            // v0.4.4：从首页打开工程也走视图过渡（旧帧=首页，新帧=编辑器），背景丝滑交叉淡入
            withViewTransition(() => {
              st.newTab(res.project.name || '已打开工程', res.project.scene, res.path, res.history);
              setView('editor');
            });
          }
        } else if (withSplash && !res.canceled) {
          showToast('打开失败：' + (res.error || '文件可能已损坏'), 'err');
        }
      } finally {
        if (withSplash) {
          // 等主界面画完这一帧再淡出（和启动流程同样的处理；同样不能用裸 rAF）
          nextFrames(() => useLoadScreen.getState().finish());
        }
      }
    };

    const onOpenProject = () => { void openProjectAt(); };
    // 系统层要求打开某个 .bcproj（双击文件关联 / 第二个实例）
    const offOpenPath = window.bc.onOpenProjectPath((p) => { if (p) void openProjectAt(p); });

    /**
     * v0.4.7 第 13 批：启动那一刻"系统让我打开哪个文件"要**主动来取**一次。
     * 只靠主进程 did-finish-load 推是不可靠的 —— 那个事件与 React 挂监听是竞速的，
     * 晚一帧就永久丢（双击 .bcbak 没反应就是这么来的）。
     */
    void window.bc.takePendingOsOpen?.('project').then((pending) => {
      if (pending?.project) void openProjectAt(pending.project);
    }).catch(() => { /* 旧版宿主没有这个通道，忽略 */ });

    const onExportHtml = () => {
      window.dispatchEvent(new CustomEvent('bc:export-html'));
    };

    const onPreview = () => {
      window.dispatchEvent(new CustomEvent('bc:preview'));
    };

    const onSetPocket = (e: Event) => {
      const v = (e as CustomEvent).detail;
      setPocketExpanded(typeof v === 'boolean' ? v : (prev) => !prev);
    };

    window.addEventListener('bc:set-layout', onSetLayout);
    window.addEventListener('bc:set-pocket', onSetPocket);
    window.addEventListener('bc:open-projects', openProjects);
    window.addEventListener('bc:open-settings', () => openSettings());
    // v0.4.7 第 10 批：标签栏「返回首页」（会话全部保留，只是切到会话页）
    const onGoHome = () => switchView('home');
    window.addEventListener('bc:go-home', onGoHome);
    window.addEventListener('menu:layout-left', toLeft);
    window.addEventListener('menu:layout-bottom', toBottom);
    window.addEventListener('menu:ext', () => openSettings('extensions'));
    window.addEventListener('menu:web-manager', openProjects);
    window.addEventListener('menu:settings', () => openSettings());
    window.addEventListener('menu:class-manager', openClass);
    window.addEventListener('menu:about', openAbout);
    window.addEventListener('menu:help', onOpenHelpEvent);
    window.addEventListener('bc:open-help', onOpenHelpEvent);
    window.addEventListener('bc:open-help-doc', onOpenHelpDocEvent);
    window.addEventListener('menu:shortcuts', () => setShowShortcuts(true));
    window.addEventListener('menu:check-update', openUpdateCenter);
    const onOpenTable = (e: Event) => {
      if (blocked()) return;
      const id = (e as CustomEvent).detail as string;
      if (!id) return;
      setTableEditId(id);
      switchView('table');
    };
    window.addEventListener('bc:open-table-editor', onOpenTable);
    // 中键搜索属性 → 切到「属性」页签并回到编辑器（定位/高亮由 Inspector 负责）
    // 中键属性搜索：先把请求写进缓冲（lib/propFocus），再切页签。
    // 这样无论右侧当前在「图层」还是「页面 / 类名 / 变量」，Inspector 挂载后都能补上定位。
    const onFocusProp = (e: Event) => {
      const d = (e as CustomEvent).detail as { key?: string; add?: boolean; value?: string } | undefined;
      // ⚠ v0.4.5：`value` 一定要透传 —— 中键搜索的「属性值预测」就是靠它把值一起写进去的。
      // 这里当初漏掉 value，导致点了预测值只会定位、不会写值（探针抓出来的）。
      if (d?.key) requestPropFocus({ key: d.key, add: d.add !== false, ...(d.value !== undefined ? { value: d.value } : {}) });
      setRightTab('inspector');
      switchView('editor');
    };
    window.addEventListener('bc:focus-prop', onFocusProp);
    window.addEventListener('menu:new-tab', onNewTab);
    window.addEventListener('menu:save-project', onSaveProject);
    window.addEventListener('menu:save-project-as', onSaveProjectAs);
    window.addEventListener('menu:open-project', onOpenProject);
    window.addEventListener('menu:export-html', onExportHtml);
    window.addEventListener('menu:preview', onPreview);

    const offs = [
      window.bc.onMenu('menu:layout-left', toLeft),
      window.bc.onMenu('menu:layout-bottom', toBottom),
      window.bc.onMenu('menu:ext', () => openSettings('extensions')),
      window.bc.onMenu('menu:web-manager', openProjects),
      window.bc.onMenu('menu:settings', () => openSettings()),
      window.bc.onMenu('menu:class-manager', openClass),
      window.bc.onMenu('menu:about', openAbout),
      window.bc.onMenu('menu:help', () => openHelp()),
      window.bc.onMenu('menu:shortcuts', () => setShowShortcuts(true)),
      window.bc.onMenu('menu:check-update', openUpdateCenter),
      window.bc.onMenu('menu:new-tab', onNewTab),
      window.bc.onMenu('menu:save-project', onSaveProject),
      window.bc.onMenu('menu:save-project-as', onSaveProjectAs),
      window.bc.onMenu('menu:open-project', onOpenProject),
      window.bc.onMenu('menu:export-html', onExportHtml),
      window.bc.onMenu('menu:preview', onPreview)
    ];

    return () => {
      window.removeEventListener('bc:set-layout', onSetLayout);
      window.removeEventListener('bc:set-pocket', onSetPocket);
      window.removeEventListener('bc:open-projects', openProjects);
      window.removeEventListener('bc:open-settings', () => openSettings());
    window.removeEventListener('bc:go-home', onGoHome);
      window.removeEventListener('menu:layout-left', toLeft);
      window.removeEventListener('menu:layout-bottom', toBottom);
      window.removeEventListener('menu:ext', () => openSettings('extensions'));
      window.removeEventListener('menu:web-manager', openProjects);
      window.removeEventListener('menu:settings', () => openSettings());
      window.removeEventListener('menu:class-manager', openClass);
      window.removeEventListener('menu:about', openAbout);
      window.removeEventListener('menu:help', onOpenHelpEvent);
      window.removeEventListener('bc:open-help', onOpenHelpEvent);
      window.removeEventListener('bc:open-help-doc', onOpenHelpDocEvent);
      window.removeEventListener('menu:check-update', openUpdateCenter);
      window.removeEventListener('bc:open-table-editor', onOpenTable);
      window.removeEventListener('bc:focus-prop', onFocusProp);
      window.removeEventListener('menu:new-tab', onNewTab);
      window.removeEventListener('menu:save-project', onSaveProject);
      window.removeEventListener('menu:save-project-as', onSaveProjectAs);
      window.removeEventListener('menu:open-project', onOpenProject);
      window.removeEventListener('menu:export-html', onExportHtml);
      window.removeEventListener('menu:preview', onPreview);
      offs.forEach((off) => off && off());
      offOpenPath?.();
    };
  }, [setLayout, switchView, openUpdateCenter]);

  // 会话还没读回来：先只铺一层背景，避免"首页一闪 → 画布"的跳变。
  // v0.4.5：现在这里同时挂上带 Logo + 真实进度的加载页（它自己会淡出，不阻塞渲染）。
  if (!sessionReady) {
    return (
      <>
        <div className="app bc-booting">
          <TitleBar />
        </div>
        <div className="bc-win-ring" aria-hidden="true" />
        <LoadingScreen />
      </>
    );
  }

  return (
    <div className="app" data-shell={shell.layout} data-input={inputMode} data-input-now={activeInput} data-touch={touchCap ? '1' : undefined} data-drawer-side={drawerSide} data-newpage={pageAnim ?? undefined} data-ptabs={ptPrefs.panelSide}>
      {/* v0.4.6 竖屏重做：竖屏**顶部完全清空**（用户："把整个上方的所有东西全部删除"）。
          自绘标题栏（Logo / 菜单 / 三个窗口按钮）只在并排形态渲染，DOM 里也不留。 */}
      {shell.layout === 'split' && <TitleBar />}
      <div className="bc-win-ring" aria-hidden="true" />
      {view === 'sessions' ? (
        <SessionsView onEnter={enterEditorZoom} />
      ) : view === 'table' && tableEditId ? (
        <TableEditor tableId={tableEditId} onBack={() => switchView('editor')} />
      ) : view === 'update' ? (
        <UpdateCenter onBack={() => switchView('editor')} />
      ) : view === 'projects' ? (
        <ProjectsCenter
          onBack={() => switchView('editor')}
        />
      ) : view === 'preview' ? (
        /* v0.4.6 竖屏程序内预览：整屏 iframe，底部第一条栏仍在（返回即可退出） */
        <div className="bc-preview-view">
          {/* 预览按**当前画布宽度**渲染（以前铺满整屏，等于用另一个尺寸看设计，
              用户："预览没有分清当前的设备，比如竖屏设置的样式用的还是横屏的"）。
              同时把 iframe 文档的横向溢出藏掉 —— 8px 的 body 外边距配 width:100%+padding
              就会多出一点点滚动条，`overflow-x: hidden` 是这里唯一不改变设计的手段。 */}
          <iframe
            className="bc-preview-frame"
            title="预览"
            srcDoc={previewDoc}
            /* ⚠ 必须 flex:0 0 auto： 本身是 flex:1，光写 width 会被拉伸回满宽 */
            style={previewW ? { width: previewW + 'px', flex: '0 0 auto' } : undefined}
          />
        </div>
      ) : view === 'help' ? (
        <HelpCenter initialDoc={helpDoc} initialTarget={helpTarget} onBack={() => switchView('editor')} />
      ) : view === 'settings' ? (
        <Settings
          onBack={() => switchView('editor')}
          onOpenWebManager={() => switchView('projects')}
          onOpenUpdateCenter={openUpdateCenter}
          section={shell.layout === 'stack' ? settingsSection : (settingsSection ?? 'personalization')}
          onSectionChange={(s) => setSettingsSection(s)}
          layout={layout}
          onLayoutChange={setLayout}
          canvasWidth={canvasWidth}
          onCanvasWidthChange={setCanvasWidth}
        />
      ) : view === 'home' ? (
        /* v0.4.7 第 11 批：真正的「首页」——像浏览器新标签页，标签都留在后台，不关闭任何会话。
           之前那个小房子接到的是会话管理页，用户明确指出"那不是首页"。 */
        <>
          {/* 有未关闭的标签时，首页必须给一条"回去"的路，否则用户会被困在这里 */}
          {tabCount > 0 && (
            <button className="home-resume" onClick={() => switchView('editor')} title="回到刚才的编辑器（标签都还在）">
              <Icon name="arrowLeft" size={13} />
              <span>继续当前会话（{tabCount} 个标签）</span>
            </button>
          )}
          <EmptyHome
            onOpen={() => { window.dispatchEvent(new CustomEvent('menu:open-project')); switchView('editor'); }}
            onNew={() => { useTabStore.getState().newTab(); switchView('editor'); }}
            onProjects={() => switchView('projects')}
          />
        </>
      ) : (
        <>
          {tabCount === 0 ? (
            /* 空页面：所有标签都关掉了 —— 类似浏览器新标签页的首页 */
            <EmptyHome
              onOpen={() => window.dispatchEvent(new CustomEvent('menu:open-project'))}
              onNew={() => { useTabStore.getState().newTab(); }}
              onProjects={() => switchView('projects')}
            />
          ) : (
            <>
              {/* v0.4.6 竖屏重做：多标签页条与顶部工具栏在多标签页里**不渲染**，
                  改由底部两条操作栏接管（PortraitBar1 / PortraitBar2）。 */}
              {shell.layout === 'split' && <ProjectTabBar />}
              {/* v0.4.5（J 重构）：只读快照**不再占用顶部一整条工具条**。
                  以前这里换成 SnapshotBar，把"快照信息 + 三个动作"摊在顶栏，
                  用户反馈"信息散在上下两处、还占掉一行高度"。
                  现在所有文字与动作都收进右侧那一张卡片（SnapshotInfoPanel），
                  顶部只保留标签栏本身。 */}
              {!(readonly && activeTab) && shell.layout === 'split' && (
                <Toolbar
                  canvasWidth={canvasWidth}
                  onCanvasWidthChange={setCanvasWidth}
                  zoom={zoom}
                  onZoomChange={setZoom}
                />
              )}
              {/* v0.4.7 第 4 批：页面栏（多页工程）。
                  两种外壳都渲染 —— 竖屏只是把高度从 32 收到 26px（见 44-v047-pages.css）。
                  只读快照不渲染：快照是某一刻的内容副本，改页面结构没有意义。 */}
          {(() => {
            const effectiveBottomHeight = pocketExpanded
              ? Math.max(520, Math.round(window.innerHeight * 0.65))
              : bottomHeight;
            const effectiveLeftWidth = pocketExpanded
              ? Math.max(580, Math.round(window.innerWidth * 0.45))
              // 老会话存下来的宽度可能小于新下限 → 读的时候兜一下，避免"一进来就溢出"
              : Math.max(LEFT_WIDTH_MIN, leftWidth);
            // 只读快照：**不沿用用户拖过的面板宽度**（那是给编辑器的），
            // 固定一个够放卡片说明的宽度，退出预览后编辑器宽度原样恢复。
            const effectiveRightWidth = readonly ? SNAPSHOT_PANE_WIDTH : rightWidth;

            return (
              <div
                className={"workspace" + (pocketExpanded ? " pocket-expanded" : "") + (readonly ? " is-readonly" : "") + (layoutAnim ? " is-layout-switching" : "")}
                data-layout={layout}
                data-drawer={drawer ?? 'none'}
                style={{
                  '--bc-bottom-height': effectiveBottomHeight + 'px',
                  '--bc-right-width': effectiveRightWidth + 'px',
                  '--bc-left-width': effectiveLeftWidth + 'px'
                } as React.CSSProperties}
              >
                {/* v0.4.6（R6-8）：窄屏外壳的两个抽屉入口（宽屏不渲染，DOM 里也不留） */}
                {shell.layout === 'stack' && (
                  <>
                    {!readonly && (
                      <DrawerHandle
                        side="left"
                        icon="grid"
                        title="元素面板：插入元素 / 模板（长按可上下挪）"
                        opened={drawer === 'left'}
                        onToggle={() => setDrawer((d) => (d === 'left' ? null : 'left'))}
                      />
                    )}
                    <DrawerHandle
                      side="right"
                      icon={rightTab === 'layers' ? 'layers' : 'sliders'}
                      title={(rightTab === 'layers' ? '图层' : '属性') + '（长按可上下挪）'}
                      opened={drawer === 'right'}
                      onToggle={() => setDrawer((d) => (d === 'right' ? null : 'right'))}
                    />
                    {/* 抽屉打开时的遮罩：点它就关，符合手机上"点外面关闭"的习惯 */}
                    {drawer !== null && (
                      <div className="shell-drawer-scrim" onClick={() => setDrawer(null)} />
                    )}
                  </>
                )}
                {/* 只读模式下左侧元素面板整个不出现（快照不能改内容，留一个空面板只会挤占画布） */}
                {!readonly && (
                  <div className="elem-pane-wrap" data-bc-avoid="elem-pane">
                    <ErrorBoundary label="元素面板"><ElementPanel /></ErrorBoundary>
                    {layout === 'left' && (
                      <div
                        className={"panel-resizer panel-resizer-left" + (pocketExpanded ? " is-disabled" : "")}
                        onPointerDown={(e) => {
                          if (pocketExpanded) return;
                          startResize(e, 'left', setLeftWidth, LEFT_WIDTH_MIN, leftWidth);
                        }}
                        title={pocketExpanded ? "已撑开口袋，宽度调整已锁定" : undefined}
                      >
                        <div className="panel-resizer-handle" />
                      </div>
                    )}
                  </div>
                )}
                <div className="canvas-area">
                  {/*
                    v0.4.7 第 13 批（全量 UI 审计 · 手机端）：竖屏多页工程**没有切页入口**。
                    宽屏的切页靠顶部页面卡片栏，竖屏不渲染标签条、也就没有卡片栏；
                    以前 PageBar 被整条删掉后，手机上多页工程只能看第一页、切不过去。
                    这里在画布上方补回那条 26px 细页栏（只竖屏渲染，宽屏仍由卡片栏接管）。
                  */}
                  {/*
                    v0.4.7 第 17 批（用户：「把这类切换全部放到会话，保持画布的整洁统一」）：
                    这条横条在竖屏改成**设置项**（默认关）。默认关掉之后画布上只有一个页面，
                    多页工程的切页 / 改名 / 增删都在「会话」页里做 —— 那里一个多页项目是
                    一张大卡片，里面每页一张小卡（当前页有明确的焦点标记）。
                  */}
                  {shell.layout === 'stack' && !readonly && ptPrefs.pageBar && <PageBar />}
                  <ErrorBoundary label="画布">
                    <Canvas
                      canvasWidth={canvasWidth}
                      zoom={zoom}
                      onZoomChange={applyZoom}
                      onUserResize={(px) => setCanvasWidth(px + 'px')}
                    />
                  </ErrorBoundary>
                  <CanvasOverlays />
                  {/* v0.4.8：触摸调整（触摸版 Alt）—— 只在宽屏 + 当前确实用手指操作时出现。
                      位置跟着 .canvas-area：底部布局时在底部菜单上面；左侧布局时在右下（右菜单左侧）。 */}
                  <TouchAdjustButton show={shell.layout === 'split' && !readonly && activeInput === 'touch'} />
                  {layout === 'bottom' && (
                    <div
                      className={"panel-resizer panel-resizer-horizontal" + (pocketExpanded ? " is-disabled" : "")}
                      onPointerDown={(e) => {
                        if (pocketExpanded) return;
                        startResize(e, 'bottom', setBottomHeight, BOTTOM_HEIGHT_MIN, bottomHeight);
                      }}
                      title={pocketExpanded ? "已撑开口袋，高度调整已锁定" : undefined}
                    >
                      <div className="panel-resizer-handle" />
                    </div>
                  )}
                </div>
                <div className="right-pane-wrap" data-bc-avoid="right-pane">
                  {/* 只读快照：右侧面板宽度是**固定**的，所以不给拖手（拖了也不保存，只会让人困惑） */}
                  {!readonly && (
                    <div
                      className="panel-resizer panel-resizer-vertical"
                      onPointerDown={(e) => startResize(e, 'right', setRightWidth, RIGHT_WIDTH_MIN, rightWidth)}
                    >
                      <div className="panel-resizer-handle" />
                    </div>
                  )}
                  <div className="right-pane">
                    {readonly && activeTab ? (
                      <SnapshotInfoPanel tab={activeTab} />
                    ) : (
                      <>
                        {/* v0.4.6 竖屏：图层不再塞进右抽屉，但**入口留在这儿**
                            （用户："图层的进入放到右侧划入的属性面板，改回类似电脑端右侧菜单
                            上方的布局"）。所以竖屏下这颗「图层」是个开关而不是页签：
                            点它 = 收起右抽屉 + 打开下方面板；「属性」= 反过来。
                            两个面板位置不同、没法共用同一个 body，做页签会自相矛盾。 */}
                        <div className="tab-bar">
                          {/* v0.4.7 第 14 批：图层/属性 切换也有滑动指示条（以前只有文字变色） */}
                          <span
                            className="pane-tab-ind"
                            aria-hidden="true"
                            style={{ transform: `translateX(${rightTab === 'layers' ? 0 : 100}%)` }}
                          />
                          <button
                            className={"tab-btn" + (
                              shell.layout === 'stack'
                                ? (layerSheet ? ' active' : '')
                                : (rightTab === 'layers' ? ' active' : '')
                            )}
                            onClick={() => {
                              if (shell.layout === 'stack') { setDrawer(null); setLayerSheet(true); return; }
                              setRightTab('layers');
                            }}
                          >图层</button>
                          <button
                            className={"tab-btn" + (
                              shell.layout === 'stack'
                                ? (layerSheet ? '' : ' active')
                                : (rightTab === 'inspector' ? ' active' : '')
                            )}
                            onClick={() => {
                              if (shell.layout === 'stack') { setLayerSheet(false); setDrawer('right'); return; }
                              setRightTab('inspector');
                            }}
                          >属性</button>
                        </div>
                        <div className="tab-body" key={rightTab} data-dir={rightDir > 0 ? 'right' : 'left'}>
                          <ErrorBoundary label="右侧面板">
                            {rightTab === 'layers' && shell.layout !== 'stack' ? <LayerTree /> : <Inspector />}
                          </ErrorBoundary>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
            </>
          )}
        </>
      )}
      {/* v0.4.6 竖屏：底部两条操作栏（宽屏一条都不渲染）。
          第二条在编辑器且有会话时才出现，第一条在每个视图都在。 */}
      {shell.layout === 'stack' && (
        <>
          {tabCount > 0 && ptPrefs.bar2 && (view === 'editor' || bar2Leaving) && (
            <PortraitBar2
              zoom={zoom}
              setZoom={setZoom}
              canvasWidth={canvasWidth}
              setCanvasWidth={setCanvasWidth}
              ctxActions={ctxActions}
              leaving={bar2Leaving && view !== 'editor'}
            />
          )}
          <PortraitBar1
            view={view}
            editorish={view === 'editor' && tabCount > 0}
            /* 左下角 = **返回上一层**（用户："相当于 Alt + 左键"）：
               设置页停在某个具体设置项时先回分类列表，再回编辑器。 */
            onBack={() => {
              if (view === 'settings' && settingsSection) { setSettingsSection(null); return; }
              switchView('editor');
            }}
            onOpenSessions={() => switchView('sessions')}
            /* v0.4.7 第 17 批（用户：「手机端在会话页面的时候，底部多加一个按钮：返回首页」）：
               小房子 = 电脑端标签栏那颗「返回首页」。只在会话页出现 ——
               其它页面左端已经有「返回」，再多一颗只会挤窄工具栏。 */
            onGoHome={view === 'sessions' ? () => switchView('home') : undefined}
            onOpenSettings={() => window.dispatchEvent(new CustomEvent('menu:settings'))}
            onOpenHelp={() => window.dispatchEvent(new CustomEvent('menu:help'))}
            onOpenPlugins={() => window.dispatchEvent(new CustomEvent('menu:settings'))}
            /* 手册页：第一条栏最左边多一颗「侧边栏」（切换文档 / 搜索 / 目录） */
            onOpenHelpSidebar={view === 'help' ? () => window.dispatchEvent(new CustomEvent('bc:help-sidebar')) : undefined}
          />
          {/* 下方图层面板：左侧栏的「属性」离开它，另有「关闭」直接收起来 */}
          {view === 'editor' && tabCount > 0 && (
            <PortraitLayers
              open={layerSheet}
              onOpenProps={() => { setLayerSheet(false); setDrawer('right'); }}
              onClose={() => setLayerSheet(false)}
            />
          )}
        </>
      )}
      <AboutModal open={showAbout} onClose={() => setShowAbout(false)} />
      <ShortcutsModal open={showShortcuts} onClose={() => setShowShortcuts(false)} />
      {/* v0.4.6：切换定位方式前问"要不要清外边距"（全程序唯一通道） */}
      <PositionSwitchHost />
      <UpdateBusyOverlay />
      {/* v0.4.6：关闭标签的统一闸门（未保存 → 保存 / 不保存 / 取消） */}
      <TabCloseGuard />
      {/* v0.4.7 第 4 批：程序内确认框宿主。以前这个组件根本不存在，
          `appConfirm()` 一直兜底成系统原生 confirm（详见 ConfirmHost.tsx 文件头）。 */}
      {/* v0.4.7 第 10 批：全局遮罩单例（永远挂着，只用 opacity 过渡）→ 连续弹窗之间不再闪黑 */}
      <OverlayScrim />
      <ConfirmHost />
      {/* v0.4.7 第 13 批：导入 .bcbak 改成全局弹窗（设置页 / 菜单 / 双击文件都走它） */}
      <BackupModal />
      {/* v0.4.7 第 20 批：网站结构从「弹窗」升级成**全屏文件管理器页**（左结构 / 右预览） */}
      <SiteExplorer open={sitemapOpen} onClose={() => setSitemapOpen(false)} />
      <EmbedDialog open={embedOpen} editId={embedEditId} onClose={() => { setEmbedOpen(false); setEmbedEditId(null); }} />
      <ImportHtmlDialog open={importHtmlOpen} onClose={() => setImportHtmlOpen(false)} onOpened={() => switchView('editor')} />
      <ExportProgressOverlay />
      <AppToasts />
      {/* v0.4.5：打开工程 / 恢复会话期间的加载页（在主界面之后挂载 → 盖在最上层） */}
      <LoadingScreen />
    </div>
  );
}

// ============ 全局轻提示（toast，v0.4.4） ============
// "不要生硬的弹窗"：重复打开已打开的项目这类小事，只在底部飘一条提示，几秒自动消失。
function AppToasts() {
  const [items, setItems] = useState<{ id: number; text: string; type: ToastType }[]>([]);
  useEffect(() => {
    let seq = 1;
    const onToast = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      const id = seq++;
      setItems((prev) => [...prev.slice(-3), { id, text: String(d.text || ''), type: d.type || 'ok' }]);
      window.setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 3400);
    };
    window.addEventListener('bc:toast', onToast);
    return () => window.removeEventListener('bc:toast', onToast);
  }, []);
  if (items.length === 0) return null;
  return (
    <div className="bc-toast-wrap">
      {items.map((t) => (
        <div key={t.id} className={'bc-toast' + (t.type === 'ok' ? '' : ' is-' + t.type)}>{t.text}</div>
      ))}
    </div>
  );
}

// ============ 更新进行中的全屏遮罩（v0.4.3） ============
// 更新要替换程序本体，这期间必须锁死编辑器：盖一层 z-index 最高的浮层，
// 进度条 + 提示常驻，拦截全部鼠标事件；配合 switchView / 快捷键 / 菜单的守卫。
//
// v0.4.5 第十六批（用户要求：「只弹出一个窗口，然后内部写所有的操作，日志全部输出，
// 输出到 data 里面」）：这个遮罩就是那"唯一一个窗口" —— 它把更新过程全部装在里面，
// 包括**实时日志**（读主进程 data/logs/update-YYYYMMDD.log 的尾部，每秒刷新）。
// 用户不用去翻文件夹，也不会再看到一堆控制台窗口闪过。
function UpdateBusyOverlay() {
  const busy = useUpdateBusy((s) => s.busy);
  const message = useUpdateBusy((s) => s.message);
  const pct = useUpdateBusy((s) => s.pct);
  const [lines, setLines] = useState<string[]>([]);
  const [showLog, setShowLog] = useState(true);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!busy) { setLines([]); return undefined; }
    let alive = true;
    const pull = async () => {
      try {
        // IPC 返回的是"整段文本"（历史实现如此，保持兼容）→ 这里拆成行
        const t = await window.bc.updateLogTail(120);
        if (alive && typeof t === 'string') setLines(t.split(/\r?\n/).filter(Boolean));
      } catch { /* 读不到就不显示 */ }
    };
    void pull();
    const timer = window.setInterval(pull, 1000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [busy]);

  // 日志自动滚到底（用户在往上翻时不打扰）
  useEffect(() => {
    const el = logRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [lines]);

  if (!busy) return null;
  return (
    <div className="bc-update-blocker" role="alertdialog" aria-busy="true">
      <div className="bc-update-blocker-card">
        <div className="bc-update-spinner" />
        <div className="bc-update-blocker-title">正在更新 BlockCanvas…</div>
        <div className="bc-update-blocker-msg">{message || '请稍候…'}</div>
        <div className="bc-update-blocker-bar">
          <div className="bc-update-blocker-fill" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
        </div>

        <div className="bc-update-log-head">
          <button
            className="bc-update-log-toggle"
            onClick={() => setShowLog((v) => !v)}
            title="展开 / 收起更新日志"
          >{showLog ? '▾' : '▸'} 更新日志（实时）</button>
          <button
            className="bc-update-log-open"
            onClick={() => void window.bc.openDataPath('logs')}
            title="在文件管理器里打开日志目录（data/logs/）"
          >打开日志目录</button>
        </div>
        {showLog && (
          <div className="bc-update-log" ref={logRef}>
            {lines.length === 0
              ? <div className="bc-update-log-empty">正在准备…</div>
              : lines.map((l, i) => <div className="bc-update-log-line" key={i}>{l}</div>)}
          </div>
        )}

        <div className="bc-update-blocker-hint">
          正在替换程序本体，这期间锁定编辑器操作。完成后程序会<b>自动重新启动</b>，
          <b>data/ 里的全部工程与快照都会保留</b>；
          程序文件夹会改成固定的 <b>BlockCanvas</b>，临时目录 <b>.update</b> 会自动清掉。
        </div>
      </div>
    </div>
  );
}

// ============ 「更新任务 → 全屏遮罩」桥接（v0.4.4） ============
// 以前一发起更新就立刻锁编辑器；现在**下载阶段不锁**（进度在版本卡片与工具栏「任务」按钮里），
// 只有任务进入 `applying`（解压 / 替换 / 重启）才盖遮罩 —— 这是真正不能动数据的时刻。
function useUpdateTaskBridge() {
  const tasks = useTasks((s) => s.tasks);
  const start = useUpdateBusy((s) => s.start);
  const setProgress = useUpdateBusy((s) => s.progress);
  const finish = useUpdateBusy((s) => s.finish);
  useEffect(() => {
    const applying = tasks.find((t) => t.kind === 'update' && t.status === 'applying');
    const st = useUpdateBusy.getState();
    if (applying) {
      if (!st.busy) start(applying.detail);
      else setProgress(applying.detail, applying.pct);
    } else if (st.busy) {
      // 任务失败 / 被取消 / 已完成（已完成时程序马上会退出）→ 解锁
      finish();
    }
  }, [tasks, start, setProgress, finish]);
}

function startResize(
  e: React.PointerEvent,
  dir: 'bottom' | 'right' | 'left',
  setter: (v: number) => void,
  min: number,
  initial: number
) {
  e.preventDefault();
  const startY = e.clientY;
  const startX = e.clientX;
  const vertical = dir === 'bottom';
  const wsEl = (e.currentTarget as HTMLElement).closest('.workspace') as HTMLElement | null;
  const bottomMax = wsEl ? Math.max(min, wsEl.clientHeight - 60) : Infinity;
  document.body.classList.add(vertical ? 'bc-resizing-ns' : 'bc-resizing-col');
  // v0.4.7 打磨批：改听 pointermove —— 触摸（pointerType='touch'）和鼠标共用同一段逻辑。
  // 只挂 mousemove 的话，触屏笔记本上"按住小横条拖"根本不触发（React 的 onMouseDown 收不到
  // touch 序列，Chrome 在 touch-action:none 下也不再补 compat mouse）。
  const onMove = (ev: PointerEvent) => {
    if (dir === 'bottom') {
      setter(Math.min(bottomMax, Math.max(min, initial + (startY - ev.clientY))));
    } else if (dir === 'right') {
      setter(Math.max(min, initial - (ev.clientX - startX)));
    } else {
      setter(Math.max(min, initial + (ev.clientX - startX)));
    }
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('mouseup', onUp);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('blur', onUp);
    document.body.classList.remove('bc-resizing-ns');
    document.body.classList.remove('bc-resizing-col');
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('mouseup', onUp);
  /**
   * v0.4.7：收尾要"多路兜底"。
   *
   * 用户在窗口外松手（或中途弹出原生对话框）时，`mouseup` 根本不会来 ——
   * `bc-resizing-*` 就永久留在 <body> 上，而它的样式是
   * `body.bc-resizing-* * { user-select: none; cursor: col-resize }`，
   * 结果**全程序所有输入框都点不进去、打不了字**（用户报的"所有输入框又都坏了"）。
   * 除了这里补 pointerup / pointercancel / blur，样式那边也留了输入控件的例外（见 06 号分片）。
   */
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('blur', onUp);
}

// ============ 全局快捷键 + 菜单事件 ============
function useKeyboardShortcuts(
  setView: (v: AppView) => void,
  onOpenShortcuts?: () => void,
  // 当前视图（用 ref 传，不参与依赖）；非 editor 视图里禁用「对画布动手」的快捷键
  viewRef?: { current: AppView }
) {
  useEffect(() => {
    const triggerUndo = () => useScene.getState().undo();
    const triggerRedo = () => useScene.getState().redo();
    const triggerCopy = () => {
      const st = useScene.getState();
      if (st.scene.selectedIds.length > 0) st.copyMany(st.scene.selectedIds);
    };
    const triggerCut = () => {
      const st = useScene.getState();
      if (st.scene.selectedIds.length > 0) st.cutMany(st.scene.selectedIds);
    };
    const triggerPaste = () => {
      const st = useScene.getState();
      const id = st.scene.selectedId;
      if (!st.clipboard) return;
      st.paste(id);
    };
    const triggerDuplicate = () => {
      const st = useScene.getState();
      if (st.scene.selectedId) st.duplicateElement(st.scene.selectedId);
    };
    const triggerDelete = () => {
      const st = useScene.getState();
      if (st.scene.selectedIds.length > 0) st.removeMany(st.scene.selectedIds);
    };
    const triggerSelectAll = () => {
      const st = useScene.getState();
      const ids: string[] = [];
      const walk = (n: any) => {
        for (const c of n.children) {
          if (!c.hidden && !c.locked) ids.push(c.id);
          walk(c);
        }
      };
      walk(st.scene.root);
      st.selectMany(ids);
    };

    // 像素级方向键微调（选中的第一个元素）
    const triggerNudge = (axis: 'x' | 'y', delta: number) => {
      const st = useScene.getState();
      const id = st.scene.selectedId;
      if (!id) return;
      const node = findNode(st.scene.root, id);
      if (!node) return;

      st.beginStyleEdit();
      const pos = node.style.position;
      if (pos === 'absolute' || pos === 'fixed' || pos === 'relative') {
        if (axis === 'x') {
          const curLeft = parseFloat(node.style.left || '0') || 0;
          st.updateStyle(id, { left: Math.round(curLeft + delta) + 'px' });
        } else {
          const curTop = parseFloat(node.style.top || '0') || 0;
          st.updateStyle(id, { top: Math.round(curTop + delta) + 'px' });
        }
      } else {
        // 常规流式元素：微调对应方向的外边距
        if (axis === 'x') {
          const curMargin = parseFloat(node.style.marginLeft || '0') || 0;
          st.updateStyle(id, { marginLeft: Math.round(curMargin + delta) + 'px' });
        } else {
          const curMargin = parseFloat(node.style.marginTop || '0') || 0;
          st.updateStyle(id, { marginTop: Math.round(curMargin + delta) + 'px' });
        }
      }
      st.endStyleEdit();
    };

    const onKey = (e: KeyboardEvent) => {
      // 更新进行中：全局快捷键全部失效（连撤销都不允许，避免半途改数据）
      if (useUpdateBusy.getState().busy) return;
      // 只读快照预览：画布快捷键（保存/导出/删除/微调…）一律不生效
      if (isSnapshotTab(useTabStore.getState().tabs.find((t) => t.id === useTabStore.getState().activeTabId))) return;
      const t = e.target as HTMLElement;
      const inField = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      // 多行文本框 / 可编辑区：正在打字时用户要的是"撤销我刚敲的字" → 让原生撤销优先。
      // 单行 <input>（属性面板那些数值/颜色框）原生撤销没有意义 → 照样走应用撤销。
      const inTextEditor = !!t && (t.tagName === 'TEXTAREA' || t.isContentEditable);

      const mod = e.ctrlKey || e.metaKey;
      const view = viewRef?.current;
      const canvasView = !viewRef || view === 'editor';
      const undoable = canvasView || view === 'table';

      // ——— 撤销 / 重做：编辑器视图 **和表格编辑页** 都要能用 ———
      // 放在"输入框守卫"之前：否则在右侧属性面板的输入框里按 Ctrl+Z 会完全没反应
      //（用户反馈"选中元素后 Ctrl+Z / Ctrl+Y 用不了"就是被这个守卫吃掉的）。
      // 表格编辑页改的是同一棵场景树、走的是同一条撤销栈（applyTableOp → replaceSubtree）。
      //
      // v0.4.6（用户反馈："属性输入框里按 Ctrl+Z，画布变了但数值不变，最终又跳回改之前"）：
      // 原因不是"撤销没生效"，而是**输入框里还压着一次未提交的编辑**：
      //   数字框 focus 时 beginStyleEdit 压了检查点，输入过程中走 updateStyleTransient（画布实时变），
      //   但输入框自己的本地 state 还停在新数字上；撤销把 store 恢复成旧值后，输入框
      //   因为"编辑中不同步"而没跟着变，随后 blur 又把这个旧数字提交回去 —— 看起来就是"跳回去了"。
      // 解法：**先让输入框失焦提交，再撤销**（提交算同一会话，不额外压栈），撤销就撤到编辑前那一步。
      const blurField = () => {
        const ae = document.activeElement as HTMLElement | null;
        if (ae && ae !== document.body && inField) ae.blur();
      };
      if (undoable && !inTextEditor && mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); blurField(); triggerUndo(); return; }
      if (undoable && !inTextEditor && mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); blurField(); triggerRedo(); return; }

      if (inField) return;

      // ——— 应用级快捷键：任何视图都生效（不碰画布数据）———
      if (mod && e.key === ',') { e.preventDefault(); setView('settings'); return; }
      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        useTabStore.getState().newTab();
        setView('editor');
        return;
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent(e.shiftKey ? 'menu:save-project-as' : 'menu:save-project'));
        return;
      }
      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('menu:open-project'));
        return;
      }
      if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('bc:export-html'));
        return;
      }
      // 快捷键速查表
      if ((e.key === '?' || (e.shiftKey && e.key === '/')) && !mod) {
        e.preventDefault();
        onOpenShortcuts?.();
        return;
      }

      // ——— 以下都是"对画布动手"的快捷键：只在编辑器视图里生效 ———
      // 表格编辑器 / 设置 / 项目中心 / 更新页各有自己的键位；在这里放行，Del、Ctrl+A
      // 之类会打到画布上（实测：在表格编辑器里按 Del 会把之前选中的表格删掉，看起来像"随机删表"）。
      if (!canvasView) return;

      if (mod && e.key.toLowerCase() === 'c') { e.preventDefault(); triggerCopy(); return; }
      if (mod && e.key.toLowerCase() === 'x') { e.preventDefault(); triggerCut(); return; }
      if (mod && e.key.toLowerCase() === 'v') { e.preventDefault(); triggerPaste(); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); triggerDuplicate(); return; }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); triggerSelectAll(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); triggerDelete(); return; }
      if (e.key === 'Escape') { e.preventDefault(); useScene.getState().selectElement(null); return; }

      // 方向键微调
      const step = e.shiftKey ? 10 : 1;
      if (e.key === 'ArrowUp') { e.preventDefault(); triggerNudge('y', -step); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); triggerNudge('y', step); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); triggerNudge('x', -step); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); triggerNudge('x', step); return; }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [setView, onOpenShortcuts]);
}

function usePersistentState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [state, setStateRaw] = useState<T>(() => {
    try {
      const s = localStorage.getItem(key);
      return s ? JSON.parse(s) as T : initial;
    } catch { return initial; }
  });
  const setState = (v: T) => {
    setStateRaw(v);
    try { localStorage.setItem(key, JSON.stringify(v)); } catch {}
  };
  return [state, setState];
}
