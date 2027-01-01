// ============================================================================
// BlockCanvas · 顶部菜单的触发方式（v0.4.7 第 15 批）
// ----------------------------------------------------------------------------
// 用户：「顶部菜单栏的触发方式要能在设置里选，默认悬停展开，也可以改成点击展开。」
//
// 为什么做成模块级单例 + 订阅（而不是 zustand/store）：和 uiPrefs（文字不可选中）、
// portraitPrefs 一样 —— 这只影响本机操作习惯，不写进工程文件、不该让画布变脏，
// 也不值得为它引入一份全局状态；标题栏与设置页各订阅一次即可。
// ============================================================================
import { useEffect, useState } from 'react';

/** hover = 鼠标停上去就展开（默认，第 14 批的手感）；click = 点一下才展开 */
export type MenuTrigger = 'hover' | 'click';

const KEY = 'bc-menu-trigger';

let current: MenuTrigger = 'hover';
const subs = new Set<(v: MenuTrigger) => void>();

try {
  const saved = localStorage.getItem(KEY);
  if (saved === 'click' || saved === 'hover') current = saved;
} catch { /* 隐私模式下用默认值 */ }

export function menuTriggerNow(): MenuTrigger { return current; }

export function setMenuTrigger(next: MenuTrigger): void {
  current = next === 'click' ? 'click' : 'hover';
  try { localStorage.setItem(KEY, current); } catch { /* 忽略 */ }
  subs.forEach((fn) => fn(current));
}

export function useMenuTrigger(): MenuTrigger {
  const [v, setV] = useState(current);
  useEffect(() => {
    subs.add(setV);
    setV(current);
    return () => { subs.delete(setV); };
  }, []);
  return v;
}