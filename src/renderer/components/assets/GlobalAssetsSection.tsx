// ============================================================================
// BlockCanvas · 全局素材管理（设置页，v0.4.7 第 8 批，第 9 批改成"直接删"）
// ----------------------------------------------------------------------------
// 用户原话（第 9 批）：「设置内：删除素材不是本机删除了素材，只是记录的条目删除了。
//   所以删除的时候不要全屏弹窗了，直接就删除即可。但是画布内的全局素材保留提示。」
//
// 所以这里的删除和画布里的删除**行为不同**：
//   · 设置页 = 管理素材库本身 → 点删除直接删（只删库里的副本，不动电脑上的原文件），
//     删完给一条 toast；引用清空这件事仍然会发生（它就在场景里），toast 里会说明。
//   · 画布里的素材面板 = 正在编辑，误删代价大 → 保留确认框。
import { useCallback, useState } from 'react';
import { Icon } from '../Icon';
import { showToast } from '@lib/toast';
import { AssetGrid, type GridAsset } from './AssetGrid';
import { AssetLightbox } from './AssetLightbox';
import { useAssetLibrary } from './useAssetLibrary';
import { clearAssetReferences, deleteAssetFromLibrary } from '@lib/assetOps';

const fmtSize = (n: number) => {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
};

export function GlobalAssetsSection() {
  const { items, loading, reload } = useAssetLibrary();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<GridAsset | null>(null);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());

  const totalBytes = items.reduce((n, a) => n + (a.bytes || 0), 0);
  const byKind = items.reduce<Record<string, number>>((acc, a) => {
    acc[a.kind] = (acc[a.kind] ?? 0) + 1;
    return acc;
  }, {});

  const importFiles = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await window.bc.importAssets();
      if (r?.canceled) return;
      if (!r?.ok) { showToast('导入失败', 'err'); return; }
      await reload();
      showToast(`已导入 ${r.items?.length || 0} 个素材`);
    } finally {
      setBusy(false);
    }
  }, [busy, reload]);

  /** 直接删：不弹确认；引用清空照样做（可撤销），并在 toast 里说明影响面 */
  const remove = useCallback(async (a: GridAsset) => {
    const refs = a.refs ?? 0;
    setLeaving(new Set([a.name]));
    window.setTimeout(() => setLeaving(new Set()), 170);
    const cleared = refs > 0 ? clearAssetReferences(a.name) : 0;
    const r = await deleteAssetFromLibrary(a.name);
    if (!r.ok) { showToast('删除失败：' + (r.error || '未知原因'), 'err'); return; }
    await reload();
    showToast(cleared > 0
      ? `已删除「${a.name}」，并清空画布上 ${cleared} 处引用（可撤销）`
      : `已删除「${a.name}」（只删素材库里的副本，不动电脑上的原文件）`);
  }, [reload]);

  return (
    <>
      <div className="fluent-group-title">素材库概览</div>
      <div className="webdata-grid asset-stat-grid">
        <div className="webdata-stat"><b>{items.length}</b><span>素材总数</span></div>
        <div className="webdata-stat"><b>{byKind.image ?? 0}</b><span>图片</span></div>
        <div className="webdata-stat"><b>{(byKind.video ?? 0) + (byKind.audio ?? 0)}</b><span>音视频</span></div>
        <div className="webdata-stat"><b>{fmtSize(totalBytes)}</b><span>总占用</span></div>
      </div>

      <div className="fluent-card">
        <div className="fluent-card-icon"><Icon name="importFolder" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">导入素材到素材库</div>
          <div className="fluent-card-desc">
            选本机的图片、视频或音频，按内容去重后收进素材库；同一个文件导入两次只会有一份。
            这里的素材在所有工程里都能用。
          </div>
        </div>
        <div className="fluent-card-ctrl">
          <button type="button" className="fluent-action-btn" disabled={busy} onClick={() => void importFiles()}>
            {busy ? '导入中…' : '导入素材…'}
          </button>
        </div>
      </div>

      <div className="fluent-group-title">全部素材</div>
      <div className="asset-global-wrap">
        <AssetGrid
          items={items}
          loading={loading}
          resetKey="settings"
          onPreview={setPreview}
          onDelete={remove}
          leaving={leaving}
          emptyText="素材库还是空的。"
          emptyHint="点上面的「导入素材…」把本机图片、视频、音频收进来。"
        />
      </div>
      <div className="fluent-hint">
        左键预览，右键删除（这里直接删，不再弹确认；只删素材库里的副本，不动电脑上的原文件）。
        如果画布正在用它，引用会被清空，这一步可以撤销。
      </div>

      <AssetLightbox asset={preview} onClose={() => setPreview(null)} />
    </>
  );
}