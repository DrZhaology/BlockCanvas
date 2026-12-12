// ============================================================================
// BlockCanvas · 视频"真实宽高比"记忆（v0.4.7 第 15 批）
// ----------------------------------------------------------------------------
// 为什么需要它：从这批开始，**没被选中的视频不再挂 `<video>`**（只画占位块），
// 一个媒体元素都不建 —— 这是"没播放也吃满 GPU"的根治办法（见 mediaPlayProps 文件头）。
//
// 带来两个副作用，都要靠这个小模块补：
//   ① 占位块没有内在比例 → 取消选中时盒子会从 16:9 塌成 minHeight。
//      真 `<video>` 加载到元数据时把 `videoWidth/videoHeight` 记下来，占位块用
//      `aspect-ratio` 复刻同一个盒子；
//   ② Alt 拖拽的"视频锁比例"原来靠 `vel instanceof HTMLVideoElement` 判断，
//      未选中时 DOM 里根本没有 video 元素 → 会退化成自由拉伸。
//      改成"有没有记到真实比例"来判断。
//
// 单独成文件是为了**避免循环依赖**：mediaPlayProps 已经 import 了 useAltDrag，
// 而 useAltDrag → altDragMove。altDragMove 若直接 import mediaPlayProps 就成环。
// ============================================================================

/** 节点 id → 宽高比（videoWidth / videoHeight） */
const ratioByNodeId = new Map<string, number>();

/** 读到元数据就记下真实比例（只有真挂了 `<video>` 时才会调用到） */
export function rememberVideoRatio(nodeId: string, el: HTMLMediaElement): void {
  // videoWidth/Height 只有 <video> 有（音频恒为 0），窄化后一起过滤掉音频
  if (!(el instanceof HTMLVideoElement)) return;
  if (!el.videoWidth || !el.videoHeight) return;
  ratioByNodeId.set(nodeId, el.videoWidth / el.videoHeight);
}

export function videoRatioOf(nodeId: string): number | undefined {
  return ratioByNodeId.get(nodeId);
}