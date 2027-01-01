// ============================================================================
// BlockCanvas · 导出进度（v0.4.8）
// ----------------------------------------------------------------------------
// 用户原话：「导出到文件夹就是导出，导出后先全屏弹窗显示进度，因为现在完全没有进度，
//           如果有大项目了那么可能会卡。」
//
// 为什么单独一个极小的 store：导出流程在 lib/siteExport.ts（非 React 模块）里跑，
// 而全屏进度弹窗是 <ExportProgressOverlay>；两者不能互相 import 组件，用一个
// zustand store 解耦最省事。`siteExport` 只负责写状态，弹窗只负责读状态。
// ============================================================================
import { create } from 'zustand';

export interface ExportProgressState {
  open: boolean;
  phase: 'running' | 'done' | 'error';
  title: string;
  detail: string;
  pct: number;
  error?: string;
  begin: (title: string) => void;
  patch: (p: Partial<Pick<ExportProgressState, 'detail' | 'pct' | 'phase' | 'error'>>) => void;
  close: () => void;
}

export const useExportProgress = create<ExportProgressState>((set) => ({
  open: false,
  phase: 'running',
  title: '',
  detail: '',
  pct: 0,
  begin: (title) => set({ open: true, phase: 'running', title, detail: '正在准备页面…', pct: 2, error: undefined }),
  patch: (p) => set((s) => ({ ...s, ...p, pct: Math.max(0, Math.min(100, Math.round(p.pct ?? s.pct))) })),
  close: () => set({ open: false, phase: 'running', pct: 0, error: undefined })
}));
