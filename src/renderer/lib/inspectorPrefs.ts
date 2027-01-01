// BlockCanvas · 右侧面板全局偏好（v0.4.7 第 23 批 · #9）
// localStorage 键：
//   bc-inspector-no-record      '0' = 关闭（保留每元素记忆）；默认开 = 不记录各元素板块开关
//   bc-inspector-always-identity '0' = 关闭；默认开 = 未设置选择器的元素始终展开「选择器与标识」
//   bc-inspector-sec-open       JSON：全局默认各板块开合
//   bc-inspector-sec-order      JSON：全局板块顺序（设置面板拖动）
import type { SceneElement } from '@lib/types';
import { useEffect, useState } from 'react';

export type InspectorSecKey = 'identity' | 'layout' | 'css' | 'pseudo';
export const INSPECTOR_SEC_LIST: { key: InspectorSecKey; label: string; desc: string }[] = [
  { key: 'identity', label: '选择器与标识', desc: '类名 / ID / 属性' },
  { key: 'layout', label: '快捷助手（布局 / 文字渐变）', desc: 'Flex & Grid / 文字渐变' },
  { key: 'css', label: 'CSS 样式属性', desc: '颜色、字体、间距等属性卡片' },
  { key: 'pseudo', label: '交互状态（伪类）', desc: ':hover / :active / :focus' }
];
export const DEFAULT_OPEN: Record<InspectorSecKey, boolean> = { identity: true, layout: false, css: false, pseudo: false };

function readBool(key: string, def: boolean): boolean {
  try { const v = localStorage.getItem(key); return v === null ? def : v !== '0'; } catch { return def; }
}
export function readInspectorPrefs(): { noRecord: boolean; alwaysOpenIdentity: boolean; open: Record<InspectorSecKey, boolean>; order: InspectorSecKey[] } {
  let open = { ...DEFAULT_OPEN };
  let order = INSPECTOR_SEC_LIST.map((x) => x.key);
  try {
    const o = JSON.parse(localStorage.getItem('bc-inspector-sec-open') || 'null');
    if (o && typeof o === 'object') {
      for (const k of Object.keys(DEFAULT_OPEN) as InspectorSecKey[]) if (typeof o[k] === 'boolean') open[k] = o[k];
    }
    const arr = JSON.parse(localStorage.getItem('bc-inspector-sec-order') || 'null');
    if (Array.isArray(arr)) {
      const seen = new Set<InspectorSecKey>();
      const nx: InspectorSecKey[] = [];
      for (const k of arr) if (typeof k === 'string' && (DEFAULT_OPEN as Record<string, boolean>)[k] !== undefined && !seen.has(k as InspectorSecKey)) { seen.add(k as InspectorSecKey); nx.push(k as InspectorSecKey); }
      for (const k of Object.keys(DEFAULT_OPEN) as InspectorSecKey[]) if (!seen.has(k)) nx.push(k);
      order = nx;
    }
  } catch { /* ignore */ }
  return { noRecord: readBool('bc-inspector-no-record', true), alwaysOpenIdentity: readBool('bc-inspector-always-identity', true), open, order };
}
export function emitInspectorPrefsChanged(): void {
  try { window.dispatchEvent(new Event('bc:inspector-prefs-changed')); } catch { /* ignore */ }
}
export function elementHasSelector(el: SceneElement): boolean {
  return Boolean((el.attrs?.className || '').trim() || (el.attrs?.id || '').trim() || (el.attrs?.relSelector || '').trim());
}

/** 订阅全局偏好变化（设置页改动后，右侧面板立即按新顺序 / 新默认开合渲染） */
export function useInspectorPrefs() {
  const [prefs, setPrefs] = useState(readInspectorPrefs);
  useEffect(() => {
    const sync = () => setPrefs(readInspectorPrefs());
    window.addEventListener('bc:inspector-prefs-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('bc:inspector-prefs-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return prefs;
}
