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
import { SelectionBar, SelectToggle } from './SelectionBar';
import { useAssetLibrary } from './useAssetLibrary';
import { clearAssetReferences, deleteAssetFromLibrary } from '@lib/assetOps';
import { DEFAULT_COMPRESS_MB, readCompressThresholdMB, writeCompressThresholdMB, readAssetCols, writeAssetCols, assetColsRange } from '@lib/assetPrefs';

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
  /** 多选（用户要求设置在设置里也能多选删除）：按点选顺序存名字 */
  const [selected, setSelected] = useState<string[]>([]);
  const [selectMode, setSelectMode] = useState(false);
  const [threshold, setThreshold] = useState(() => String(readCompressThresholdMB()));
  // v0.4.7 第 14 批：底部 / 左侧的每行素材数分开设置（数字输入，不要选择框）
  const [colsBottom, setColsBottom] = useState(() => String(readAssetCols('bottom')));
  const [colsLeft, setColsLeft] = useState(() => String(readAssetCols('left')));

  const toggleSelect = useCallback((name: string) => {
    // 用户第 13 批的规范：手动清到 0 个 → 自动退出多选
    const next = selected.includes(name) ? selected.filter((n) => n !== name) : [...selected, name];
    setSelected(next);
    if (next.length === 0) setSelectMode(false);
  }, [selected]);
  const exitSelect = useCallback(() => { setSelected([]); setSelectMode(false); }, []);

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

  /** 批量删除（设置里直接删，不弹确认；引用照样清空，可撤销） */
  const removeMany = useCallback(async (names: string[]) => {
    if (names.length === 0) return;
    setLeaving(new Set(names));
    window.setTimeout(() => setLeaving(new Set()), 170);
    let cleared = 0;
    for (const name of names) {
      const refs = items.find((x) => x.name === name)?.refs ?? 0;
      if (refs > 0) cleared += clearAssetReferences(name);
      await deleteAssetFromLibrary(name);
    }
    exitSelect();
    await reload();
    showToast(cleared > 0
      ? `已删除 ${names.length} 个素材，并清空画布上 ${cleared} 处引用（可撤销）`
      : `已删除 ${names.length} 个素材（只删素材库里的副本，不动电脑上的原文件）`);
  }, [items, reload, exitSelect]);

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

      <div className="fluent-card">
        <div className="fluent-card-icon"><Icon name="image" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">大图嵌入前的压缩提示阈值</div>
          <div className="fluent-card-desc">
            嵌入工程时，超过这个体积的图片会先问一句"是否压缩后再嵌入"（压缩 = 质量 85% 的 JPG，
            最长边超过 4000 像素会等比缩小）。低于阈值的图片直接原样嵌入。可以填小数，例如 0.5。
          </div>
        </div>
        <div className="fluent-card-ctrl asset-threshold-ctrl">
          <label className="asset-threshold-field" title="单位 MB；默认 0.5，可填小数">
            <input
              className="asset-threshold-input"
              type="number"
              min="0.1"
              max="200"
              step="0.1"
              aria-label="大图嵌入前的压缩提示阈值（MB）"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              onBlur={() => {
                const n = Number(threshold);
                writeCompressThresholdMB(n);
                setThreshold(String(readCompressThresholdMB()));
                showToast(`阈值已保存：${readCompressThresholdMB()} MB`);
              }}
            />
            <span className="asset-threshold-unit">MB</span>
          </label>
          <button
            type="button"
            className="fluent-action-btn"
            onClick={() => { setThreshold(String(DEFAULT_COMPRESS_MB)); writeCompressThresholdMB(DEFAULT_COMPRESS_MB); }}
            title="恢复默认 0.5 MB"
          >恢复默认</button>
        </div>
      </div>

      <div className="fluent-card">
        <div className="fluent-card-icon"><Icon name="layout" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">素材每行显示多少个</div>
          <div className="fluent-card-desc">
            底部面板与左侧面板分开设置，直接填数字（不是选择框）。列数会撑满整行，
            右侧不再留一块塞不下下一张卡片的空白。
          </div>
        </div>
        <div className="fluent-card-ctrl asset-threshold-ctrl">
          <label className="asset-threshold-field" title={`底部布局：${assetColsRange('bottom')[0]}~${assetColsRange('bottom')[1]} 个`}>
            <span className="asset-threshold-unit">底部</span>
            <input
              className="asset-threshold-input"
              type="number"
              min={assetColsRange('bottom')[0]}
              max={assetColsRange('bottom')[1]}
              step="1"
              aria-label="底部素材每行显示多少个"
              value={colsBottom}
              onChange={(e) => setColsBottom(e.target.value)}
              onBlur={() => {
                const n = writeAssetCols('bottom', Number(colsBottom));
                setColsBottom(String(n));
                showToast(`底部素材每行 ${n} 个`);
              }}
            />
            <span className="asset-threshold-unit">个</span>
          </label>
          <label className="asset-threshold-field" title={`左侧布局：${assetColsRange('left')[0]}~${assetColsRange('left')[1]} 个`}>
            <span className="asset-threshold-unit">左侧</span>
            <input
              className="asset-threshold-input"
              type="number"
              min={assetColsRange('left')[0]}
              max={assetColsRange('left')[1]}
              step="1"
              aria-label="左侧素材每行显示多少个"
              value={colsLeft}
              onChange={(e) => setColsLeft(e.target.value)}
              onBlur={() => {
                const n = writeAssetCols('left', Number(colsLeft));
                setColsLeft(String(n));
                showToast(`左侧素材每行 ${n} 个`);
              }}
            />
            <span className="asset-threshold-unit">个</span>
          </label>
        </div>
      </div>

      <div className="fluent-group-title">全部素材</div>
      {/* 统一多选条（第 13 批）：开多选后「多选」按钮消失，改成这条；0 个也要显示 */}
      {selectMode ? (
        <SelectionBar
          className="asset-global-selbar"
          count={selected.length}
          onSelectAll={() => setSelected(items.map((a) => a.name))}
          onCancel={exitSelect}
          onDelete={() => void removeMany(selected)}
        />
      ) : (
        <div className="asset-global-actions">
          <SelectToggle onClick={() => setSelectMode(true)} />
        </div>
      )}
      <div className="asset-global-wrap">
        <AssetGrid
          items={items}
          loading={loading}
          resetKey="settings"
          onPreview={setPreview}
          onDelete={remove}
          onDeleteSelected={(list) => void removeMany(list.map((a) => a.name))}
          selected={selectMode ? selected : undefined}
          onToggleSelect={selectMode ? toggleSelect : undefined}
          leaving={leaving}
          emptyText="素材库还是空的。"
          emptyHint="点上面的「导入素材…」把本机图片、视频、音频收进来。"
        />
      </div>
      <div className="fluent-hint">
        左键预览，右键删除（这里直接删，不再弹确认；只删素材库里的副本，不动电脑上的原文件）。
        如果画布正在用它，引用会被清空，这一步可以撤销。开启多选后可以一次删多个。
      </div>

      <AssetLightbox asset={preview} onClose={() => setPreview(null)} />
    </>
  );
}