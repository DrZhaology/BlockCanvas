// ============================================================================
// BlockCanvas · 底部面板"左侧按钮列"的插槽（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 用户口述（已确认口径）：「底部面板 = 左侧统一按钮列（元素/模板/素材 + 该区操作按钮
// 在上），右侧纯内容。」
//
// 为什么用 Context + Portal 而不是"每个子面板自己判断布局再渲染一份按钮"：
// 按钮只能有**一个实例**（重复渲染会出现两份状态，探针也不知道该点哪个）。
// 所以子面板把自己那一排操作按钮 portal 到左列里，DOM 上换了位置、React 树没变，
// 状态与事件全部原样。
//
// 只在 **底部布局** 提供插槽；左侧布局时插槽为 null，子面板就把按钮渲染在原地
// （行为与之前完全一致）。
// ============================================================================
import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 左列里那块"操作按钮区"的 DOM 节点；null = 不启用（左侧布局） */
export const PanelRailSlot = createContext<HTMLElement | null>(null);

export function usePanelRailSlot(): HTMLElement | null {
  return useContext(PanelRailSlot);
}

/**
 * 把"本区操作按钮"放进左列；没有插槽（左侧布局）时**原地渲染**。
 * 子面板只需要把原来那排按钮包一层 `<RailPortal>`，别的都不用改。
 */
export function RailPortal({ children }: { children: ReactNode }) {
  const slot = usePanelRailSlot();
  return slot ? createPortal(children, slot) : <>{children}</>;
}