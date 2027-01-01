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
// 第 14 批（用户："已嵌入的素材不会在项目素材里立刻显示，这是显示 BUG"）：
//   项目素材段以前只列**被引用的**素材；而"嵌入"的语义是"先装进工程、还没插到页面"，
//   于是刚嵌入的卡片根本不在列表里，用户以为没生效。现在 = 引用集合 ∪ 嵌入名单。
//
// 嵌入状态：`scene.embeddedAssets` 里有的素材，卡片用淡蓝底 + 「已嵌入」标识。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  const [statusSeq, setStatusSeq] = useState(0);
  const [sourceStatus, setSourceStatus] = useState<Record<string, { ok: boolean; sourceKind?: string; recoveredFrom?: 'search' | 'export'; frozen?: boolean; missing?: boolean }>>({});
  /** 磁盘名 → 显示名（素材文件丢失后，缺失卡片还能显示当初的文件名） */
  const nameMemo = useRef<Map<string, string>>(new Map());

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await window.bc.listAssets();
      setItems((Array.isArray(list) ? list : []).map((a) => ({
        name: a.name,
        // v0.4.7 第 15 批：卡片上显示**原始文件名**，磁盘哈希名只当 key 用
        originalName: a.originalName || a.name,
        displayName: a.displayName || a.originalName || a.name,
        url: a.url,
        thumbUrl: a.thumbUrl ?? null,
        bytes: a.bytes,
        mtime: a.mtime,
        kind: a.kind,
        sourceKind: a.sourceKind,
        sourcePath: a.sourcePath,
        missing: a.missing
      })));
      // 记一份「磁盘名 → 显示名」：素材文件被人从磁盘删掉后，缺失卡片仍能显示当初的文件名
      // （否则用户看到的就是一串哈希，根本认不出丢的是哪张图）。
      const memo = nameMemo.current;
      for (const a of Array.isArray(list) ? list : []) {
        memo.set(a.name, a.displayName || a.originalName || a.name);
      }
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
      setStatusSeq((n) => n + 1);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  // v0.4.7 第 23 批收尾：项目素材是零复制引用 —— 向主进程问每个源是否还在
  // （缺源时会顺手自动搜索重连；从上次导出找回的标 recoveredFrom='export'）。
  const statusNames = useMemo(() => {
    const s = scene as { embeddedAssets?: { name: string }[]; projectAssets?: { name: string }[] };
    const set = new Set<string>();
    for (const n of scanAssetRefs(scene).keys()) set.add(n);
    for (const e of s.projectAssets ?? []) if (e?.name) set.add(e.name);
    for (const e of s.embeddedAssets ?? []) if (e?.name) set.add(e.name);
    return [...set];
  }, [scene]);
  useEffect(() => {
    let alive = true;
    const names = statusNames;
    if (names.length === 0) { setSourceStatus({}); return; }
    const timer = window.setTimeout(() => {
      void window.bc.assetSourceStatus?.(names).then((r) => {
        if (!alive || !r?.ok) return;
        const next: Record<string, { ok: boolean; sourceKind?: string; recoveredFrom?: 'search' | 'export'; frozen?: boolean; missing?: boolean }> = {};
        for (const it of r.items || []) next[it.name] = { ok: it.ok, sourceKind: it.sourceKind, recoveredFrom: it.recoveredFrom, frozen: it.frozen, missing: it.missing };
        setSourceStatus(next);
      }).catch(() => { /* 忽略状态查询失败，卡片仍可显示 */ });
    }, 80);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [statusNames, statusSeq]);

  /**
   * 顺序定格（用户要求）：「项目素材会把插入数量最多的放在前面，但在这个页面插入的时候，
   * 数量变多了不要直接刷新排到前面，下次进来时再变。」
   * 做法：第一次算出来的顺序记在 ref 里，之后新增的引用只改角标数字，不改位置；
   * 新出现的素材排在最后。组件卸载/重新进入 → ref 清空 → 按新次数重排。
   */
  const orderRef = useRef<string[] | null>(null);

  const embeddedNames = useMemo(() => {
    const list = (scene as { embeddedAssets?: { name: string }[] }).embeddedAssets ?? [];
    return new Set(list.map((e) => e.name));
  }, [scene]);
  /** 已进入项目素材栏的素材（粘性，不随画布引用消失） */
  const retainedNames = useMemo(() => {
    const list = (scene as { projectAssets?: { name: string }[] }).projectAssets ?? [];
    return new Set(list.map((e) => e.name));
  }, [scene]);
  /** 素材来源元信息：embeddedAssets ∪ projectAssets（HTML 导入的 fromHtml/fromDataUri/label） */
  const metaByName = useMemo(() => {
    type Meta = {
      fromHtml?: boolean; fromDataUri?: boolean; label?: string; originalName?: string; bytes?: number;
      sourceKind?: string; originalPath?: string; inlineSourcePath?: string; sourceUrl?: string; mime?: string; frozen?: boolean;
    };
    const m = new Map<string, Meta>();
    const s = scene as { embeddedAssets?: ({ name: string } & Meta)[]; projectAssets?: ({ name: string } & Meta)[] };
    for (const e of [...(s.projectAssets ?? []), ...(s.embeddedAssets ?? [])]) {
      const prev = m.get(e.name) || {};
      m.set(e.name, {
        fromHtml: Boolean(prev.fromHtml || e.fromHtml),
        fromDataUri: Boolean(prev.fromDataUri || e.fromDataUri),
        label: prev.label || e.label,
        originalName: prev.originalName || e.originalName,
        bytes: prev.bytes ?? e.bytes,
        sourceKind: prev.sourceKind || e.sourceKind,
        originalPath: prev.originalPath || e.originalPath,
        inlineSourcePath: prev.inlineSourcePath || e.inlineSourcePath,
        sourceUrl: prev.sourceUrl || e.sourceUrl,
        mime: prev.mime || e.mime,
        frozen: Boolean(prev.frozen || e.frozen)
      });
    }
    return m;
  }, [scene]);

  /**
   * v0.4.7 第 14 批：`items` / `projectItems` 都用 useMemo 固定引用。
   * 以前每次渲染都新建数组 → `AssetGrid` 的 FLIP effect 依赖 `[items]` 每次都跑，
   * 拖面板宽度 / 窗口缩放时把每张卡按"旧位置−新位置"整段推开再滑回（"素材全部消失 / 抽搐"）。
   */
  const decoratedItems = useMemo(
    () => items.map((a) => {
      const meta = metaByName.get(a.name);
      return {
        ...a,
        embedded: embeddedNames.has(a.name),
        retained: retainedNames.has(a.name),
        fromHtml: Boolean(meta?.fromHtml),
        fromDataUri: Boolean(meta?.fromDataUri),
        ...(meta?.label ? { displayName: meta.label, originalName: meta.label } : {})
      };
    }),
    [items, embeddedNames, retainedNames, metaByName]
  );

  const state = useMemo(() => {
    const refs = scanAssetRefs(scene);
    const byName = new Map(items.map((a) => [a.name, a]));
    const sorted = [...refs.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
    const prev = orderRef.current;
    const ordered = (() => {
      if (!prev || prev.length === 0) return sorted;
      const rank = new Map(prev.map((n, i) => [n, i]));
      return sorted.slice().sort((a, b) => {
        const ra = rank.has(a[0]) ? rank.get(a[0])! : Number.MAX_SAFE_INTEGER;
        const rb = rank.has(b[0]) ? rank.get(b[0])! : Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
        return (b[1] - a[1]) || a[0].localeCompare(b[0]);
      });
    })();
    // 已嵌入但还没插到页面上的素材：追加在最后（否则"刚嵌入却看不见"）
    const referenced = new Set(ordered.map(([n]) => n));
    const extra = [...new Set([...embeddedNames, ...retainedNames])].filter((n) => !referenced.has(n))
      .sort((a, b) => a.localeCompare(b))
      .map((n) => [n, 0] as [string, number]);
    const all = [...ordered, ...extra];
    orderRef.current = all.map((x) => x[0]);

    const projectItems: GridAsset[] = all.map(([name, count]) => {
      const st = sourceStatus[name];
      const hit = byName.get(name);
      if (hit) {
        const meta = metaByName.get(name);
        return {
          ...hit, refs: count, embedded: embeddedNames.has(name), retained: retainedNames.has(name),
          fromHtml: Boolean(meta?.fromHtml), fromDataUri: Boolean(meta?.fromDataUri),
          frozen: Boolean(meta?.frozen || st?.frozen),
          recoveredFrom: st?.recoveredFrom,
          ...(st && !st.ok ? { missing: true, url: '' } : {}),
          ...(meta?.label ? { displayName: meta.label, originalName: meta.label } : {})
        };
      }
      // v0.4.7 第 23 批（方案 R）：项目素材不复制进全局库 —— 清单里有来源/元信息的直接合成项目卡片，
      // 不再要求它出现在 listAssets()（全局素材库只列用户手动添加的素材）。
      const meta = metaByName.get(name);
      if (meta && (meta.sourceKind || meta.fromHtml || meta.originalPath || meta.inlineSourcePath || meta.sourceUrl)) {
        const ext = (name.split('.').pop() || '').toLowerCase();
        const kind = /^(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/.test(ext) ? 'image'
          : /^(mp4|webm|ogv|mov|mkv|m4v)$/.test(ext) ? 'video'
            : /^(mp3|wav|ogg|flac|m4a|aac|opus)$/.test(ext) ? 'audio' : 'other';
        const display = meta.label || meta.originalName || nameMemo.current.get(name) || name;
        return {
          name,
          url: `bc-img://asset/${encodeURIComponent(name)}`,
          thumbUrl: null,
          kind,
          bytes: meta.bytes,
          mime: meta.mime,
          refs: count,
          embedded: embeddedNames.has(name),
          retained: retainedNames.has(name),
          fromHtml: Boolean(meta.fromHtml),
          fromDataUri: Boolean(meta.fromDataUri),
          sourceKind: meta.sourceKind,
          originalPath: meta.originalPath,
          inlineSourcePath: meta.inlineSourcePath,
          sourceUrl: meta.sourceUrl,
          sourcePath: meta.originalPath,
          frozen: Boolean(meta.frozen || st?.frozen),
          recoveredFrom: st?.recoveredFrom,
          ...(st && !st.ok ? { missing: true, url: '' } : {}),
          originalName: display,
          displayName: display
        };
      }
      // 引用了但库里没有 → 缺失卡片；嵌入名单里有但库里没了 → 仍然很可能是缺失
      const remembered = nameMemo.current.get(name);
      return {
        name,
        url: '',
        thumbUrl: null,
        kind: 'other' as const,
        missing: true,
        refs: count,
        embedded: embeddedNames.has(name),
        retained: retainedNames.has(name),
        fromHtml: Boolean(metaByName.get(name)?.fromHtml),
        fromDataUri: Boolean(metaByName.get(name)?.fromDataUri),
        frozen: Boolean(metaByName.get(name)?.frozen || st?.frozen),
        recoveredFrom: st?.recoveredFrom,
        ...(remembered ? { originalName: remembered, displayName: remembered } : {})
      };
    });

    return {
      items: decoratedItems,
      projectItems
    };
  }, [scene, embeddedNames, retainedNames, metaByName, items, decoratedItems]);

  return {
    items: state.items,
    projectItems: state.projectItems,
    embedded: embeddedNames,
    loading,
    reload
  };
}
