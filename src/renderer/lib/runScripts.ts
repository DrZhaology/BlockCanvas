// ============================================================================
// BlockCanvas · "脚本是否运行"全局开关（v0.4.7 第 5 轮）
// ----------------------------------------------------------------------------
// 用户：「JS 直接默认运行，可以通过按钮关闭，放到工具栏。」
//
// 语义：控制**编辑器画布**里是否执行脚本（含第三方嵌入的脚本）。
//   · 默认「开」：画布按真实效果渲染；
//   · 关闭后：画布里的 <iframe> 去掉 allow-scripts（第三方脚本不跑），
//     后续页面级脚本（HTML 逆向导入）也会据此跳过执行；
//   · 预览 / 导出**永远按真实站点运行** —— 那是最终成品，不受这个开关影响。
//
// 用轻量订阅实现，避免把它塞进 scene（不需要进撤销栈、不需要随工程存）。
// ============================================================================
import { useEffect, useState } from 'react';

const KEY = 'bc-run-scripts';

let state: boolean = (() => {
  try { const v = localStorage.getItem(KEY); return v === null ? true : v === '1'; } catch { return true; }
})();
const subs = new Set<() => void>();

export function getRunScripts(): boolean { return state; }

export function setRunScripts(v: boolean) {
  state = v;
  try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* ignore */ }
  subs.forEach((f) => f());
}

export function toggleRunScripts() { setRunScripts(!state); }

export function useRunScripts(): boolean {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((x) => x + 1);
    subs.add(f);
    return () => { subs.delete(f); };
  }, []);
  return state;
}

/** 画布用：脚本关闭时把 allow-scripts 从 sandbox 里去掉 */
export function sandboxForCanvas(sb: string | undefined): string | undefined {
  if (state) return sb;
  if (!sb) return undefined;
  const cleaned = sb.replace(/\ballow-scripts\b/g, '').replace(/\s+/g, ' ').trim();
  return cleaned || undefined;
}
