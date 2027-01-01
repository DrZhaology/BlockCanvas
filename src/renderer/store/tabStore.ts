import { create } from 'zustand';
import type { SceneGraph } from '@lib/types';
import { useScene } from './sceneStore';
import { nextFrame } from '@lib/nextFrame';
import { setProjectFilePath } from '@lib/projectDir';
import { applyCanvasDefaults } from '@lib/canvasDefaults';

// BlockCanvas · Windows Notepad 风格多工程标签页状态机 (TabStore)
// - 管理多个同时打开的网页工程标签
// - 自动记录未保存修改状态 (isDirty / • 标记)
// - 自动与 data/session.json 双向同步（关闭程序下次打开秒级原地恢复）

/** 标签种类：普通工程 / 只读快照预览（v0.4.5） */
export type TabKind = 'project' | 'snapshot';

/** 快照预览标签携带的来源信息 */
export interface SnapshotRef {
  /** 快照属于哪个项目（给人看的名字） */
  projectName: string;
  /** 原工程项目文件（绝对路径，可能为空：从"全部项目"列表点开时一定有） */
  projectPath?: string;
  /** 快照文件本身（绝对路径） */
  snapshotPath: string;
  /** 快照时间（ISO） */
  takenAt: string;
}

export interface ProjectTab {
  id: string;
  name: string;
  filePath?: string | null;
  isDirty?: boolean;
  scene: SceneGraph;
  /** 缺省 = 'project'（兼容旧会话） */
  kind?: TabKind;
  /** kind === 'snapshot' 时必填 */
  snapshot?: SnapshotRef;
  /**
   * v0.4.5：**这个标签自己的撤销栈**。
   *
   * 为什么要放在标签上：撤销栈以前只有一份，挂在 sceneStore 的全局 state 上，
   * 而 `switchTab` 走的是 `setScene()` —— 那个动作会把 history 清空。
   * 于是「切到另一个标签再切回来，Ctrl+Z 就没了」。打开工程 / 恢复会话时也一样。
   *
   * 现在：切走前把当前 history 存回旧标签，切进来时把目标标签的 history 装回 sceneStore，
   * 会话恢复（session.json）也把它一起带上 —— 关掉程序再打开，Ctrl+Z 依然有效。
   */
  history?: SceneHistory;
}

/** 撤销栈（与 sceneStore 的 History 结构一致，抽出来避免循环依赖） */
export interface SceneHistory {
  past: SceneGraph[];
  future: SceneGraph[];
}

/** 会话里每个标签最多带多少条撤销记录（session.json 体积上限；工程文件里是 100 条） */
export const SESSION_HISTORY_LIMIT = 20;

/** 取当前 sceneStore 的撤销栈（浅拷贝，避免外部改到内部数组） */
function snapshotHistory(): SceneHistory {
  const h = useScene.getState().history;
  return { past: h.past.slice(), future: h.future.slice() };
}

/** 把撤销栈装回 sceneStore */
function restoreHistory(h?: SceneHistory | null): void {
  useScene.setState({ history: { past: (h?.past ?? []).slice(), future: (h?.future ?? []).slice() } });
}

/** 这个标签是不是"只读快照预览" */
export function isSnapshotTab(tab: ProjectTab | null | undefined): boolean {
  return !!tab && tab.kind === 'snapshot';
}

/**
 * 新建场景 = 空白画布 + **全局画布默认**
 *
 * v0.4.7 第 5 批：设置页新增「画布默认」一节（去掉默认白边 / 重置标题段距）。
 * 那两个开关是"这台编辑器的偏好"，存在 localStorage（见 lib/canvasDefaults.ts），
 * 在这里同步读出来铺到新场景的 quickCss 上 —— 老工程打开时**不走这条路**，
 * 工程里存的值永远优先。
 */
export function createEmptyScene(): SceneGraph {
  return applyCanvasDefaults({
    root: {
      id: 'root',
      type: 'div',
      children: [],
      style: { width: '100%', minHeight: '600px', backgroundColor: '#ffffff' }
    },
    selectedId: null,
    selectedIds: [],
    // v0.4.5：新工程**不再预载**一套全局默认变量。
    // 以前每个新工程都自带同样的 15 个变量，看起来像"变量在项目之间共享"（用户反馈）。
    // 变量现在严格跟着工程走：空工程就是空的，需要默认集时到变量面板点「载入默认集」。
    tokens: []
  });
}

let nextId = 1;
function genTabId() {
  return 'tab-' + Date.now().toString(36) + '-' + (nextId++);
}

