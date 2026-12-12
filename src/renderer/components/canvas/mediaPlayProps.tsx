// BlockCanvas · 画布上媒体元素（video / audio）的播放属性（v0.4.7 从 CanvasNode.tsx 拆出）
//
// 为什么单独一份：这里面每一条都是踩出来的，而且全是"反直觉"的结论 ——
// 混在 CanvasNode 的 JSX 里既读不出逻辑，也压不住文件行数（probe-arch 红线 600）。
//
// 三条硬结论（改之前先读，别凭直觉改回去）：
//
//   ① **音频没有 controls 就是 display:none**。
//      Chromium 的 UA 样式表里写着 `audio:not([controls]) { display: none !important }`，
//      UA 的 !important 在层叠里高于作者样式（author !important < user !important < UA !important），
//      所以"给未选中的音频画个 CSS 占位块"根本画不出来（实测 0×0）。
//      → 音频**始终带控制条**，选中与否只决定"点它是选元素还是操作播放条"。
//
//   ② **不能对原生控件 preventDefault**。
//      Chromium 在原生控件上被 preventDefault 之后连 click 都不再派发，
//      于是元素永远选不中（用户反馈原话「音频根本点击无法选中」）。
//      → 只用 stopPropagation，绝不 preventDefault。
//
//   ③ **锁死播放时不能 preload="none"**。
//      那样浏览器手里一帧数据都没有 → 画出全白（用户反馈「锁死后完全白色了」）。
//      → 视频用 metadata + seek 到第 30 帧再 pause。
//
//   ④ **没在播放的视频不要挂 <video>**（v0.4.7 第 15 批，用户：「画布上的视频把 GPU
//      吃满了，没在播放的视频也在吃」）。preload="none" 只是"不下载"，Chromium 仍然会
//      为每个可见的 <video> 建一条媒体解码链路 + 合成层；画布上十几个视频 = 十几条链路，
//      核显直接被拖满。→ 非选中（且没有播放锁/自动播放需求）时根本不挂，只画占位块。
import type { SceneElement } from '@lib/types';
import { toRenderableSrc } from './mediaSrc';
import { LOCK_FRAME_SEC } from './useAltDrag';
import { Icon } from '../Icon';

export type MediaPlayProps = Record<string, unknown>;

/**
 * 节点 id → 真实宽高比（videoWidth / videoHeight）。
 *
 * 为什么记这个：视频只在"选中 / 播放锁 / 自动播放"时挂真 <video>，其它时候是一块占位。
 * 但 `<video>` 的盒高是由**内在比例**算出来的（宽度定死、高度 auto），占位块没有内在
 * 比例就只剩 minHeight(40px) —— 一取消选中，盒子会突然从 320×180 塌成 320×40，
 * 排版随之跳动。读到过元数据就把比例记下来，占位块用 `aspect-ratio` 复刻同一个盒子。
 * 读不到（从没挂过 / 刚打开工程）时才退回样式尺寸，那也正是"刷新后第一次看到的样子"。
 *
 * 实现搬到了 ./videoRatio.ts（altDragMove 也要用它锁比例，直接 import 这里会成环）。
 */
import { rememberVideoRatio, videoRatioOf } from './videoRatio';

/** `<video>` 读不到内在尺寸时的默认对象高度（Chromium 300×150 里的 150） */
const DEFAULT_VIDEO_HEIGHT = 150;

/** 这两个在 ./videoRatio.ts 里，这里原样转出，历史调用点不用改 */
export { rememberVideoRatio, videoRatioOf };

/**
 * 该不该给这个节点挂真的 <video>。
 *
 * 三个条件任一为真才挂：
 *   · 选中 —— 用户要预览 / 出控制条；
 *   · 播放锁 —— 锁定的语义就是"定格在某一帧"，必须真解码才会有画面；
 *   · autoplay —— 导出后要自动播，画布上也该看到它在播。
 * 其它情况一律走占位块（一个媒体元素都不建，GPU 零开销）。
 */
