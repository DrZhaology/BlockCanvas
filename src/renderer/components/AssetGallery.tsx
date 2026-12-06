// ============================================================================
// BlockCanvas · 素材库（v0.4.5 起，v0.4.7 第 9 批：多选 / 嵌入 / 删除动画）
// ----------------------------------------------------------------------------
// 用户这几轮的要求叠在一起：
//   ① v0.4.5：「素材库要能复用，不要每次重新去文件管理器翻」
//   ② 第 8 批：无限滚动；两大板块（项目素材在上、全局素材在下）；右键预览/删除；
//      全局素材在设置里也能管
//   ③ 第 9 批：多选 + 批量删除；右键菜单样式；删除后空位留着让后面的补上来；
//      两段展开/收起有动画；空态高度收小；引用计数修正（以前只有偶数）；
//      「嵌入项目文件」（蓝色卡片，可取消）；大图压缩后嵌入；视频/音频卡片与预览
//
// 两个板块的语义：
//   · 项目素材 = 当前工程里**真的用到**的素材（扫场景，多页共用）。
//   · 全局素材 = 素材库里的全部文件（桌面端 data/cache/assets，网页端 IndexedDB assets）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { showToast } from '@lib/toast';
import { appConfirm } from '@lib/appConfirm';
import { Icon } from './Icon';
import { AssetGrid, type GridAsset } from './assets/AssetGrid';
import { AssetLightbox } from './assets/AssetLightbox';
import { useAssetLibrary } from './assets/useAssetLibrary';
import { clearAssetReferences, deleteAssetFromLibrary, insertAssetToCanvas } from '@lib/assetOps';
import { useScene } from '@store/sceneStore';

/** 图片超过这个体积就提示"工程会变大"并给压缩选项（用户口述：5MB） */
const IMG_WARN_BYTES = 5 * 1024 * 1024;
/** 视频只提示不压缩（用户口述：100MB） */
const VIDEO_WARN_BYTES = 100 * 1024 * 1024;

const fmtMB = (n?: number) => `${((Number(n) || 0) / 1024 / 1024).toFixed(1)} MB`;

