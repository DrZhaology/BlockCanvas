// ============================================================================
// BlockCanvas · 素材相关偏好（v0.4.7 第 10 批）
// ----------------------------------------------------------------------------
// 用户：「大于 0.5MB 时问一下，同时设置里面加入这个阈值，可以输入设置，可以输入小数。」
// 存在 localStorage（`bc-asset-compress-mb`），设置页与素材面板共用这一个读法。
// ============================================================================
const KEY = 'bc-asset-compress-mb';
/** 默认 0.5MB */
export const DEFAULT_COMPRESS_MB = 0.5;

export function readCompressThresholdMB(): number {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return DEFAULT_COMPRESS_MB;
    const n = Number(raw);
    // 允许小数；非法值（NaN / 负数 / 0）一律回到默认，避免"永远不提示"或"永远提示"
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_COMPRESS_MB;
    return Math.min(200, n);
  } catch {
    return DEFAULT_COMPRESS_MB;
  }
}

export function writeCompressThresholdMB(v: number): void {
  const n = Number(v);
  const safe = Number.isFinite(n) && n > 0 ? Math.min(200, n) : DEFAULT_COMPRESS_MB;
  try { localStorage.setItem(KEY, String(safe)); } catch { /* 忽略 */ }
  window.dispatchEvent(new CustomEvent('bc:asset-compress-threshold-changed', { detail: safe }));
}