export function shouldMountVideo(node: SceneElement, isSelected: boolean): boolean {
  if (node.type !== 'video') return true;
  return isSelected || node.attrs?.playLock === '1' || node.attrs?.autoplay === '1';
}

export function buildMediaPlayProps(args: {
  node: SceneElement;
  isSelected: boolean;
  codecBlocked: boolean;
  onSelect: (id: string) => void;
}): MediaPlayProps {
  const { node, isSelected, codecBlocked, onSelect } = args;
  if (codecBlocked) return {};

  /** 元数据到了先记比例（占位块要用），锁死的那条处理流程再接着走 */
  const recordRatio = (e: React.SyntheticEvent<HTMLMediaElement>) => {
    rememberVideoRatio(node.id, e.currentTarget);
  };

  /** 背景模式：导出后不要播放条，画布上也不显示（当背景视频/背景音乐用） */
  const bgMode = node.attrs?.controls === '0';
  const wantsAutoplay = node.attrs?.autoplay === '1';
  const playLock = node.attrs?.playLock === '1';
  const isAudio = node.type === 'audio';

  // 视频：选中后才出控制条（没选中时点它 = 选中，排版不挡手）。
  // 音频：永远带控制条 —— 见文件头 ①。
  const showControls = bgMode ? false : (isAudio ? true : (isSelected && !playLock));

  return {
    src: node.attrs?.src ? toRenderableSrc(node.attrs.src, node.attrs.srcAbs) : undefined,
    controls: showControls,
    loop: node.attrs?.loop === '1',
    // 自动播放必须静音，否则浏览器会直接拦掉（HTML 规范）
    muted: node.attrs?.muted === '1' || wantsAutoplay || playLock,
    autoPlay: wantsAutoplay && !playLock,
    playsInline: node.type === 'video',
    /**
     * 预载策略：
     *   · 选中 / 锁死 → 必须读 metadata（前者要出控制条，后者要定格到某帧）；
     *   · 自动播放 → 也要 metadata（它马上就要播，别等第一帧再开始缓冲）；
     *   · 其它 → **不预载**。现在这种情况其实已经挂不上了（见 shouldMountVideo），
     *     留着 'none' 只是兜底：万一将来又有谁绕过那个判断挂了真元素，也别让它偷流量。
     */
    preload: (isSelected || playLock || wantsAutoplay) ? 'metadata' : 'none',
    // 锁死标记：CSS 据此画"禁止播放"的虚线描边
    // ⚠ 不要复用 data-bc-locked —— 那是"元素锁定"（不可作为拖放目标），语义不同
    'data-bc-play-lock': playLock ? '1' : undefined,
    ...(playLock
      ? {
        /** 把画面停在"第 30 帧"（30fps ≈ 1 秒；短视频取 20% 处，避免超出时长） */
        onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => {
          recordRatio(e);
          const el = e.currentTarget;
          try {
            el.pause();
            if (el.dataset.bcLockSeek === '1') return;
            const dur = Number.isFinite(el.duration) ? el.duration : 0;
            const target = dur > 0
              ? Math.min(LOCK_FRAME_SEC, Math.max(0, dur * 0.2))
              : LOCK_FRAME_SEC;
            el.dataset.bcLockSeek = '1';
            if (Math.abs(el.currentTime - target) > 0.05) el.currentTime = target;
          } catch { /* 忽略 */ }
        },
        // 定格帧定位完成后也再按一次暂停（有些浏览器 seek 会自动恢复播放）
        onSeeked: (e: React.SyntheticEvent<HTMLMediaElement>) => { e.currentTarget.pause(); },
        // 任何播放尝试一律按回去（点播放键、脚本 play()、浏览器自动播放都拦）
        onPlay: (e: React.SyntheticEvent<HTMLMediaElement>) => { e.currentTarget.pause(); },
        onPlaying: (e: React.SyntheticEvent<HTMLMediaElement>) => { e.currentTarget.pause(); },
        // 锁死状态下点它 = 选中元素（见文件头 ②：只 stopPropagation）
        onPointerDownCapture: (e: React.PointerEvent) => {
          e.stopPropagation();
          onSelect(node.id);
        }
      }
      : {
        /** 记下真实比例（占位块复刻盒子要用，见文件头 ④） */
        onLoadedMetadata: recordRatio,
        // 未选中时：这一次点击只用来**选中元素**，不交给原生控件
        onPointerDownCapture: (e: React.PointerEvent) => {
          if (isSelected) return;
          e.stopPropagation();
          onSelect(node.id);
        }
      })
  };
}

