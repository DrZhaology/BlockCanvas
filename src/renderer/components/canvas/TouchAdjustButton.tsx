// ============================================================================
// BlockCanvas · v0.4.8 触摸调整（= 触摸屏上的 Alt 模式开关）
// ----------------------------------------------------------------------------
// 用户原话：
//   「电脑端把工具栏的触摸调整删掉，换一个位置放，放到底部菜单的上面（如果是左侧菜单
//     那么放在底部右边，也就是右侧菜单左侧）。只有检测到现在是触屏操作才显示这个按钮，
//     没有就不显示（有进入退出动画），点一下开启，开启关闭的状态要区分。如果切换到鼠标
//     操作了，按钮直接消失，同时关闭这个模式。这个触摸调整本质上是对标键鼠的 Alt 模式的。」
//
// 位置：挂在 `.canvas-area` 里（position:absolute；right/bottom 见 40 号分片）——
//   · 面板在底部时：`.canvas-area` 的底边正好就是底部菜单上沿 → 按钮在底部菜单上面；
//   · 面板在左侧时：`.canvas-area` 占满高度，其右下角正好在右侧菜单左边 → 底部右边 / 右菜单左侧。
// 显隐：`show` 只由 App 用 `useActiveInput() === 'touch'` 决定（真实操作的手指/笔）；
//   鼠标一动 App 就把它置 false 并 `setAltMode(false)`；出场动画靠 `usePresence` 撑住节点。
// 状态：`altMode` 与桌面键盘 Alt 是同一个"锁住 Alt"—— 开着时选中元素出现触摸手柄
//   （AltTouchHandles），再点一下关闭；`aria-pressed` 与 `.is-on` 都标出开/关。
// ============================================================================
import { Icon } from '../Icon';
import { usePresence } from '@lib/motion';
import { useAltMode, setAltMode } from '@lib/altMode';

/** 出场时长（要 ≥ CSS 动画时长，见 40-v046-alttouch.css 的 .bc-touchadj） */
const EXIT_MS = 160;

export function TouchAdjustButton({ show }: { show: boolean }) {
  const altOn = useAltMode();
  const { mounted, state } = usePresence(show, EXIT_MS);
  if (!mounted) return null;

  return (
    <button
      type="button"
      className={'bc-touchadj'
        + (altOn ? ' is-on' : '')
        + (state === 'closing' ? ' is-leaving' : '')}
      data-state={state}
      aria-pressed={altOn}
      aria-label={altOn ? '触摸调整（已开启）' : '触摸调整（未开启）'}
      title={altOn
        ? '触摸调整已开启：点一下关闭。选中元素后出现移动 / 缩放手柄，手指按住即可拖动'
        : '触摸调整：点一下开启。相当于一直按住 Alt —— 选中元素后出现可拖动的移动 / 缩放手柄'}
      onClick={() => setAltMode(!altOn)}
    >
      <span className="bc-touchadj-ico"><Icon name="hand" size={16} /></span>
      <span className="bc-touchadj-text">{altOn ? '触摸调整 · 已开启' : '触摸调整'}</span>
      <span className="bc-touchadj-switch" aria-hidden="true"><span /></span>
    </button>
  );
}

export default TouchAdjustButton;
