// ============================================================================
// BlockCanvas · 「同时只开一个气泡」的全局登记处（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 用户原话：「点击其他问号或旁边区域关闭当前弹窗」。
//
// 靠"点外部就关"的 document 监听做不到**确定性**：点 B 的时候，A 的监听器与 B 的
// 打开事件谁先谁后取决于事件阶段，偶尔会出现"A 还开着 / A 关了又开"的闪一下。
// 所以这里给浮层一个极小的全局登记处：谁打开谁登记，登记时顺手把上一个关掉。
//
// 只登记"同一时刻只该存在一个"的气泡（小问号 / 全部项目的信息按钮），
// 不要拿它管菜单：菜单有自己的一套（点外部关、Esc 关）。
// ============================================================================

interface Claim {
  id: string;
  close: () => void;
}

let current: Claim | null = null;

/** 打开时登记；会把上一个自动关掉 */
export function claimPopover(id: string, close: () => void): void {
  if (current && current.id !== id) {
    const prev = current;
    current = null;
    try { prev.close(); } catch { /* 上一个已经卸载了，忽略 */ }
  }
  current = { id, close };
}

/** 关闭 / 卸载时注销（只注销自己，别误伤后来者） */
export function releasePopover(id: string): void {
  if (current && current.id === id) current = null;
}

/** 现在开着的是谁（调试与探针用） */
export function currentPopoverId(): string | null {
  return current ? current.id : null;
}