/**
 * 「没在播放的视频」占位块（v0.4.7 第 15 批）。
 *
 * 里面**一个媒体元素都没有** —— 这是"不吃 GPU"的根，不是样式问题。
 * 但盒子必须是同一个盒子：尺寸、选中框、拖动、双击全靠 CanvasNode 传进来的
 * commonProps（data-bc-id 一缺，选中/拖动/探针就全找不到它）+ baseStyle，
 * 所以这里的写法与 CodecBlockedNotice 完全一致（那边已经证明这条路可行）。
 *
 * 为什么 display 要显式给 `inline-flex`：
 *   `<video>` 是**替换元素**，默认 display:inline 却是"原子行内级盒子"（宽度/高度都生效、
 *   在行盒里不拆行）。换成 div 后默认是 block —— 会另起一行，纵向位置和行高都变，
 *   探针量 bbox 立刻差几个像素。inline-flex 同样是原子行内级 + 还能顺手把图标居中。
 *   用户自己写了 display 就让人家说了算（内联样式本来就压过样式表）。
 *
 * 比例：读到过元数据就按 aspect-ratio 撑高，和"宽度定死、高度 auto 的 <video>"结果一致；
 * 读不到就只剩样式里的 minHeight —— 那也正好是视频还没加载时的样子。
 */
export function VideoPosterPlaceholder({ nodeId, commonProps, className, style, onClick, onDoubleClick }: {
  nodeId: string;
  commonProps: Record<string, unknown>;
  className?: string;
  style?: React.CSSProperties;
  onClick?: (e: React.MouseEvent) => void;
  onDoubleClick?: (e: React.MouseEvent) => void;
}) {
  const ratio = videoRatioOf(nodeId);
  const box: React.CSSProperties = { ...style };
  if (!box.display) box.display = 'inline-flex';
  if (!box.height) {
    if (ratio) {
      box.aspectRatio = String(Number(ratio.toFixed(5)));
      box.height = 'auto';
    } else {
      /**
       * 没有元数据时的兜底高度。
       * `<video>` 是替换元素，读不到内在尺寸时用**默认对象尺寸 300×150**：
       * 宽度按样式（100% → 922px）撑开，高度就是 150px。实测就是这样（探针量到
       * 视频 922×150、占位块 922×40）。不补这一条，取消选中时元素会突然矮 110px，
       * 下面的元素整体上移 —— 用户会以为"选别的元素把画布弄乱了"。
       */
      const floor = parseFloat(String(box.minHeight ?? '0')) || 0;
      if (floor < DEFAULT_VIDEO_HEIGHT) box.minHeight = DEFAULT_VIDEO_HEIGHT + 'px';
    }
  }
  const cls = 'bc-video-ph' + (className ? ' ' + className : '');
  return (
    <div
      {...commonProps}
      className={cls}
      style={box}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <span className="bc-video-ph-ico" aria-hidden="true"><Icon name="play" size={20} /></span>
      {/* 只写"视频"两个字：用户明确要求页面上不要技术说明小字 */}
      <span className="bc-video-ph-name" aria-hidden="true">视频</span>
    </div>
  );
}
