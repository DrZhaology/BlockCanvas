// ============================================================================
// BlockCanvas · 面板布局（左侧 / 底部）的全局单例（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 为什么不能各自 usePersistentState('bc-layout')：
// 那个 hook 是"每个组件自己一份 state + 写 localStorage"，**没有跨组件同步**。
// 以前只有 App 读它，所以看不出来；这一批开始底部面板自己也要知道"我是不是底部布局"
// （决定操作按钮放左列还是内容区），两份 state 就会不同步（在设置里切布局，
// 底部面板还按旧布局画）。
//
// 所以布局收成一个模块级单例：读一次 localStorage，写入时通知所有订阅者。
// 与 portraitPrefs / uiPrefs 同一套写法（低频开关，没必要上 zustand）。
// ============================================================================
import { useEffect, useState } from 'react';

export type PanelLayout = 'left' | 'bottom';

/** 与 App 里原来那个 key 保持一致（用户已有的设置不能丢） */
const KEY = 'bc-layout';

let cur: PanelLayout = 'bottom';
try {
  const raw = localStorage.getItem(KEY);
  // 老数据是 JSON 字符串（usePersistentState 写的）
  const v = raw ? (JSON.parse(raw) as unknown) : null;
  if (v === 'left' || v === 'bottom') cur = v;
} catch { /* 隐私模式 / 脏数据：用默认值 */ }

const subs = new Set<(v: PanelLayout) => void>();

export function panelLayoutNow(): PanelLayout {
  return cur;
}

export function setPanelLayout(next: PanelLayout): void {
  const v: PanelLayout = next === 'left' ? 'left' : 'bottom';
  if (v === cur) return;
  cur = v;
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* 忽略 */ }
  subs.forEach((fn) => fn(cur));
}

export function usePanelLayout(): [PanelLayout, (v: PanelLayout) => void] {
  const [v, setV] = useState<PanelLayout>(cur);
  useEffect(() => {
    subs.add(setV);
    setV(cur);
    return () => { subs.delete(setV); };
  }, []);
  return [v, setPanelLayout];
}