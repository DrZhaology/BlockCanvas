// ============================================================================
// BlockCanvas · 素材操作（v0.4.7 第 8 批）
// ----------------------------------------------------------------------------
// 素材面板里三个动作各来一处，抽在这里避免"底部面板一套、设置页又一套"：
//   · insertAssetToCanvas：把库里的素材插进画布（图片→img / 视频→video / 音频→audio）
//   · deleteAssetFromLibrary：从库里删掉（桌面删 data/cache/assets 的文件，网页删 IndexedDB 记录）
//   · clearAssetReferences：删除前把引用它的元素 src 清空（可撤销），不留死链
import { useScene } from '@store/sceneStore';
import type { ElementType } from '@lib/types';

export type AssetKind = 'image' | 'video' | 'audio' | 'other';

/** 素材名 → 场景里该写的容器内引用（与桌面端容器内路径同一套写法） */
export function assetRefOf(name: string): string {
  return `bc-img://asset/${encodeURIComponent(name)}`;
}

/**
 * 插到画布：沿用 v0.4.5 的"插到当前选中的容器里，插完选中它"。
 *
 * ⚠ 写进场景的必须是**容器内引用** `bc-img://asset/<名字>`，不能是素材列表里的 url：
 * 网页端那串 url 是 objectURL（blob:），页面一刷新就失效 —— 这正是本轮要修的问题。
 */
export function insertAssetToCanvas(name: string, kind: AssetKind): boolean {
  if (!name) return false;
  const ref = assetRefOf(name);
  const type: ElementType = kind === 'video' ? 'video' : kind === 'audio' ? 'audio' : 'img';
  const st = useScene.getState();
  const before = new Set((st.scene.root.children || []).map((c) => c.id));
  st.addElement(type);
  const s2 = useScene.getState();
  const kids = s2.scene.root.children || [];
  const fresh = kids.find((c) => !before.has(c.id)) || kids[kids.length - 1];
  if (!fresh) return false;
  s2.updateAttr(fresh.id, 'src', ref);
  return true;
}

/**
 * 删除库里的一个素材。
 *
 * ⚠ 宿主方法用**可选调用**：桌面端与网页端都会实现 `deleteAsset`，但探针/旧宿主里
 * 可能还没有 —— 这时给一个明确的错误文案，而不是静默什么都不做。
 */
export async function deleteAssetFromLibrary(name: string): Promise<{ ok: boolean; error?: string }> {
  const fn = (window.bc as unknown as {
    deleteAsset?: (n: string) => Promise<{ ok: boolean; error?: string }>;
  }).deleteAsset;
  if (typeof fn !== 'function') return { ok: false, error: '当前宿主不支持删除素材' };
  try {
    return await fn(name);
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

type WalkNode = { id: string; attrs?: Record<string, string>; children?: WalkNode[] };

/**
 * 把引用这个素材的元素 src 清空（保留元素与尺寸）。
 * 走正常编辑接口 → 入撤销栈，误删可 Ctrl+Z 回来。
 */
export function clearAssetReferences(assetName: string): number {
  const st = useScene.getState();
  const targets: string[] = [];
  const hits = (src: string) => {
    if (!/^bc-img:\/\/asset\//i.test(src)) return false;
    let n = src.slice('bc-img://asset/'.length);
    const cut = n.search(/[?#]/);
    if (cut >= 0) n = n.slice(0, cut);
    try { n = decodeURIComponent(n); } catch { /* 名字里本来就没有转义字符 */ }
    return n === assetName;
  };
  const walk = (n: WalkNode) => {
    const src = n.attrs?.src;
    if (typeof src === 'string' && hits(src)) targets.push(n.id);
    for (const c of n.children ?? []) walk(c);
  };
  walk(st.scene.root as unknown as WalkNode);
  if (targets.length === 0) return 0;
  st.beginStyleEdit();
  for (const id of targets) st.updateAttr(id, 'src', '');
  st.endStyleEdit();
  return targets.length;
}