export function AssetGallery() {
  const { items, projectItems, loading, reload } = useAssetLibrary();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<GridAsset | null>(null);
  const [projOpen, setProjOpen] = useState(true);
  const [globalOpen, setGlobalOpen] = useState(true);
  /** 多选：按素材名，两个板块共用一份 */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  /** 正在播删除动画的卡片（先出场再真正移除） */
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const leaveTimer = useRef(0);

  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  const toggleSelect = useCallback((name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  }, []);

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

  /** 先播 150ms 出场动画，再从库里真删（用户：「删除后空位留着，后面的补上来」） */
  const animateRemove = (names: string[]) => {
    if (names.length === 0) return;
    setLeaving((prev) => new Set([...prev, ...names]));
    window.clearTimeout(leaveTimer.current);
    leaveTimer.current = window.setTimeout(() => {
      setLeaving(new Set());
    }, 170);
  };

  const removeOne = async (a: GridAsset) => {
    const refs = a.refs ?? 0;
    // 画布内的删除仍然先确认（用户要求保留这里的提示；设置里才是直接删）
    const ok = await appConfirm({
      title: '删除这个素材？',
      body:
        `「${a.name}」会从素材库里删掉（只删素材库里的副本，不删你电脑上的原文件）。\n` +
        (refs > 0
          ? `\n注意：当前工程有 ${refs} 处在引用它，删除后那些地方会变成空白（可以撤销）。`
          : '\n当前工程没有引用它，删掉不影响画布。'),
      okText: '删除',
      cancelText: '取消',
      danger: true
    });
    if (!ok) return;
    animateRemove([a.name]);
    const cleared = refs > 0 ? clearAssetReferences(a.name) : 0;
    const r = await deleteAssetFromLibrary(a.name);
    if (!r.ok) { showToast('删除失败：' + (r.error || '未知原因'), 'err'); return; }
    setSelected((prev) => { const n = new Set(prev); n.delete(a.name); return n; });
    await reload();
    showToast(cleared > 0 ? `已删除，并清空了 ${cleared} 处引用` : '已删除');
  };

  const removeSelected = async () => {
    const names = [...selected];
    if (names.length === 0) return;
    const ok = await appConfirm({
      title: `删除选中的 ${names.length} 个素材？`,
      body: '会从素材库里删掉这些副本（不动你电脑上的原文件）。工程里引用它们的地方会被清空，可以撤销。',
      okText: '删除',
      cancelText: '取消',
      danger: true
    });
    if (!ok) return;
    animateRemove(names);
    const all = [...items, ...projectItems];
    let cleared = 0;
    const failed: string[] = [];
    for (const name of names) {
      const refs = all.find((x) => x.name === name)?.refs ?? 0;
      if (refs > 0) cleared += clearAssetReferences(name);
      const r = await deleteAssetFromLibrary(name);
      if (!r.ok) failed.push(name);
    }
    setSelected(new Set());
    setSelectMode(false);
    await reload();
    showToast(failed.length
      ? `删除了 ${names.length - failed.length} 个，${failed.length} 个失败`
      : `已删除 ${names.length} 个素材${cleared > 0 ? `，清空 ${cleared} 处引用` : ''}`);
  };

  /** 嵌入/取消嵌入：名单存在 scene.embeddedAssets（保存时按名单把字节写进工程容器） */
  const setEmbedded = (next: NonNullable<ReturnType<typeof useScene.getState>['scene']['embeddedAssets']>) => {
    useScene.getState().setEmbeddedAssets(next);
  };

  const embedOne = async (a: GridAsset) => {
    const st = useScene.getState();
    const list = [...(st.scene.embeddedAssets ?? [])];
    if (list.some((x) => x.name === a.name)) return;

    let target = a;
    // 图片过大：提示 + 可选压缩（质量 85%，最长边 4000 以内，保持比例）
    if (a.kind === 'image' && (a.bytes ?? 0) > IMG_WARN_BYTES) {
      const compress = await appConfirm({
        title: '这张图片比较大，要压缩后再嵌入吗？',
        body:
          `「${a.name}」有 ${fmtMB(a.bytes)}，直接嵌进工程会让工程文件变大、迁移也慢。\n\n` +
          '压缩 = 转成质量 85% 的 JPG；如果最长边超过 4000 像素，会等比缩到 4000 像素以内。\n' +
          '压缩后原图仍留在素材库里，不会丢。\n\n' +
          '确定 = 压缩后嵌入　取消 = 原样嵌入',
        okText: '压缩后嵌入',
        cancelText: '原样嵌入'
      });
      if (compress) {
        const r = await window.bc.compressAsset(a.name, { quality: 85, maxSide: 4000 });
        if (!r.ok || !r.name) { showToast('压缩失败：' + (r.error || '未知原因'), 'err'); return; }
        await reload();
        const reduced = r.before && r.bytes ? Math.max(0, Math.round((1 - r.bytes / r.before) * 100)) : 0;
        showToast(`已压缩 ${fmtMB(r.before)} → ${fmtMB(r.bytes)}${reduced ? `（-${reduced}%）` : ''}，并嵌入工程`);
        setEmbedded([...list, {
          name: r.name, src: `assets/${r.name}`, bytes: r.bytes, compressed: true,
          originalPath: ''
        }]);
        return;
      }
    }

    if (a.kind === 'video' && (a.bytes ?? 0) > VIDEO_WARN_BYTES) {
      // 视频不做压缩（用户明确：麻烦）
      showToast(`这个视频有 ${fmtMB(a.bytes)}，嵌入后工程会比较大`, 'info');
    }

    setEmbedded([...list, {
      name: target.name, src: `assets/${target.name}`, bytes: target.bytes, originalPath: ''
    }]);
    showToast('已嵌入工程文件：迁移或发给别人时它一定在');
  };

  const unembedOne = async (a: GridAsset) => {
    const st = useScene.getState();
    const list = (st.scene.embeddedAssets ?? []).filter((x) => x.name !== a.name);
    setEmbedded(list);
    showToast('已取消嵌入（工程文件里那份会在下次保存时移除）');
  };

  const selCount = selected.size;

  return (
    <div className="asset-gallery">
      <div className="asset-gallery-head">
        <span className="asset-gallery-title">
          <Icon name="image" size={13} /> 素材库
          <span className="asset-gallery-count">{items.length}</span>
        </span>
        <div className="asset-gallery-actions">
          <button
            className={'btn-mini' + (selectMode ? ' is-on' : '')}
            onClick={() => { setSelectMode((v) => !v); setSelected(new Set()); }}
            title="多选：开启后点卡片是勾选，再点「删除选中」批量删"
          >
            {selectMode ? '退出多选' : '多选'}
          </button>
          <button className="btn-mini" onClick={() => void importFiles()} disabled={busy}>
            {busy ? '导入中…' : '导入素材…'}
          </button>
        </div>
      </div>

      {selCount > 0 && (
        <div className="asset-selbar bc-mx-pop" data-state="open">
          <span>已选 <b>{selCount}</b> 个</span>
          <button className="btn-mini is-danger" onClick={() => void removeSelected()}>
            <Icon name="trash" size={12} /> 删除选中
          </button>
          <button className="btn-mini" onClick={() => setSelected(new Set())}>取消选择</button>
        </div>
      )}

      {/* —— 项目素材（上）—— */}
      <div className="asset-section">
        <button className="asset-section-head" onClick={() => setProjOpen((v) => !v)}>
          <Icon name={projOpen ? 'chevronDown' : 'chevronRight'} size={12} />
          <span className="asset-section-title">项目素材</span>
          <span className="asset-section-count">{projectItems.length}</span>
          <span className="asset-section-hint">这个工程里用到的（多页共用）</span>
        </button>
        <div className="asset-collapse" data-open={projOpen ? '1' : '0'}>
          <div>
            <AssetGrid
              items={projectItems}
              loading={loading}
              resetKey="project"
              onInsert={insert}
              onPreview={setPreview}
              onDelete={removeOne}
              onEmbed={embedOne}
              onUnembed={unembedOne}
              selected={selectMode ? selected : undefined}
              onToggleSelect={selectMode ? toggleSelect : undefined}
              leaving={leaving}
              emptyText="这个工程还没用到素材。"
              emptyHint="插入图片/视频，或把下面的全局素材拖进来，这里就会出现。"
            />
          </div>
        </div>
      </div>

      {/* —— 全局素材（下）—— */}
      <div className="asset-section">
        <button className="asset-section-head" onClick={() => setGlobalOpen((v) => !v)}>
          <Icon name={globalOpen ? 'chevronDown' : 'chevronRight'} size={12} />
          <span className="asset-section-title">全局素材</span>
          <span className="asset-section-count">{items.length}</span>
          <span className="asset-section-hint">素材库里的全部文件</span>
        </button>
        <div className="asset-collapse" data-open={globalOpen ? '1' : '0'}>
          <div>
            <AssetGrid
              items={items}
              loading={loading}
              resetKey="global"
              onInsert={insert}
              onPreview={setPreview}
              onDelete={removeOne}
              onEmbed={embedOne}
              onUnembed={unembedOne}
              selected={selectMode ? selected : undefined}
              onToggleSelect={selectMode ? toggleSelect : undefined}
              leaving={leaving}
              emptyText="素材库还是空的。"
              emptyHint="点上面的「导入素材…」把本机图片、视频、音频收进库。"
            />
          </div>
        </div>
      </div>

      <AssetLightbox asset={preview} onClose={() => setPreview(null)} />
    </div>
  );
}