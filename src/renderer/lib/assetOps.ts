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

/**
 * 把引用这个素材的元素 src 清空（保留元素与尺寸），**所有页**都清。
 *
 * v0.4.7 第 15 批（用户："丢失的素材一直留着删不掉"）：
 *   以前只走 `scene.root` —— 多页工程里别的页留着死链，而且被删的素材在「项目素材」里
 *   永远数得出来却删不掉。现在交给 store 的 `clearAttrEverywhere`，一次改完所有页、
 *   只压一条撤销检查点（误删可 Ctrl+Z 回来）。
 */
export function clearAssetReferences(assetName: string): number {
  const st = useScene.getState();
  const hit = (src: string) => {
    if (!/^bc-img:\/\/asset\//i.test(src)) return false;
    let n = src.slice('bc-img://asset/'.length);
    const cut = n.search(/[?#]/);
    if (cut >= 0) n = n.slice(0, cut);
    try { n = decodeURIComponent(n); } catch { /* 名字里本来就没有转义字符 */ }
    return n === assetName;
  };
  return st.clearAttrEverywhere('src', hit);
}

/**
 * 把一个素材**从当前工程里移除**（v0.4.7 第 15 批：项目素材与全局素材彻底分离）。
 *
 * 语义（用户拍板：「删项目素材不能影响全局素材」）：
 *   · 清掉所有页里对它的引用（变成空白，可撤销）；
 *   · 从 `scene.embeddedAssets` 里去掉（下次保存时容器里就不带这份字节了）；
 *   · **不碰**素材库里的文件 —— 那份是全局素材，别的工程还要用。
 * 返回清掉的引用数，供界面提示。
 */
export function removeAssetFromProject(assetName: string): number {
  const st = useScene.getState();
  const cleared = clearAssetReferences(assetName);
  const list = st.scene.embeddedAssets ?? [];
  if (list.some((x) => x.name === assetName)) {
    st.setEmbeddedAssets(list.filter((x) => x.name !== assetName));
  }
  // v0.4.7 第 6 轮：粘性名单也要去掉 —— 用户手动「从工程里移除」才算真的离开项目素材栏
  const retained = st.scene.projectAssets ?? [];
  if (retained.some((x) => x.name === assetName)) {
    st.retainProjectAssets(retained.filter((x) => x.name !== assetName));
  }
  return cleared;
}

/**
 * v0.4.7 第 6 轮：把素材记进「项目素材粘性名单」（已进入就永久保留，直到用户手动移除）。
 * 只追加不删除；按 name 去重。不触发撤销步。
 */
export function retainProjectAsset(ref: { name: string; label?: string; fromHtml?: boolean; fromDataUri?: boolean; bytes?: number; originalPath?: string }): void {
  if (!ref.name) return;
  const st = useScene.getState();
  const cur = st.scene.projectAssets ?? [];
  if (cur.some((x) => x.name === ref.name)) return;
  const { name, ...rest } = ref;
  st.retainProjectAssets([...cur, { name, src: `assets/${name}`, ...rest }]);
}
