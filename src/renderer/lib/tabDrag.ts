// ============================================================================
// BlockCanvas · 标签拖动排序（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 用户这一轮的原话：
//   「你做的拖动切换标签页确实能用，但是动画不向 Edge。拖动的标签页要跟手，然后浮在多有的
//     标签页上面，移动标签页的同时，别的标签页随着鼠标拖着的标签页自适应，鼠标放下就是放到了位置。」
//   「多页面项目内部，各个标签页不可拖动」（要求页标签同样能拖）
//
// Edge 的手感拆成四条硬指标，这个 hook 就是这四条的唯一实现（项目标签与页面标签共用，
// 保证两处手感一模一样）：
//   ① 按住 holdMs（v0.4.7 第 20 批起 **500ms**）才"武装"；指针再移动 ≥3px 才真的抬起
//      （v0.4.7 第 20 批：原来 180ms 就挂 `.is-dragging`，导致"点一下切标签下方留黑阴影"）；
//   ② 拖动期间被拖的那张**跟手**（translate = 指针位移，不做吸附），并抬到其他标签之上
//      （调用方给 .is-dragging 加 z-index 与阴影）；
//   ③ 其余标签按落点**提前让位**，落点用"被拖标签的中心越过了谁的中心"算 ——
//      标签宽度不一致也不会漂（旧实现按固定步长算，宽标签一多就错位）；
//   ④ 松手先让被拖的那张滑到自己该在的槽位（170ms），滑到位才真的重排 —— 视觉上
//      "放下就是放到了位置"，不会先落错再跳一下。
//
// 为什么重排要延后：拖动期间 DOM 顺序不变（只写 transform），若松手立刻重排，
// 被拖那张会先从"指针位置"瞬移到"槽位"，再被 transform 拉回去，反而抖一下。
// ============================================================================
import { useEffect, useRef, useState } from 'react';

export interface TabDragState {
  /** 被拖的那一项的 id（组件用 key 对上的那个） */
  id: string;
  /** 起始下标 / 当前落点下标（都是在"参与拖动的项"这条序列里的下标） */
  from: number;
  to: number;
  /** 指针从按下点移动了多少 px（正值向右）；settling 时被改写成落点位移 */
  dx: number;
  startX: number;
  /** 相邻两项的间距（被拖项宽 + gap），其余项让位就用它 */
  step: number;
  /** 各参与的项**拖动前**的中心点（视口坐标），落点判定用 */
  centers: number[];
  /** 被拖项自身的宽度（落点判定用半格阈值） */
  width: number;
  /** 已松手、正在滑向落点：此时禁止再次拖动与新落点计算 */
  settling: boolean;
  /**
   * 是否真的"起来了"。
   * 长按到时只是**武装**（armed=false）：这时被拖项保持原样、不抬阴影，
   * 指针真的移动超过 ARM_PX 才转成 armed=true 开始跟手。
   * 为什么要有这一步：v0.4.7 第 20 批用户报「点一下切换标签页，下方会留下一块黑色阴影」——
   * 阴影来自 `.is-dragging` 的 box-shadow，而长按计时一到就会挂上那个类，
   * 于是"按住稍久一点的普通点击"也会亮出阴影。分两段就干净了。
   */
  armed: boolean;
}

/** 长按到时后，指针要真的移动这么多 px 才算开始拖动 */
export const TAB_DRAG_ARM_PX = 3;

