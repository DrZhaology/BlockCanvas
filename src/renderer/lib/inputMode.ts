// BlockCanvas · 输入方式（v0.4.6 · 与"外壳布局"正交的第二个轴）
//
// 为什么要有这个文件：以前 `.app` 上只有一个 `data-shell`，它同时决定了
//   ① 布局（面板并排还是抽屉）—— 该由**宽度**决定
//   ② 交互（点按目标多大、是否装滑动手势、悬停才现的控件）—— 该由**设备能力**决定
// 宽度不是输入方式的代理，两个立刻能复现的错配：
//   · 1280px 的 iPad 横放：够宽（布局该是 split），但没有鼠标、没有 hover
//     → Alt 悬停才出的吸附墙和定界框在触摸屏上**永远调不出来**
//   · 700px 的桌面窄窗：布局该是 stack，但有鼠标和 Alt
//     → 硬塞 44px 触摸目标和 420ms 长按，鼠标用户只觉得"要点两下"
//
// 所以把输入拆成独立轴，用**能力查询**判断，不用宽度猜。
// 详细论证见 docs/架构-横竖屏与输入模式.md。
//
// ⚠ 判定规则要保守：带触摸屏的 Windows 笔记本（maxTouchPoints = 10）
//   主输入仍然是鼠标/触控板，`hover: hover` + `pointer: fine` 成立 → 判 pointer。
//   只有"明确没有悬停能力"（hover: none）才认触摸，否则整个桌面端都会变粗。

export type InputMode = 'pointer' | 'touch';

/** 首选判据：粗指针 + 无悬停 = 手机/平板 */
const COARSE_QUERY = '(hover: none) and (pointer: coarse)';
/** 兜底判据：只证明"没有悬停"，还要叠加 maxTouchPoints 才认触摸 */
const NO_HOVER_QUERY = '(hover: none)';

function matches(q: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(q).matches;
}

/**
 * 当前输入方式。`pointer` = 有精确指针且能悬停（鼠标/触控板），`touch` = 手指优先。
 * 这是**读一次**的版本，给事件回调与非渲染逻辑用；组件里请用 `useInputMode()`。
 */
export function inputModeNow(): InputMode {
  if (typeof window === 'undefined') return 'pointer';
  if (matches(COARSE_QUERY)) return 'touch';
  // 有些 WebView 报 pointer 不准，但 (hover: none) 与 maxTouchPoints 是准的。
  // 必须两个条件同时成立才判触摸 —— 只靠 maxTouchPoints 会把触摸屏笔记本一起判掉。
  const touchPoints = typeof navigator === 'undefined' ? 0 : (navigator.maxTouchPoints ?? 0);
  if (touchPoints > 0 && matches(NO_HOVER_QUERY)) return 'touch';
  return 'pointer';
}

/**
 * 「这台机器**有手指**吗」（v0.4.8 · 与"首选输入方式"分开的第三个判断）。
 *
 * 为什么不能直接复用 `inputModeNow()`：它是"主输入是什么"。
 * 带触摸屏的 Windows 笔记本主输入仍然是鼠标/触控板（hover: hover + pointer: fine）
 * → 判 `pointer`，这是**对的**（界面不该变粗）；但这台机器**同时也能用手指点**，
 * 手指点在画布上就该走触摸手势，而不是"鼠标语义的一滑就框选"。
 * 所以触摸能力要单独判断，具体某个操作走哪条路再看**那次事件本身的 pointerType**。
 *
 * 用户原话（v0.4.8）：「检测竖屏横屏和触屏还是鼠标应该是分开的，适配一下横屏的时候
 * 也能用触屏操作，也就是把两种完全分开检测，解除竖屏-触屏，横屏-鼠标的锁定。」
 */
export function touchCapableNow(): boolean {
  if (typeof navigator === 'undefined') return false;
  const touchPoints = navigator.maxTouchPoints ?? 0;
  if (touchPoints > 0) return true;
  // 少数环境（老 WebView / 部分安卓 WebView）maxTouchPoints 报 0，但粗指针是真的
  return matches(COARSE_QUERY);
}

/**
 * 订阅输入方式。用 matchMedia 的 change 事件，只在**换设备/插拔外设/翻转模式**时触发，
 * 不会像 resize 那样逐帧 setState。
 *
 * 为什么同时监听两条查询：兜底分支依赖 (hover: none) 与 maxTouchPoints 的组合，
 * 只监听 COARSE_QUERY 会在"粗指针但不是 coarse"的设备上漏掉切换。
 */