/**
 * 判断一个工程是不是「完全空」（v0.4.3）。
 * 用途：新建标签默认 isDirty=true（便于提示保存），但一不小心点出来的空项目
 * 关闭时不该再被拦一道 —— 凡是根容器没有任何子元素、且页面级 CSS / 设计变量
 * 都还是出厂状态的，就是"什么都没做过的空壳"，可以直接关。
 */
export function isEmptyProject(scene: SceneGraph | null | undefined): boolean {
  if (!scene || !scene.root) return true;
  const fresh = createEmptyScene();
  if (scene.root.children.length > 0) return false;
  if (JSON.stringify(scene.root.style ?? {}) !== JSON.stringify(fresh.root.style)) return false;
  const qc = scene.quickCss ?? {};
  for (const v of Object.values(qc)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') return false;
  }
  const be = scene.bodyExtra ?? {};
  for (const v of Object.values(be)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') return false;
  }
  const cur = scene.tokens ?? [];
  const def = fresh.tokens ?? [];
  if (cur.length !== def.length) return false;
  for (const t of cur) {
    const o = def.find((x) => x.name === t.name);
    if (!o || JSON.stringify(o) !== JSON.stringify(t)) return false;
  }
  return true;
}

let syncTimer: number = 0;
let isSwitchingTab = false; // 标记当前是否正处于切 tab 过程中，防止 subscribe 误判 dirty
function debouncePersistSession(get: () => TabState) {
  if (typeof window === 'undefined' || !window.bc) return;
  if (syncTimer) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => {
    const st = get();
    // 准备要存盘的纯数据快照
    // v0.4.5：只读快照标签**不写进会话**——下次启动不该莫名其妙恢复一个"快照预览"，
    // 用户要看快照随时能从「全部项目 → 历史快照」再点开。
    const persistTabs = st.tabs.filter((t) => t.kind !== 'snapshot');
    const payload = {
      activeTabId: persistTabs.some((t) => t.id === st.activeTabId)
        ? st.activeTabId
        : (persistTabs[persistTabs.length - 1]?.id ?? null),
      tabs: persistTabs.map((t) => ({
        id: t.id,
        name: t.name,
        filePath: t.filePath || null,
        isDirty: !!t.isDirty,
        scene: t.id === st.activeTabId ? useScene.getState().scene : t.scene,
        // v0.4.5：撤销栈随会话保存 —— 关掉程序再打开，Ctrl+Z 依然能回退（用户反馈"一直没修好"）。
        // 只保留最近 SESSION_HISTORY_LIMIT 条，避免 session.json 被撑大。
        history: (() => {
          const h = t.id === st.activeTabId ? snapshotHistory() : (t.history ?? { past: [], future: [] });
          return {
            past: h.past.slice(-SESSION_HISTORY_LIMIT),
            future: h.future.slice(0, SESSION_HISTORY_LIMIT)
          };
        })()
      }))
    };
    window.bc.setSession(payload);
  }, 400);
}

interface TabState {
  tabs: ProjectTab[];
  activeTabId: string | null;

  loadSceneSilently: (scene: SceneGraph) => void;
  newTab: (name?: string, scene?: SceneGraph, filePath?: string | null, history?: { past?: SceneGraph[]; future?: SceneGraph[] }, kind?: TabKind, snapshot?: SnapshotRef) => string;
  closeTab: (tabId: string) => boolean;
  switchTab: (tabId: string) => void;
  /**
   * 拖动排序（v0.4.7 第 12 批）：把某个标签移到指定下标。
   * 只重排数组、不切标签、不动场景 —— 拖动过程中会高频调用，必须是纯重排。
   */
  reorderTab: (tabId: string, toIndex: number) => void;
  updateActiveTabScene: (scene: SceneGraph, markDirty?: boolean) => void;
  onSceneChange: (scene: SceneGraph, isContentModified: boolean) => void;
  markActiveTabDirty: (isDirty?: boolean) => void;
  setTabSaved: (tabId: string, filePath: string, name?: string) => void;
  /** 工程文件在磁盘上被重命名后，同步更新打开了它的标签的 filePath */
  renameTabFilePath: (oldPath: string, newPath: string) => void;
  /** 快照覆盖回项目后：把已经打开的那个工程标签同步成新场景（并清掉未保存点） */
  applyRestoredScene: (filePath: string, scene: SceneGraph) => void;
  initFromSession: (session: { activeTabId: string | null; tabs: any[] }) => void;
  /**
   * v0.4.7 第 21 批（用户：「备份 .bcbak 的时候，导入不会有会话保持」）：
   * 把刚恢复出来的会话**并进当前标签栏**，让导入立刻可见。
   *
   * 以前只写 `data/session.json` 等下次启动 —— 但渲染层每次改标签都会把当前标签表
   * 写回去（debouncePersistSession），于是"导入的会话"在下一次任何操作或退出时就被覆盖，
   * 重启后自然一个也不剩。现在导入完直接并进来，之后的持久化就是合并后的状态。
   * 绝不关掉用户正开着的标签：按 filePath / 名字去重，只补没有的。
   */
  mergeSession: (session: { activeTabId: string | null; tabs: any[] }) => number;
}

