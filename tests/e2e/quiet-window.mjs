// ============================================================================
// BlockCanvas · 测试窗口"安静启动"（v0.4.5 第 12 批）
// ----------------------------------------------------------------------------
// 用户反馈：「我在干别的事情的时候总会弹出 BlockCanvas 的窗口，很烦……
//            要么默认折叠只留任务栏图标（但不知道会不会影响截图），
//            要么新开的窗口不要是整个桌面的『焦点』。可以给所有的脚本都做一下。」
//
// 结论：**不折叠**（折叠/最小化会让 Chromium 把渲染节流，截图容易拿到空白帧），
// 改用「显示但不激活」：
//   · 主进程侧：`BC_NO_FOCUS=1` 时窗口 `show:false` 创建，`ready-to-show` 后 `showInactive()`。
//     `showInactive()` 是系统级"显示但不抢前台焦点"，窗口照常渲染、照常能截图、任务栏有图标。
//   · 脚本侧：本文件再兜一层（万一某些路径的窗口还是拿到了焦点），并统一提供 env。
//
// v0.4.7 第 21 批（用户："现在还是有抢我焦点的脚本。想办法让后续脚本全部都不要抢我焦点，
// 同时不要增加重复代码"）：
//   **本文件是整个 tests/e2e 唯一的安静开关**。每个脚本第一行写
//     import './quiet-window.mjs';
//   就够了 —— 模块在 import 的那一刻把 BC_NO_FOCUS=1 写进 process.env，
//   之后任何 electron.launch / spawn 的子进程（只要 env 里有 ...process.env）都自动继承。
//   以前 118 个脚本各自写 `BC_NO_FOCUS: '1'`，漏了 11 个（web-shell 还在 show:true）→ 就是它们在抢焦点。
//   新写脚本**不要再抄 env 开关**，import 这一行即可；确实要改行为只改这里。
// ============================================================================

/**
 * 模块被 import 时立刻生效：本进程 + 以后它启动的所有子进程都处于安静模式。
 * （ESM 的 import 先于脚本正文执行，所以脚本正文里怎么拼 env 都赶得上。）
 */
if (process.env.BC_NO_FOCUS !== '1') process.env.BC_NO_FOCUS = '1';

/** 给"不继承 process.env 的显式 env"用（几乎用不着，保留兼容旧脚本） */
export const QUIET_ENV = { BC_NO_FOCUS: '1' };

/**
 * 兜底：把已经出现的窗口"去焦点"。
 *
 * ⚠ 只做 blur，不做 minimize/hide —— 最小化会让 Chromium 认为页面不可见，
 *   rAF 与动画被节流、`page.screenshot()` 可能拿到空白帧，探针会莫名其妙变红。
 *   也不动 `focusable`（设成 false 在 Windows 上会连任务栏激活都失去，反而更怪）。
 */
export async function quietWindow(app) {
  try {
    await app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (w.isDestroyed()) continue;
        try { w.blur(); } catch { /* 忽略 */ }
        try { w.setAlwaysOnTop(false); } catch { /* 忽略 */ }
      }
    });
  } catch { /* 拿不到窗口就忽略，不影响测试 */ }
}

/** 常用组合：给 `electron.launch` 的 env 加上安静启动开关 */
export function quietEnv(base, extra = {}) {
  return { ...base, ...QUIET_ENV, ...extra };
}
