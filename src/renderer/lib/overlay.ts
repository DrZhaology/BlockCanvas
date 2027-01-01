// ============================================================================
// BlockCanvas · 全局遮罩单例（v0.4.7 第 10 批）
// ----------------------------------------------------------------------------
// 用户连着两次说：「两个连在一起的弹窗，中间的黑色遮罩会关一下又回来 / 好像会变黑」。
//
// 根因不在动画时长，而在**遮罩的归属**：每个弹窗都自己画一层遮罩，
// 弹窗 A 卸载 → 遮罩消失 → 弹窗 B 挂载 → 遮罩出现，中间必然有一帧露出页面底色。
// 两个弹窗还可能来自不同宿主（TabCloseGuard 一套、ConfirmHost 一套），
// 再怎么调动画也挡不住这一帧。
//
// 所以遮罩必须是**单例**：页面里只有一层 `.bc-global-scrim`，
// 谁打开就 +1、关闭就 -1；计数归零后再多显示 220ms（覆盖"下一个弹窗马上就来"的间隙），
// 之后用 opacity 过渡淡出。它**永远不卸载**，所以不会有任何一帧没有遮罩。
//
// 用法：弹窗里调 `useOverlayScrim(active)`（active 用 `presence.mounted`，出场期间也算），
// 然后把自己那层 scrim 的背景改成透明（只保留点击拦截/居中），见 52-v047-motion.css。
// ============================================================================
import { useEffect } from 'react';

const HOLD_MS = 220;

let holders = 0;
let hideTimer = 0;
let visible = false;
const subs = new Set<(on: boolean) => void>();

function notify(): void {
  for (const fn of subs) {
    try { fn(visible); } catch { /* 忽略 */ }
  }
}

export function isOverlayVisible(): boolean {
  return visible;
}

/** 打开一层（返回 release 函数，幂等） */
export function holdOverlay(): () => void {
  holders += 1;
  window.clearTimeout(hideTimer);
  if (!visible) { visible = true; notify(); }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders = Math.max(0, holders - 1);
    if (holders > 0) return;
    // 计数归零：再撑一小会儿。下一个弹窗如果马上来，会清掉这个定时器 —— 遮罩全程不消失
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      visible = false;
      notify();
    }, HOLD_MS);
  };
}

export function subscribeOverlay(fn: (on: boolean) => void): () => void {
  subs.add(fn);
  fn(visible);
  return () => { subs.delete(fn); };
}

/** 弹窗里用：active 为真期间占住全局遮罩 */
export function useOverlayScrim(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const release = holdOverlay();
    return release;
  }, [active]);
}