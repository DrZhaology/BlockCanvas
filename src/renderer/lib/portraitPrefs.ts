// BlockCanvas · v0.4.6 竖屏偏好（设置页「竖屏设置」那一块的真实开关）
// ----------------------------------------------------------------------------
// 用户原话：「手机端设置分三块（电脑设置 / 通用设置 / 竖屏设置）并真正适配。」
//
// 「真正适配」的意思是：这些开关必须真的改变竖屏行为，不能只是摆设。
// 所以每一条都只有**一个读取入口**，谁要用谁来问，别在组件里各读各的 localStorage
// （那样设置页改完得刷新才生效 —— 上一版"设置不生效"就是这么来的）。
//
// 订阅机制和 altMode.ts 一样：一个模块级变量 + 一组回调，故意不上 zustand ——
// 这几项是"整页重渲染没必要"的低频开关。
import { useEffect, useState } from 'react';

export type PortraitPrefs = {
  /** 是否显示第二条操作栏（桌面工具栏按钮那条） */
  bar2: boolean;
  /** 长按判定时长（ms）：越短越灵敏，越长越不误触 */
  holdMs: number;
  /** 下方图层面板高度（vh） */
  sheetVh: number;
  /**
   * 画布顶部那条「多页工程横条」要不要显示（v0.4.7 第 17 批）。
   *
   * 用户口径：「我的理想是把这类切换全部放到会话，保持画布的整洁统一……
   * 你把上面那个大横条保留，做成一个设置项，可以选择是否开启，默认关闭。」
   * 所以默认 false：竖屏多页工程只给画布，页面的看/切/增删都进「会话」页。
   */
  pageBar: boolean;
  /**
   * 「元素 / 模板 / 素材」三个板块按钮放在屏幕下方还是上方（v0.4.7 第 17 批）。
   *
   * 用户口径：「把左侧三个按钮全部放到下方（同时设置可以更改放到上方还是下方，默认下方）」。
   * 手机上它们在抽屉里原本是**贴着左边**竖排的（58px 宽一条，还吃掉内容宽度），
   * 改成一条横排的底栏 —— 拇指够得着，也不占内容宽。
   */
  panelSide: 'bottom' | 'top';
};

const KEY = 'bc-pt-prefs';
export const HOLD_OPTIONS = [300, 420, 600];
export const SHEET_OPTIONS = [35, 42, 55];

const DEFAULTS: PortraitPrefs = {
  bar2: true, holdMs: 420, sheetVh: 42, pageBar: false, panelSide: 'bottom'
};

let cur: PortraitPrefs = { ...DEFAULTS };
const subs = new Set<(v: PortraitPrefs) => void>();

try {
  const raw = localStorage.getItem(KEY);
  if (raw) {
    const o = JSON.parse(raw) as Partial<PortraitPrefs>;
    cur = {
      bar2: typeof o.bar2 === 'boolean' ? o.bar2 : DEFAULTS.bar2,
      holdMs: HOLD_OPTIONS.includes(Number(o.holdMs)) ? Number(o.holdMs) : DEFAULTS.holdMs,
      sheetVh: SHEET_OPTIONS.includes(Number(o.sheetVh)) ? Number(o.sheetVh) : DEFAULTS.sheetVh,
      pageBar: typeof o.pageBar === 'boolean' ? o.pageBar : DEFAULTS.pageBar,
      panelSide: o.panelSide === 'top' ? 'top' : DEFAULTS.panelSide
    };
  }
} catch { /* 隐私模式 / 坏数据：用默认值 */ }

export function portraitPrefsNow(): PortraitPrefs { return cur; }

export function setPortraitPrefs(patch: Partial<PortraitPrefs>): void {
  cur = { ...cur, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(cur)); } catch { /* ignore */ }
  subs.forEach((fn) => fn(cur));
}

export function usePortraitPrefs(): PortraitPrefs {
  const [v, setV] = useState(cur);
  useEffect(() => {
    subs.add(setV);
    setV(cur);
    return () => { subs.delete(setV); };
  }, []);
  return v;
}

/**
 * 测试钩子（与 `window.__sceneStore` / `window.__tabStore` / `window.__exportHTML` 同一套做法）。
 *
 * 为什么需要：竖屏的页栏开关、按钮位置都是"模块级单例 + localStorage"，
 * 探针如果只能进设置页勾选，就会依赖导航层级（设置页一改版探针全红）。
 * 有了它，探针可以直接把开关拨到真值再断言几何。
 */
(window as unknown as { __ptPrefs?: unknown }).__ptPrefs = {
  set: setPortraitPrefs,
  now: portraitPrefsNow
};
