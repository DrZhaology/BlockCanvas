// ============================================================================
// BlockCanvas · 素材库（v0.4.5 起，v0.4.7 第 8 批重做）
// ----------------------------------------------------------------------------
// 用户的两轮要求叠在一起：
//   ① v0.4.5：「素材库要能复用，不要每次重新去文件管理器翻」
//   ② v0.4.7：「无限滚动加载；分两板块——项目素材在上（多页共用）、全局素材在下；
//              右键可以预览（滚轮缩放/Shift 平移/Ctrl 缩放/Esc）和删除」
//
// 两个板块的语义：
//   · **项目素材** = 当前工程里**真的用到**的素材（扫场景里的 bc-img://asset/<名字>）。
//     多页工程天然共用一份（页表挂在 scene 顶层，扫描是全量的）。
//     删除时的提示会告诉你"有 N 处在用"，避免误删后画布上一片空白。
//   · **全局素材** = 素材库里的全部文件（桌面端 data/cache/assets，网页端 IndexedDB assets），
//     包括当前工程还没用到的 —— 那是"我的素材仓库"。
//
// 为什么左键仍然是"插入到画布"：这是 v0.4.5 就定下的手感（点一下就放上去），
// 右键才出菜单（预览 / 插入 / 删除），两者不抢同一个手势。
import { useCallback, useState } from 'react';
import { showToast } from '@lib/toast';
import { appConfirm } from '@lib/appConfirm';
import { Icon } from './Icon';
import { AssetGrid, type GridAsset } from './assets/AssetGrid';
import { AssetLightbox } from './assets/AssetLightbox';
import { useAssetLibrary } from './assets/useAssetLibrary';
import { clearAssetReferences, deleteAssetFromLibrary, insertAssetToCanvas } from '@lib/assetOps';

export function AssetGallery() {
  const { items, projectItems, loading, reload } = useAssetLibrary();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<GridAsset | null>(null);
  const [projOpen, setProjOpen] = useState(true);
  const [globalOpen, setGlobalOpen] = useState(true);

  const insert = useCallback((a: GridAsset) => {
    if (a.missing) { showToast('这个素材文件已经不在了，插进去也是空的', 'err'); return; }
    const ok = insertAssetToCanvas(a.name, a.kind);
    if (ok) showToast(`已插入 ${a.kind === 'image' ? '图片' : a.kind === 'video' ? '视频' : '音频'}`);
  }, []);

  const importFiles = async () => {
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
  };

  const remove = async (a: GridAsset) => {
    const refs = a.refs ?? 0;
    const ok = await appConfirm({
      title: '删除这个素材？',
      body:
        `「${a.name}」会从素材库里删掉。\n` +
        (refs > 0
          ? `\n注意：当前工程有 ${refs} 处在引用它，删除后那些地方会变成空白（可以撤销）。`
          : '\n当前工程没有引用它，删掉不影响画布。'),
      okText: '删除',
      cancelText: '取消',
      danger: true
    });
    if (!ok) return;
    // 引用它的元素先清空 src，避免留一堆指向不存在文件的死链
    const cleared = refs > 0 ? clearAssetReferences(a.name) : 0;
    const r = await deleteAssetFromLibrary(a.name);
    if (!r.ok) { showToast('删除失败：' + (r.error || '未知原因'), 'err'); return; }
    await reload();
    showToast(cleared > 0 ? `已删除，并清空了 ${cleared} 处引用` : '已删除');
  };

  return (
    <div className="asset-gallery">
      <div className="asset-gallery-head">
        <span className="asset-gallery-title">
          <Icon name="image" size={13} /> 素材库
          <span className="asset-gallery-count">{items.length}</span>
        </span>
        <button className="btn-mini" onClick={() => void importFiles()} disabled={busy}>
          {busy ? '导入中…' : '导入素材…'}
        </button>
      </div>

      {/* —— 项目素材（上）—— */}
      <div className="asset-section">
        <button className="asset-section-head" onClick={() => setProjOpen((v) => !v)}>
          <Icon name={projOpen ? 'chevronDown' : 'chevronRight'} size={12} />
          <span className="asset-section-title">项目素材</span>
          <span className="asset-section-count">{projectItems.length}</span>
          <span className="asset-section-hint">这个工程里用到的（多页共用）</span>
        </button>
        {projOpen && (
          <AssetGrid
            items={projectItems}
            loading={loading}
            resetKey="project"
            onInsert={insert}
            onPreview={setPreview}
            onDelete={remove}
            emptyText="这个工程还没用到素材。"
            emptyHint="插入图片/视频，或把下面的全局素材拖进来，这里就会出现。"
          />
        )}
      </div>

      {/* —— 全局素材（下）—— */}
      <div className="asset-section">
        <button className="asset-section-head" onClick={() => setGlobalOpen((v) => !v)}>
          <Icon name={globalOpen ? 'chevronDown' : 'chevronRight'} size={12} />
          <span className="asset-section-title">全局素材</span>
          <span className="asset-section-count">{items.length}</span>
          <span className="asset-section-hint">素材库里的全部文件</span>
        </button>
        {globalOpen && (
          <AssetGrid
            items={items}
            loading={loading}
            resetKey="global"
            onInsert={insert}
            onPreview={setPreview}
            onDelete={remove}
            emptyText="素材库还是空的。"
            emptyHint="点上面的「导入素材…」把本机图片、视频、音频收进库；工程里用过的素材保存后也会自动进来。"
          />
        )}
      </div>

      <AssetLightbox asset={preview} onClose={() => setPreview(null)} />
    </div>
  );
}