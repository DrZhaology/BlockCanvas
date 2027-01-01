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

// ============================================================================
// v0.4.7 第 14 批 · 素材网格每行多少个（底部 / 左侧分开设置）
// ----------------------------------------------------------------------------
// 用户原话：「设置内部加入底部的素材每行显示多少个素材，仅限底部的时候，左侧菜单也要有，
// 但是要求分开来设置，能填数字设置不要选择框。」
// 两个键分开存：底部默认 8（3~18），左侧默认 2（1~8）。数字非法一律回默认。
// ============================================================================
export const DEFAULT_COLS_BOTTOM = 8;
export const DEFAULT_COLS_LEFT = 2;
const COLS_KEY: Record<'bottom' | 'left', string> = {
  bottom: 'bc-asset-cols-bottom',
  left: 'bc-asset-cols-left'
};
const COLS_RANGE: Record<'bottom' | 'left', [number, number]> = {
  bottom: [3, 18],
  left: [1, 8]
};

export function readAssetCols(where: 'bottom' | 'left'): number {
  const [min, max] = COLS_RANGE[where];
  const dft = where === 'bottom' ? DEFAULT_COLS_BOTTOM : DEFAULT_COLS_LEFT;
  try {
    const raw = localStorage.getItem(COLS_KEY[where]);
    if (raw === null) return dft;
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n)) return dft;
    return Math.min(max, Math.max(min, n));
  } catch { return dft; }
}

export function writeAssetCols(where: 'bottom' | 'left', v: number): number {
  const [min, max] = COLS_RANGE[where];
  const dft = where === 'bottom' ? DEFAULT_COLS_BOTTOM : DEFAULT_COLS_LEFT;
  const n = Math.round(Number(v));
  const safe = Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dft;
  try { localStorage.setItem(COLS_KEY[where], String(safe)); } catch { /* 忽略 */ }
  window.dispatchEvent(new CustomEvent('bc:asset-cols-changed', { detail: { where, cols: safe } }));
  return safe;
}

export function assetColsRange(where: 'bottom' | 'left'): [number, number] {
  return COLS_RANGE[where];
}