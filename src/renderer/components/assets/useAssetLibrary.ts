// ============================================================================
// BlockCanvas · 素材库数据（v0.4.7 第 8 批，第 9 批修引用计数与嵌入状态）
// ----------------------------------------------------------------------------
// 面板要同时回答两个问题：
//   ① 「这个工程里用到哪些素材」——扫场景里的 `bc-img://asset/<名字>`；
//   ② 「素材库里还有哪些」——`window.bc.listAssets()`。
//
// ⚠ 第 9 批修掉的 bug（用户："右下角的数字只有偶数"）：
//   旧实现直接 `JSON.stringify(scene)` 再正则数引用。而多页工程的场景里，
//   **当前页的树存了两份**：`scene.root`（权威副本）和 `pages[i].root`（编辑期过期的那份）。
//   于是每个引用都被数了两遍 —— 看到的永远是 2、4、6。
//   现在按页走：当前页用 `scene.root`，其余页用各自的 `pages[i].root`，每棵树只数一次。
//
// 嵌入状态：`scene.embeddedAssets` 里有的素材，卡片换成蓝色（项目素材段里能一眼看出来）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useScene } from '@store/sceneStore';
import { activePageIdOf, collectPages } from '@shared/scenePages';
import type { GridAsset } from './AssetGrid';

/** 容器内素材引用（与桌面端一致） */
const ASSET_REF_RE = /bc-img:\/\/asset\/([^"'\\\s)]+)/g;

function countIn(tree: unknown): Map<string, number> {
  const out = new Map<string, number>();
  let text = '';
  try { text = JSON.stringify(tree ?? {}); } catch { return out; }
  ASSET_REF_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ASSET_REF_RE.exec(text))) {
    let name = m[1];
    try { name = decodeURIComponent(name); } catch { /* 名字里本来就没有转义字符 */ }
    out.set(name, (out.get(name) ?? 0) + 1);
  }
  return out;
}

/**
 * 统计当前工程里每个素材被引用的次数。
 * 多页时**每页只算一次**（当前页用 scene.root —— 它才是权威副本）。
 */
export function scanAssetRefs(scene: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!scene || typeof scene !== 'object') return out;
  const s = scene as { root?: unknown; pages?: { id: string; root?: unknown }[] };
  const active = activePageIdOf(scene as never);
  const pages = collectPages(scene as never);
  if (pages.length === 0) return countIn(s.root);
  for (const p of pages) {
    const tree = p.id === active ? s.root : p.root;
    for (const [name, n] of countIn(tree)) out.set(name, (out.get(name) ?? 0) + n);
  }
  return out;
}

export interface AssetLibraryState {
  items: GridAsset[];
  projectItems: GridAsset[];
  /** 已嵌入工程文件的素材名 */
  embedded: Set<string>;
  loading: boolean;
  reload: () => Promise<void>;
}

export function useAssetLibrary(): AssetLibraryState {
  const scene = useScene((s) => s.scene);
  const [items, setItems] = useState<GridAsset[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await window.bc.listAssets();
      setItems((Array.isArray(list) ? list : []).map((a) => ({
        name: a.name,
        url: a.url,
        thumbUrl: a.thumbUrl ?? null,
        bytes: a.bytes,
        mtime: a.mtime,
        kind: a.kind
      })));
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  // 嵌入状态（场景里记着，保存时按这个名单把字节写进工程容器）
  const embeddedList = (scene as { embeddedAssets?: { name: string }[] }).embeddedAssets ?? [];
  const embedded = new Set(embeddedList.map((e) => e.name));

  const refs = scanAssetRefs(scene);
  const byName = new Map(items.map((a) => [a.name, a]));
  /**
   * 顺序定格（用户要求）：「项目素材会把插入数量最多的放在前面，但在这个页面插入的时候，
   * 数量变多了不要直接刷新排到前面，下次进来时再变。」
   * 做法：第一次算出来的顺序记在 ref 里，之后新增的引用只改角标数字，不改位置；
   * 新出现的素材排在最后。组件卸载/重新进入 → ref 清空 → 按新次数重排。
   */
  const orderRef = useRef<string[] | null>(null);
  const sorted = [...refs.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
  const ordered = (() => {
    const prev = orderRef.current;
    if (!prev || prev.length === 0) return sorted;
    const rank = new Map(prev.map((n, i) => [n, i]));
    return sorted.slice().sort((a, b) => {
      const ra = rank.has(a[0]) ? rank.get(a[0])! : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(b[0]) ? rank.get(b[0])! : Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return (b[1] - a[1]) || a[0].localeCompare(b[0]);
    });
  })();
  orderRef.current = ordered.map((x) => x[0]);
  const projectItems: GridAsset[] = ordered
    .map(([name, count]) => {
      const hit = byName.get(name);
      if (hit) return { ...hit, refs: count, embedded: embedded.has(name) };
      return {
        name,
        url: '',
        thumbUrl: null,
        kind: 'other' as const,
        missing: true,
        refs: count,
        embedded: embedded.has(name)
      };
    });

  return {
    items: items.map((a) => ({ ...a, embedded: embedded.has(a.name) })),
    projectItems,
    embedded,
    loading,
    reload
  };
}