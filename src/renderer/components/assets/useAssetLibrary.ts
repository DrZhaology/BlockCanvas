// ============================================================================
// BlockCanvas · 素材库数据（v0.4.7 第 8 批）
// ----------------------------------------------------------------------------
// 面板要同时回答两个问题：
//   ① 「这个工程里用到哪些素材」——直接从场景里扫 `bc-img://asset/<名字>`；
//   ② 「素材库里还有哪些」——`window.bc.listAssets()`（桌面端 = data/cache/assets，
//      网页端 = IndexedDB assets）。
//
// 为什么项目素材要"扫场景"而不是"读工程容器"：
//   · 两端共用同一份渲染层，网页端根本没有容器可读；
//   · 多页工程的页表在 scene 顶层，扫一遍 JSON 天然覆盖所有页（用户要求"多页共用"）；
//   · 引用计数（同一张图被 5 个元素用）只有扫场景才拿得到，删除前要告诉用户影响面。
//
// 扫描用 JSON.stringify + 正则，而不是递归遍历每个字段：
//   素材引用只会出现在字符串里（src / url(...) / background-image），递归遍历既慢又容易漏
//   自定义字段（插件写入的、模板带来的）。字符串化后的正则对这两种都是"全命中"。
import { useCallback, useEffect, useState } from 'react';
import { useScene } from '@store/sceneStore';
import type { GridAsset } from './AssetGrid';

/** 容器内素材引用（与桌面端一致） */
const ASSET_REF_RE = /bc-img:\/\/asset\/([^"'\\\s)]+)/g;

export function scanAssetRefs(scene: unknown): Map<string, number> {
  const out = new Map<string, number>();
  let text = '';
  try { text = JSON.stringify(scene ?? {}); } catch { return out; }
  ASSET_REF_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ASSET_REF_RE.exec(text))) {
    let name = m[1];
    try { name = decodeURIComponent(name); } catch { /* 名字里本来就没有转义字符 */ }
    out.set(name, (out.get(name) ?? 0) + 1);
  }
  return out;
}

export interface AssetLibraryState {
  /** 素材库全部条目 */
  items: GridAsset[];
  /** 当前工程实际引用的（含"缺失"占位项） */
  projectItems: GridAsset[];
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

  // 工程素材：引用计数 + 库里的元数据（库里没有的标"缺失"）
  const refs = scanAssetRefs(scene);
  const byName = new Map(items.map((a) => [a.name, a]));
  const projectItems: GridAsset[] = [...refs.entries()]
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
    .map(([name, count]) => {
      const hit = byName.get(name);
      if (hit) return { ...hit, refs: count };
      return {
        name,
        url: '',
        thumbUrl: null,
        kind: 'other' as const,
        missing: true,
        refs: count
      };
    });

  return { items, projectItems, loading, reload };
}