export function useTabDrag(opts: {
  /** 参与拖动的项的选择器（默认主标签；页标签传 '.page-card'） */
  itemSelector?: string;
  holdMs?: number;
  /** 松手落位后回调（此时才真正 reorder） */
  onDrop: (id: string, toIndex: number) => void;
}) {
  const itemSelector = opts.itemSelector ?? '.tab-item';
  /**
   * 长按多久"武装"。v0.4.7 第 20 批用户要求 **0.5 秒**（原来是 180ms）：
   * 「按住 0.5s 才行，不然点一下切换标签页下方就会有黑色阴影」。
   */
  const holdMs = opts.holdMs ?? 500;
  const onDropRef = useRef(opts.onDrop);
  onDropRef.current = opts.onDrop;

  const [drag, setDrag] = useState<TabDragState | null>(null);
  const dragRef = useRef<TabDragState | null>(null);
  dragRef.current = drag;

  const pressTimer = useRef(0);
  const settleTimer = useRef(0);
  /** 刚拖动完的 60ms 内不要触发"点击切标签"，否则松手那一下会顺带切换 */
  const suppressed = useRef(false);
  /** 拖动起点：按下时的指针 X（落点判定用原始中心 + 位移，不用重算 DOM） */
  const originX = useRef(0);

  const clearTimers = () => {
    window.clearTimeout(pressTimer.current);
    window.clearTimeout(settleTimer.current);
  };

  useEffect(() => clearTimers, []);

  /** 指针按下：启动长按计时。点在关闭叉 / 铅笔 / 输入框上时不启动。 */
  const beginPress = (e: React.PointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, .tab-indicator-slot, .no-drag')) return;
    const el = e.currentTarget;
    const parent = el.parentElement;
    if (!parent) return;
    const items = Array.from(parent.querySelectorAll<HTMLElement>(itemSelector));
    const idx = items.indexOf(el);
    if (idx < 0) return;

    originX.current = e.clientX;
    window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(() => {
      const rects = items.map((it) => it.getBoundingClientRect());
      const own = rects[idx];
      // 相邻两项的间距：宽标签之间也能算出真实 gap
      const gap = rects.length > 1 ? Math.max(0, Math.round(rects[1].left - rects[0].right)) : 4;
      // 只武装，不抬起来（不挂 is-dragging）；指针真的动了才转 armed=true
      setDrag({
        id,
        from: idx,
        to: idx,
        dx: 0,
        startX: originX.current,
        step: Math.max(24, Math.round(own.width + gap)),
        centers: rects.map((r) => r.left + r.width / 2),
        width: own.width,
        settling: false,
        armed: false
      });
    }, holdMs);
  };

  /** 指针抬起（没进拖动时只是取消长按计时） */
  const endPress = () => {
    if (!dragRef.current) window.clearTimeout(pressTimer.current);
  };

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.settling) return;
      const dx = e.clientX - d.startX;
      // 武装阶段：位移不够就是普通点击/长按，什么都不做（绝不亮阴影）
      if (!d.armed && Math.abs(dx) < TAB_DRAG_ARM_PX) return;
      if (!d.armed) suppressed.current = true;
      const ownCenter = d.centers[d.from] + dx;
      /**
       * 落点 = 有几个"别人"的中心落在我的**前缘**之后。
       * 用前缘（向左拖用左缘、向右拖用右缘）而不是中心：中心要拖满一整格才换位，
       * 手感很沉；前缘是半格阈值，越过邻居中线就换 —— 和 Edge 的观感一致。
       */
      const edge = ownCenter + (dx >= 0 ? d.width / 2 : -d.width / 2);
      let to = 0;
      for (let i = 0; i < d.centers.length; i += 1) {
        if (i === d.from) continue;
        if (d.centers[i] < edge) to += 1;
      }
      to = Math.max(0, Math.min(d.centers.length - 1, to));
      if (to !== d.to || Math.abs(dx - d.dx) > 0.5 || !d.armed) setDrag({ ...d, dx, to, armed: true });
    };
    const onUp = () => {
      const d = dragRef.current;
      window.clearTimeout(pressTimer.current);
      if (!d || d.settling) return;
      const release = () => {
        window.setTimeout(() => { suppressed.current = false; }, 60);
      };
      if (!d.armed || d.to === d.from) {
        setDrag(null);
        release();
        return;
      }
      // 先滑到槽位，再真的重排（这样"放下就是放到了位置"）
      setDrag({ ...d, dx: (d.to - d.from) * d.step, settling: true });
      settleTimer.current = window.setTimeout(() => {
        onDropRef.current(d.id, d.to);
        setDrag(null);
        release();
      }, 170);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      clearTimers();
      setDrag(null);
      suppressed.current = false;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('keydown', onKey);
    };
  }, [drag]);

  /**
   * 每项的位移：被拖的跟手（settling 时靠 CSS 过渡滑到槽位），
   * 其余按落点整体让开一格。
   */
  const offsetOf = (idx: number, id: string): string | undefined => {
    if (!drag || !drag.armed) return undefined;
    if (id === drag.id) return `translateX(${Math.round(drag.dx)}px) scale(1.02)`;
    if (drag.to > drag.from && idx > drag.from && idx <= drag.to) return `translateX(${-drag.step}px)`;
    if (drag.to < drag.from && idx >= drag.to && idx < drag.from) return `translateX(${drag.step}px)`;
    return undefined;
  };

  return { drag, beginPress, endPress, offsetOf, suppressedClick: suppressed };
}
