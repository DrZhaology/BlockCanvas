// ============================================================================
// BlockCanvas · 画布默认设置（v0.4.7 第 5 批）
// ----------------------------------------------------------------------------
// 用户原话：
//   「设置页面把一些画布的设置项统一管理，例如 body 清除默认的内边距，标题清除……
//    这些是针对画布的一些设置的修改，帮我统一放到设置的一个地方管理，
//    开关后一个画布默认就用这些设置。」
//
// 于是把它拆成两层，职责不重叠：
//   · **这一层（全局默认）**：新建的画布自动带上这些开关 —— 存 localStorage，
//     因为它是"这台机器上的编辑器偏好"，不是某个工程的数据，也不该进 .bcproj；
//   · **页面面板（逐工程）**：右侧「页面」里的同两项仍是**当前工程的真实值**，
//     用户对某个工程临时开关不会污染别的工程。
//
// 为什么不用主进程 config.json：这两个开关在**创建场景的那一帧**就要同步读到
//（`createEmptyScene()` 是同步纯函数），走 IPC 只能拿到 Promise，会把新建流程拆成两段。
// 顺带的好处：网页版里它天然落在浏览器本地存储里，和「网页版数据管理」是一套东西。
// ============================================================================
import type { SceneGraph } from './types';

export interface CanvasDefaults {
  /** 去掉浏览器默认 8px 白边（body margin reset） */
  resetMargin: boolean;
  /** 重置标题/段落/列表的默认外边距（CSS Reset） */
  resetHeadingMargin: boolean;
}

const KEY = 'bc-canvas-defaults';

export const DEFAULT_CANVAS_DEFAULTS: CanvasDefaults = {
  resetMargin: false,
  resetHeadingMargin: false
};

export function readCanvasDefaults(): CanvasDefaults {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_CANVAS_DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<CanvasDefaults>;
    return {
      resetMargin: parsed.resetMargin === true,
      resetHeadingMargin: parsed.resetHeadingMargin === true
    };
  } catch {
    return { ...DEFAULT_CANVAS_DEFAULTS };
  }
}

export function writeCanvasDefaults(patch: Partial<CanvasDefaults>): CanvasDefaults {
  const next = { ...readCanvasDefaults(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* 隐私模式写不进去就只当次生效 */ }
  return next;
}

/**
 * 把默认值落到一个**新建**场景上（就地返回新对象，不改入参）。
 * 已经有 quickCss 的场景（打开老工程）**不调用它** —— 工程里的值永远优先。
 */
export function applyCanvasDefaults(scene: SceneGraph): SceneGraph {
  const d = readCanvasDefaults();
  if (!d.resetMargin && !d.resetHeadingMargin) return scene;
  const quickCss = { ...(scene.quickCss ?? {}) };
  if (d.resetMargin) quickCss.resetMargin = '1';
  if (d.resetHeadingMargin) quickCss.resetHeadingMargin = '1';
  return { ...scene, quickCss };
}
