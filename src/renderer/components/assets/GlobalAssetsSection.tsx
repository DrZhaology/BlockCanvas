// ============================================================================
// BlockCanvas · 全局素材管理（设置页，v0.4.7 第 8 批）
// ----------------------------------------------------------------------------
// 用户原话：「设置里的全局素材管理」。
//
// 底部面板的素材库是"边做边用"，这里回答的是"我的素材仓库现在有多大、有没有垃圾"：
//   · 顶上一排统计（数量 / 总占用 / 其中图片与音视频各多少）
//   · 导入素材（与面板同一个 IPC）
//   · 网格：左键=预览（管理场景不插元素，避免手滑把东西放进画布），右键=预览/删除
// 删除逻辑与面板共用 lib/assetOps（会先清引用、可撤销）。
import { useCallback, useState } from 'react';
import { Icon } from '../Icon';
import { showToast } from '@lib/toast';
import { appConfirm } from '@lib/appConfirm';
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

  const remove = useCallback(async (a: GridAsset) => {
    const refs = a.refs ?? 0;
    const ok = await appConfirm({
      title: '删除这个素材？',
      body: `「${a.name}」会从素材库里删掉。${refs > 0 ? `\n\n当前工程有 ${refs} 处在引用它，删除后那些地方会变成空白（可以撤销）。` : ''}`,
      okText: '删除',
      cancelText: '取消',
      danger: true
    });
    if (!ok) return;
    if (refs > 0) clearAssetReferences(a.name);
    const r = await deleteAssetFromLibrary(a.name);
    if (!r.ok) { showToast('删除失败：' + (r.error || '未知原因'), 'err'); return; }
    await reload();
    showToast('已删除');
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
          emptyText="素材库还是空的。"
          emptyHint="点上面的「导入素材…」把本机图片、视频、音频收进来。"
        />
      </div>
      <div className="fluent-hint">
        左键预览，右键可以删除。删除前会提示有多少元素在引用它；引用会被清空，而且可以撤销。
      </div>

      <AssetLightbox asset={preview} onClose={() => setPreview(null)} />
    </>
  );
}