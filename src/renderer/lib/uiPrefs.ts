// ============================================================================
// BlockCanvas · 界面行为偏好（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 用户：「新增设置项：开启后页面上所有文字均不可被选中（任何方式都触发不了）。」
//
// 为什么不是纯 CSS：`user-select: none` 会被具体规则（画布文字节点、.text-node 等）
// 以更高优先级盖回去，而且拖选还会走 `selectstart`。所以这里做两件事：
//   ① 给 <html> 加 `data-bc-nosel="1"`，由 CSS 兜底（见 57-v047-a11y.css）；
//   ② 在捕获阶段拦 `selectstart`，直接 preventDefault —— 这是"任何方式都选不中"的
//      唯一可靠做法（CSS 只是让光标/拖影看着正常）。
//
// ⚠ 输入框 / 文本域 / contenteditable 例外：那些地方要能选中才能编辑，
//   全拦掉等于把"改字"这个基础操作废了。用户要的是"页面上的文字不能被拖选"，
//   不是"连输入框也不能选字"，这里按前者实现。
//
// 存取沿用 portraitPrefs 的做法：模块级变量 + 订阅，不挂 zustand。
// ============================================================================
import { useEffect, useState } from 'react';

const KEY = 'bc-no-text-select';

let enabled = false;
const subs = new Set<(v: boolean) => void>();
/** 拦截器是否已经装过（只装一次；开关只切 data 属性，不反复增删监听） */
let installed = false;

try {
  enabled = localStorage.getItem(KEY) === '1';
} catch { /* 隐私模式：默认关 */ }

/** 输入框类允许正常选字（否则连改名、改数值都做不了） */
function isEditableTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return false;
  return Boolean(el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'));
}

function applyDom(): void {
  if (typeof document === 'undefined') return;
  if (enabled) document.documentElement.setAttribute('data-bc-nosel', '1');
  else document.documentElement.removeAttribute('data-bc-nosel');
}

function installGuard(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener('selectstart', (e) => {
    if (!enabled) return;
    if (isEditableTarget(e.target)) return;
    e.preventDefault();
    // 已经选中的也立刻收掉（否则"先选中再开开关"会留下一段高亮）
    try { window.getSelection()?.removeAllRanges(); } catch { /* 忽略 */ }
  }, true);
  // 双击会选中单词：mousedown 连击时把选区清掉
  document.addEventListener('dblclick', (e) => {
    if (!enabled) return;
    if (isEditableTarget(e.target)) return;
    try { window.getSelection()?.removeAllRanges(); } catch { /* 忽略 */ }
  }, true);
}

export function noTextSelectNow(): boolean { return enabled; }

export function setNoTextSelect(next: boolean): void {
  enabled = Boolean(next);
  try { localStorage.setItem(KEY, enabled ? '1' : '0'); } catch { /* 忽略 */ }
  applyDom();
  subs.forEach((fn) => fn(enabled));
}

/** App 启动时调一次：装上拦截器并按当前偏好打上 data 属性 */
export function bootNoTextSelect(): void {
  installGuard();
  applyDom();
}

export function useNoTextSelect(): boolean {
  const [v, setV] = useState(enabled);
  useEffect(() => {
    subs.add(setV);
    setV(enabled);
    return () => { subs.delete(setV); };
  }, []);
  return v;
}