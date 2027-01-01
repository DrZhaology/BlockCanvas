// ============================================================================
// BlockCanvas · 统一的进出场机制（v0.4.7 第 9 批）
// ----------------------------------------------------------------------------
// 用户原话：「很多全局弹窗都没有动画，或者不统一，这一轮动画一定统一，如果后续又有弹窗，
//            试着复用。不要每个弹窗都要反复写 css 样式。」
//
// 所以这里只做两件事：
//   1. `usePresence(open)`：把"卸载"推迟到出场动画结束（否则节点先没了，动画根本播不出来）；
//      连续两个弹窗时后一个会取消正在进行的出场 → 遮罩不会"关一下又回来"。
//   2. 一套通用的 CSS 类（styles/52-v047-motion.css）：
//        .bc-mx-scrim       遮罩：淡入淡出
//        .bc-mx-dialog      对话框：淡入 + 轻微上浮/缩放
//        .bc-mx-pop         从锚点弹出的小面板（右键菜单 / 下拉）：缩放 + 淡入
//        .bc-mx-media       全屏媒体：淡入 + 轻微放大
//      用法：给元素加类，并按 `data-state="open" | "closing"` 切换状态。
//      新弹窗**只加类、不写 keyframes**；要新形态就先加到这里来，别在组件里各写一套。
//
// 时长统一走 `--dur-*`（120 / 180 / 260ms 档），并且尊重"减少动态效果"
// （`html[data-bc-anim='off']` 由性能总督写，`prefers-reduced-motion` 由系统给）。
// ============================================================================
import { useEffect, useRef, useState } from 'react';

/** 出场时长（要 ≥ CSS 里对应动画的时长；差太多会"挂住半帧"或"提前消失"） */
export const MX_EXIT_MS = 150;

export type PresenceState = 'open' | 'closing';

/**
 * 让"关闭"也播得完：open 变 false 后先标 closing，等 EXIT_MS 再真正卸载。
 * 重新 open 时立刻取消出场（这就是"连续两个确认框遮罩不闪"的关键）。
 */
export function usePresence(open: boolean, exitMs = MX_EXIT_MS): {
  mounted: boolean;
  state: PresenceState;
} {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<PresenceState>(open ? 'open' : 'closing');
  const timer = useRef(0);

  useEffect(() => {
    window.clearTimeout(timer.current);
    if (open) {
      setMounted(true);
      setState('open');
      return;
    }
    if (!mounted) return;
    setState('closing');
    timer.current = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(timer.current);
  }, [open, exitMs, mounted]);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { mounted, state };
}

/** 动画是否该播（性能总督 / 系统"减少动态效果"） */
export function motionAllowed(): boolean {
  try {
    if (document.documentElement.getAttribute('data-bc-anim') === 'off') return false;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  } catch { /* 忽略 */ }
  return true;
}