export const useTabStore = create<TabState>((set, get) => ({
  // v0.4.5：启动时不预置「未命名项目 1」——没有标签就直接进首页（浏览器新标签页的体验）。
  // 会话恢复（initFromSession）拿到上次的标签时会自动填回来。
  tabs: [],
  activeTabId: null,

  // 静默载入场景：切 tab / 打开工程 / 恢复会话都用它 ——
  // setScene 会触发 sceneStore.subscribe，若不打 isSwitchingTab 标记，
  // "打开一个项目"会被误判成"内容修改" → 刚打开就挂着未保存圆点（用户反馈的混淆来源）。
  loadSceneSilently: (scene: SceneGraph) => {
    isSwitchingTab = true;
    useScene.getState().setScene(scene);
    nextFrame(() => { isSwitchingTab = false; });
  },

  newTab: (name, customScene, filePath = null, history, kind = 'project', snapshot) => {
    const st = get();
    const curIndex = st.tabs.length + 1;
    const tabName = name || `未命名项目 ${curIndex}`;
    const scene = customScene || createEmptyScene();
    const newId = genTabId();

    // 先把当前激活标签的 scene 存回 tabs 数组（撤销栈也一起存，切回来还在）
    const curScene = useScene.getState().scene;
    const curHist = snapshotHistory();
    const updatedTabs = st.tabs.map((t) => (t.id === st.activeTabId ? { ...t, scene: curScene, history: curHist } : t));

    const newT: ProjectTab = {
      id: newId,
      name: tabName,
      filePath,
      // 快照预览是只读的，永远不脏；普通工程未保存过就是脏的
      isDirty: kind === 'snapshot' ? false : !filePath,
      scene,
      kind,
      // v0.4.5：撤销栈挂在标签上（切标签 / 关程序再打开都不会丢）
      history: history && Array.isArray(history.past)
        ? { past: history.past.slice(), future: (history.future || []).slice() }
        : { past: [], future: [] },
      ...(snapshot ? { snapshot } : {})
    };

    set({
      tabs: [...updatedTabs, newT],
      activeTabId: newId
    });

    // 让画布渲染器载入新场景（静默：不算内容修改）
    get().loadSceneSilently(scene);
    // v0.4.5：告诉"媒体路径解析器"当前工程在哪 —— 相对路径要靠它算绝对路径
    setProjectFilePath(filePath);
    // 撤销历史随工程保存（v0.4.4）：工程文件里带了 history 节就恢复 ——
    // 下次打开还能 Ctrl+Z 回退到上次关闭前的状态（条数由设置里的阈值控制）
    restoreHistory(newT.history);
    debouncePersistSession(get);
    return newId;
  },

  closeTab: (tabId: string) => {
    const st = get();
    if (st.tabs.length <= 1) {
      // v0.4.4：关掉最后一个标签 → 进入「空页面」状态（一个标签都不留），
      // 不再自动补一个"未命名网页 1"—— 空页面上有大按钮，想开随时开。
      set({ tabs: [], activeTabId: null });
      useScene.getState().setScene(createEmptyScene());
      debouncePersistSession(get);
      return true;
    }

    const idx = st.tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return false;

    const remaining = st.tabs.filter((t) => t.id !== tabId);
    let nextActive = st.activeTabId;

    if (st.activeTabId === tabId) {
      const nextTab = remaining[Math.max(0, idx - 1)] || remaining[0];
      nextActive = nextTab.id;
      // ⚠ v0.4.6 修：这里以前直接 `setScene(nextTab.scene)`，会被 sceneStore 的订阅
      // 判成"内容被修改" → **把刚接管的那个标签标成未保存**（用户看到的是
      // "关掉一个页面，旁边那个突然多了未保存圆点"，紧接着关它又弹保存提示）。
      // 走 loadSceneSilently：它带 isSwitchingTab 标记，切换场景不算修改。
      st.loadSceneSilently(nextTab.scene);
    }

    set({
      tabs: remaining,
      activeTabId: nextActive
    });

    debouncePersistSession(get);
    return true;
  },

  switchTab: (targetTabId: string) => {
    const st = get();
    if (targetTabId === st.activeTabId) return;
    const target = st.tabs.find((t) => t.id === targetTabId);
    if (!target) return;

    // 存下当前 tab 的最新 scene 与撤销栈
    const curScene = useScene.getState().scene;
    const curHist = snapshotHistory();
    const updatedTabs = st.tabs.map((t) => (t.id === st.activeTabId ? { ...t, scene: curScene, history: curHist } : t));

    isSwitchingTab = true;
    set({
      tabs: updatedTabs,
      activeTabId: targetTabId
    });

    useScene.getState().setScene(target.scene);
    // v0.4.5：切标签 = 换工程目录 → 相对路径的解析基准要跟着换
    setProjectFilePath(target.filePath);
    // v0.4.5：把目标标签自己的撤销栈装回来 ——
    // 以前 setScene() 会把 history 清空，所以"切走再切回来 Ctrl+Z 就失效了"。
    restoreHistory(target.history);
    // 等下一帧让 subscribe 走完后再解除标记
    nextFrame(() => { isSwitchingTab = false; });
    debouncePersistSession(get);
  },

  /**
   * 拖动排序（v0.4.7 第 12 批）：把标签移到指定下标。
   * 拖动过程中会高频调用 → 只做数组重排 + 持久化会话，不碰场景/激活标签。
   */
  reorderTab: (tabId: string, toIndex: number) => {
    const st = get();
    const from = st.tabs.findIndex((t) => t.id === tabId);
    if (from < 0) return;
    const to = Math.max(0, Math.min(st.tabs.length - 1, toIndex));
    if (to === from) return;
    const next = st.tabs.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    set({ tabs: next });
    debouncePersistSession(get);
  },

  updateActiveTabScene: (scene: SceneGraph, markDirty = false) => {
    set((st) => {
      const tabs = st.tabs.map((t) =>
        t.id === st.activeTabId
          ? { ...t, scene, isDirty: markDirty ? true : t.isDirty }
          : t
      );
      return { tabs };
    });
    debouncePersistSession(get);
  },

  // onSceneChange：由 sceneStore.subscribe 触发。
  // 核心逻辑：只有真正的内容变更才改 isDirty；切换 tab 时的 setScene 不触脏。
  onSceneChange: (scene: SceneGraph, isContentModified: boolean) => {
    set((st) => {
      const curTab = st.tabs.find((t) => t.id === st.activeTabId);
      if (!curTab) return st;
      // 只在真正有内容修改时更新 dirty 状态
      const newDirty = isContentModified ? true : curTab.isDirty;
      return {
        tabs: st.tabs.map((t) =>
          t.id === st.activeTabId ? { ...t, scene, isDirty: newDirty } : t
        )
      };
    });
    debouncePersistSession(get);
  },

  markActiveTabDirty: (isDirty = true) => {
    set((st) => {
      const tabs = st.tabs.map((t) => (t.id === st.activeTabId ? { ...t, isDirty } : t));
      return { tabs };
    });
    debouncePersistSession(get);
  },

  setTabSaved: (tabId: string, filePath: string, name?: string) => {
    set((st) => {
      const pName = name || filePath.replace(/^.*[\\/]/, '').replace(/\.bcproj$/i, '');
      const curScene = useScene.getState().scene;
      const tabs = st.tabs.map((t) =>
        t.id === tabId
          ? { ...t, filePath, name: pName, isDirty: false, scene: t.id === st.activeTabId ? curScene : t.scene }
          : t
      );
      return { tabs };
    });
    // v0.4.5：第一次保存后工程才有目录 → 相对路径的解析基准要更新（否则仍是"未保存"状态）
    if (get().activeTabId === tabId) setProjectFilePath(filePath);
    debouncePersistSession(get);
  },

  renameTabFilePath: (oldPath: string, newPath: string) => {
    const norm = (p: string) => String(p || '').replace(/[\\/]+/g, '/').toLowerCase();
    set((st) => ({
      tabs: st.tabs.map((t) =>
        t.filePath && norm(t.filePath) === norm(oldPath) ? { ...t, filePath: newPath } : t
      )
    }));
    debouncePersistSession(get);
  },

  // 快照覆盖回项目：如果原工程此刻正开着，直接把它的场景换掉（撤销栈清空、未保存点清掉），
  // 否则用户会看到"磁盘已经回退，画布还是旧内容"。
  applyRestoredScene: (filePath: string, scene: SceneGraph) => {
    const norm = (p: string) => String(p || '').replace(/[\\/]+/g, '/').toLowerCase();
    const st = get();
    const target = st.tabs.find((t) => t.filePath && norm(t.filePath) === norm(filePath));
    if (!target) return;
    set({
      tabs: st.tabs.map((t) => (t.id === target.id ? { ...t, scene, isDirty: false } : t))
    });
    if (st.activeTabId === target.id) {
      isSwitchingTab = true;
      useScene.getState().setScene(scene);
      useScene.setState({ history: { past: [], future: [] } });
      nextFrame(() => { isSwitchingTab = false; });
    }
    debouncePersistSession(get);
  },

  initFromSession: (session: { activeTabId: string | null; tabs: any[] }) => {
    if (!session || !Array.isArray(session.tabs)) return;
    // 空会话（上次退出时关掉了所有标签）→ 恢复成「空页面」状态，不自动补标签
    if (session.tabs.length === 0) {
      set({ tabs: [], activeTabId: null });
      useScene.getState().setScene(createEmptyScene());
      return;
    }
    const loadedTabs: ProjectTab[] = session.tabs.map((t, idx) => ({
      id: t.id || genTabId(),
      name: t.name || `未命名网页 ${idx + 1}`,
      filePath: t.filePath || null,
      isDirty: !!t.isDirty,
      scene: t.scene || createEmptyScene(),
      // v0.4.5：撤销栈随会话恢复（老会话没有这个字段 → 空栈，行为与以前一致）
      history: t.history && Array.isArray(t.history.past)
        ? { past: t.history.past, future: Array.isArray(t.history.future) ? t.history.future : [] }
        : { past: [], future: [] }
    }));

    const activeId = (session.activeTabId && loadedTabs.some((x) => x.id === session.activeTabId))
      ? session.activeTabId
      : loadedTabs[0].id;

    const activeTab = loadedTabs.find((x) => x.id === activeId) || loadedTabs[0];

    set({
      tabs: loadedTabs,
      activeTabId: activeId
    });

    get().loadSceneSilently(activeTab.scene);
    // v0.4.5：会话恢复也要把"工程目录"带上，否则相对路径的图会全部失效
    setProjectFilePath(activeTab.filePath);
    // 关键：loadSceneSilently → setScene() 会把 history 清空，所以必须**在它之后**装回来。
    // 这正是用户说的「说了保存最近的 100 个 Ctrl+Z / Ctrl+Y，但重新打开完全无法执行」——
    // 历史其实写进了 history.json（工程容器）与会话，只是一直没有人在"载入场景之后"把它装回去。
    restoreHistory(activeTab.history);
  },

  mergeSession: (session) => {
    if (!session || !Array.isArray(session.tabs) || session.tabs.length === 0) return 0;
    const keyOf = (t: { filePath?: string | null; name?: string }) =>
      (t.filePath
        ? String(t.filePath).replace(/^.*[\\/]/, '').toLowerCase()
        : `name:${String(t.name ?? '').toLowerCase()}`);
    const seen = new Set(get().tabs.map((t) => keyOf(t)));
    let added = 0;
    for (const t of session.tabs) {
      if (!t || typeof t !== 'object') continue;
      const k = keyOf(t);
      if (k === 'name:' || seen.has(k)) continue;
      const scene = t.scene && typeof t.scene === 'object' && (t.scene as { root?: unknown }).root
        ? ({ tokens: [], globalCss: '', ...(t.scene as Record<string, unknown>) } as unknown as SceneGraph)
        : null;
      if (!scene) continue;   // 没有场景数据的索引条目（桌面端轻量索引）跳过
      seen.add(k);
      try {
        get().newTab(
          String(t.name || '未命名网页'),
          scene,
          typeof t.filePath === 'string' && t.filePath ? t.filePath : null,
          t.history && Array.isArray(t.history.past) ? t.history : undefined
        );
        added += 1;
      } catch {
        /* 单条会话坏了不该让整次导入炸掉界面 */
      }
    }
    // 尽量切到备份里"当时激活"的那个（newTab 生成新 id，只能按名字对）
    const wantName = session.tabs.find((t) => t.id === session.activeTabId)?.name;
    if (wantName) {
      const hit = get().tabs.find((x) => x.name === wantName);
      if (hit) get().switchTab(hit.id);
    }
    return added;
  }
}));

if (typeof window !== 'undefined') {
  const store = (window as any).__tabStore = useTabStore;
  // 暴露内部防抖标记供 sceneStore.subscribe 判断是否正处于切 tab 过程中
  Object.defineProperty(store, '__isSwitchingTab', {
    get: () => isSwitchingTab,
    configurable: true
  });
}