import { useEffect, useState } from 'react';

export function useInputMode(): InputMode {
  const [mode, setMode] = useState<InputMode>(() => inputModeNow());

  useEffect(() => {
    const sync = () => setMode(inputModeNow());
    sync();
    const queries = [COARSE_QUERY, NO_HOVER_QUERY].map((q) => window.matchMedia(q));
    const cleanups: Array<() => void> = [];
    for (const mq of queries) {
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', sync);
        cleanups.push(() => mq.removeEventListener('change', sync));
      } else {
        // 老 Chromium 的 fallback（addListener 已废弃但还可用）
        mq.addListener(sync);
        cleanups.push(() => mq.removeListener(sync));
      }
    }
    return () => cleanups.forEach((fn) => fn());
  }, []);

  return mode;
}

/**
 * 订阅「这台机器有没有手指」。
 *
 * 复用 `useInputMode` 同样的两条 media query 作为"变了的信号"：
 * 真机上 maxTouchPoints 不会变，但**触摸模拟 / 二合一设备插拔键盘**会同时改变
 * hover/pointer 能力，那时必须重新判断一次（否则横屏平板插上键盘后还留着触摸手柄）。
 */
export function useTouchCapable(): boolean {
  const [on, setOn] = useState<boolean>(() => touchCapableNow());

  useEffect(() => {
    const sync = () => setOn(touchCapableNow());
    sync();
    const queries = [COARSE_QUERY, NO_HOVER_QUERY].map((q) => window.matchMedia(q));
    const cleanups: Array<() => void> = [];
    for (const mq of queries) {
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', sync);
        cleanups.push(() => mq.removeEventListener('change', sync));
      } else {
        mq.addListener(sync);
        cleanups.push(() => mq.removeListener(sync));
      }
    }
    return () => cleanups.forEach((fn) => fn());
  }, []);

  return on;
}

// ============================================================================
// v0.4.8 · 「现在这一次操作是用什么」—— 与上面三个判断都不同
// ----------------------------------------------------------------------------
// 用户原话：
//   「只有检测到现在是触屏操作才显示这个按钮，没有就不显示……如果切换到鼠标操作了，
//     按钮直接消失，同时关闭这个模式。」
//
// 前面 inputMode / touchCapable 回答的是「设备首选什么」「有没有手指」；
// 这里回答的是「**刚才那一下**是手指还是鼠标」：触摸屏笔记本上两者会来回切。
// 只看 pointer 事件的 pointerType：
//   · touch / pen → touch（手指、手写笔都走触摸这套）
//   · mouse       → pointer（鼠标 / 触控板；也包含触控板滚动时伴随的移动）
// 不监听 wheel：触屏在面板上滑动时，浏览器有时也会派发 wheel，会被误判成鼠标。
// ============================================================================
export type ActiveInput = 'pointer' | 'touch';

let activeInput: ActiveInput | null = null;
let activeInputTracking = false;
const activeInputSubs = new Set<(m: ActiveInput) => void>();

function classifyPointer(pointerType: string): ActiveInput | null {
  if (pointerType === 'touch' || pointerType === 'pen') return 'touch';
  if (pointerType === 'mouse') return 'pointer';
  return null;
}

function setActiveInput(next: ActiveInput): void {
  if (activeInput === next) return;
  activeInput = next;
  activeInputSubs.forEach((fn) => fn(next));
}

/** 当前这次操作来自哪里（没有操作过时退回设备首选输入） */
export function activeInputNow(): ActiveInput {
  if (!activeInput) activeInput = inputModeNow();
  return activeInput;
}

function installActiveInputTracking(): void {
  if (activeInputTracking || typeof window === 'undefined') return;
  activeInputTracking = true;
  const onPointer = (e: PointerEvent) => {
    const k = classifyPointer(e.pointerType);
    if (k) setActiveInput(k);
  };
  window.addEventListener('pointerdown', onPointer, true);
  window.addEventListener('pointermove', onPointer, { capture: true, passive: true });
}

/**
 * 订阅「这次操作是手指还是鼠标」。
 * 换了输入方式立刻通知；仅同一方式内部移动不会触发 React 重渲染。
 */
export function useActiveInput(): ActiveInput {
  const [mode, setMode] = useState<ActiveInput>(() => activeInputNow());
  useEffect(() => {
    installActiveInputTracking();
    const sub = (m: ActiveInput) => setMode(m);
    activeInputSubs.add(sub);
    setMode(activeInputNow());
    return () => { activeInputSubs.delete(sub); };
  }, []);
  return mode;
}
