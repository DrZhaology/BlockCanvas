// BlockCanvas · 全局遮罩单例宿主（v0.4.7 第 10 批）
// 整个页面只挂这一层遮罩：所有弹窗通过 useOverlayScrim 计数，它永远不卸载、只用 opacity 过渡，
// 所以"两个弹窗之间的黑屏闪一下"从根上不可能发生。详见 lib/overlay.ts 的文件头。
import { useEffect, useState } from 'react';
import { subscribeOverlay } from '@lib/overlay';

export function OverlayScrim() {
  const [on, setOn] = useState(false);
  useEffect(() => subscribeOverlay(setOn), []);
  return <div className="bc-global-scrim" data-on={on ? '1' : '0'} aria-hidden="true" />;
}