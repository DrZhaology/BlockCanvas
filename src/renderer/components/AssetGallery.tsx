// ============================================================================
// BlockCanvas · 素材库（v0.4.5 起，第 9/10 批：多选序号 / 批量操作 / 嵌入压缩）
// ----------------------------------------------------------------------------
// 第 10 批用户提的：
//   · 多选按**点选顺序**编号（角标是数字，不是勾）；
//   · 「取消选择」要**退出多选**（之前只是清空选中）；
//   · 多选要有「全部插入画布」，并且右键菜单里的功能（插入/嵌入/取消嵌入/删除）都能对多选生效；
//   · 项目素材的顺序在打开面板时**定格**：这次插入更多引用，角标数字会变，但顺序不跳，
//     下次进来才按新次数重排（用户明确要求"不要直接刷新排到前面"）；
//   · 嵌入任何超过阈值（默认 0.5MB，可在设置里改，支持小数）的图片都提示是否压缩；
//   · 压缩后嵌入也必须显示"已嵌入"（之前漏了，是真 bug）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { showToast } from '@lib/toast';
import { appConfirm } from '@lib/appConfirm';
import { Icon } from './Icon';
import { AssetGrid, type GridAsset } from './assets/AssetGrid';
import { AssetLightbox } from './assets/AssetLightbox';
import { SelectionBar, SelectToggle, copyTextToClipboard } from './assets/SelectionBar';
import { RailPortal } from '@lib/panelRail';
import { useAssetLibrary } from './assets/useAssetLibrary';
import { clearAssetReferences, deleteAssetFromLibrary, insertAssetToCanvas, removeAssetFromProject } from '@lib/assetOps';
import { useScene } from '@store/sceneStore';
import { readCompressThresholdMB, readAssetCols } from '@lib/assetPrefs';
import { usePanelLayout } from '@lib/panelLayout';

/** 素材卡片来自哪一段 —— 决定「删除」到底删什么（第 15 批的核心语义） */
type AssetScope = 'project' | 'global';

/** 卡片上给人看的名字：优先原始文件名（磁盘哈希名只有排障时才需要看到） */
const labelOf = (a: { name: string; displayName?: string }) => a.displayName || a.name;

/** 视频超过这个体积只提示不压缩（用户口述：100MB） */
const VIDEO_WARN_BYTES = 100 * 1024 * 1024;

const fmtMB = (n?: number) => `${((Number(n) || 0) / 1024 / 1024).toFixed(1)} MB`;

export function AssetGallery() {
  const { items, projectItems, loading, reload } = useAssetLibrary();
  // 方案 R（assetMode='ref'）：项目素材只是源引用，不再有「嵌入 / 取消嵌入工程文件」的概念
  const refMode = useScene((s) => s.scene.assetMode === 'ref');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<GridAsset | null>(null);
  const [projOpen, setProjOpen] = useState(true);
  const [globalOpen, setGlobalOpen] = useState(true);
  /** 多选：按**点选顺序**存名字（角标显示序号） */
  const [selected, setSelected] = useState<string[]>([]);
  /**
   * v0.4.7 第 15 批：每张被选中的卡来自哪一段。
   * 两段共用一个多选条，但「删除」语义完全不同（项目段只从工程里移除、全局段才真删文件），
   * 所以必须在**点选那一刻**记下来源，事后没法从名字反推（同一个素材可以同时出现在两段里）。
   */
  const [selScope, setSelScope] = useState<Record<string, AssetScope>>({});
  const [selectMode, setSelectMode] = useState(false);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const leaveTimer = useRef(0);
  /** v0.4.7 第 14 批：网格列数（底部/左侧分开设置；随布局切换与设置页改动即时更新） */
  const [layout] = usePanelLayout();
  const [cols, setCols] = useState(() => readAssetCols(layout));

  useEffect(() => {
    setCols(readAssetCols(layout));
    const onCols = () => setCols(readAssetCols(layout));
    window.addEventListener('bc:asset-cols-changed', onCols);
    return () => window.removeEventListener('bc:asset-cols-changed', onCols);
  }, [layout]);

  /**
   * v0.4.7 第 14 批（用户：「全局的取消全选加入快捷键，Esc 就是退出」）：
   * 多选状态下按 Esc = 取消全选并退出多选（没开多选时 Esc 不拦，留给外层弹层）。
   */
  useEffect(() => {
    if (!selectMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      e.stopPropagation();
      exitSelect();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // exitSelect 在下方声明（函数体运行时才求值，不会 TDZ）；这里只按开关重挂
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectMode]);

  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  const toggleSelect = useCallback((name: string, scope: AssetScope = 'global') => {
    // 用户第 13 批的规范：手动清到 0 个 → 自动退出多选，「多选」按钮自己回来
    const pick = selected.includes(name);
    const next = pick ? selected.filter((n) => n !== name) : [...selected, name];
    setSelected(next);
    setSelScope((prev) => {
      const map = { ...prev };
      if (pick) delete map[name];
      else map[name] = scope;
      return map;
    });
    if (next.length === 0) setSelectMode(false);
  }, [selected]);

  /** 退出多选（用户要求：「取消多选就直接退出多选」） */
  const exitSelect = useCallback(() => {
    setSelected([]);
    setSelScope({});
    setSelectMode(false);
  }, []);

  const byName = useCallback((names: string[]) => {
    const all = [...items, ...projectItems];
    return names
      .map((n) => all.find((x) => x.name === n))
      .filter((x): x is GridAsset => Boolean(x));
  }, [items, projectItems]);

  const insert = useCallback((a: GridAsset) => {
    if (a.missing) { showToast('这个素材文件已经不在了，插进去也是空的', 'err'); return; }
    const ok = insertAssetToCanvas(a.name, a.kind);
    if (ok) showToast(`已插入 ${a.kind === 'image' ? '图片' : a.kind === 'video' ? '视频' : '音频'}`);
  }, []);

  /** 批量插入：顺序 = 用户点选顺序 */
  const insertSelected = useCallback((list: GridAsset[]) => {
    let n = 0;
    for (const a of list) {
      if (a.missing) continue;
      if (insertAssetToCanvas(a.name, a.kind)) n += 1;
    }
    showToast(n > 0 ? `已插入 ${n} 个素材` : '没有可插入的素材', n > 0 ? 'ok' : 'err');
    if (n > 0) exitSelect();
  }, [exitSelect]);

  /** 复制选中的素材名（用户第 13 批要求画布素材库多选条多这一颗） */
  const copySelected = useCallback(async (list: GridAsset[]) => {
    if (list.length === 0) return;
    const ok = await copyTextToClipboard(list.map((a) => a.name).join('\n'));
    showToast(ok ? `已复制 ${list.length} 个素材名到剪贴板` : '复制失败：剪贴板不可用', ok ? 'ok' : 'err');
  }, []);

  /**
   * 导入素材。
   * v0.4.7 第 14 批（用户：「左侧菜单的导入素材，都不能选择导入到项目素材还是全局素材」）：
   *   · global  = 只收进素材库（所有工程都能用）；
   *   · project = 收进素材库 **并立即嵌入当前工程**（项目素材段马上能看到、跟着工程走）。
   */
  const importFiles = async (mode: 'global' | 'project' = 'global') => {
    if (busy) return;
    setBusy(true);
    try {
      if (mode === 'project') {
        // v0.4.7 第 23 批收尾（用户硬规矩）：导入项目素材只进项目素材，绝不写进全局素材库。
        const r = await window.bc.pickProjectFiles?.();
        if (!r || r.canceled) return;
        if (!r.ok) { showToast('导入失败', 'err'); return; }
        const added = r.items ?? [];
        if (added.length > 0) {
          const st = useScene.getState();
          const cur = st.scene.projectAssets ?? [];
          const names = new Set(cur.map((x) => x.name));
          const next = [...cur];
          for (const it of added) {
            if (!it?.name || names.has(it.name)) continue;
            next.push({
              name: it.name, src: `assets/${it.name}`, bytes: Number(it.bytes) || 0, compressed: false,
              originalPath: it.originalPath, originalName: it.originalName, label: it.originalName,
              sourceKind: 'file', hash: it.hash, fromHtml: false, mime: it.mime
            });
            names.add(it.name);
          }
          st.updateProjectAssets(next);
          await window.bc.registerAssetSources?.(added.map((it) => ({
            name: it.name, sourceKind: 'file', originalPath: it.originalPath, hash: it.hash,
            bytes: it.bytes, label: it.originalName, mime: it.mime
          })));
        }
        await reload();
        showToast(`已导入 ${added.length} 个素材到当前项目`);
        return;
      }
      const r = await window.bc.importAssets();
      if (r?.canceled) return;
      if (!r?.ok) { showToast('导入失败', 'err'); return; }
      const added = (r.items ?? []) as { name?: string; bytes?: number }[];
      await reload();
      showToast(`已导入 ${added.length} 个素材到全局素材库`);
    } finally {
      setBusy(false);
    }
  };

  const animateRemove = (names: string[]) => {
    if (names.length === 0) return;
    setLeaving((prev) => new Set([...prev, ...names]));
    window.clearTimeout(leaveTimer.current);
    leaveTimer.current = window.setTimeout(() => setLeaving(new Set()), 170);
  };

  /**
   * 从「项目素材」里移除（v0.4.7 第 15 批）。
   *
   * 用户口径：「删项目素材不能影响全局素材」。所以这条路**只动当前工程**：
   *   · 清掉所有页里对它的引用（可撤销）；
   *   · 从工程文件的素材名单（embeddedAssets）里去掉；
   *   · 绝不调用宿主的删除接口 —— 素材库里的那份文件要留给别的工程用。
   * 丢失素材（文件已经不在了）也走这条路：以前它会被送到"删库"里，宿主回一句
   * 「这个素材已经不在库里了」，卡片于是永远删不掉（用户报的 bug）。
   */
  const removeFromProject = async (a: GridAsset) => {
    const refs = a.refs ?? 0;
    const embedded = Boolean(a.embedded);
    const ok = await appConfirm({
      title: a.missing ? '移除这个丢失的素材？' : '从当前工程里移除这个素材？',
      /* ⚠ 确认框是纯文本（appConfirm 不做 Markdown 渲染）：要强调就写「」，别写 **粗体**。
         v0.4.7 第 17 批用户截图报过：正文里带着两个星号，界面上就是字面上的 ** 加字。 */
      body: a.missing
        ? `「${labelOf(a)}」的文件已经不在素材库里了，它只留在当前工程的名单/引用里。\n\n` +
          `移除会清空工程里引用它的 ${refs} 处（可以撤销），并把它从工程素材名单里去掉。\n全局素材库完全不受影响。`
        : `「${labelOf(a)}」会从「当前工程」里移除：清空 ${refs} 处引用` +
          `${embedded ? '，并从工程文件里去掉这份副本' : ''}。\n\n` +
          '素材库（全局素材）里的那份不会被删除 —— 别的工程、以及这里以后还能继续用。',
      okText: a.missing ? '移除' : '从工程里移除',
      cancelText: '取消',
      danger: true
    });
    if (!ok) return;
    animateRemove([a.name]);
    const cleared = removeAssetFromProject(a.name);
    setSelected((prev) => prev.filter((n) => n !== a.name));
    showToast(cleared > 0 ? `已从工程里移除，清空 ${cleared} 处引用` : '已从工程里移除');
  };

  /** 从素材库（全局素材）里真删文件 —— 这一步会影响所有工程 */
  const removeFromLibrary = async (a: GridAsset) => {
    const refs = a.refs ?? 0;
    const ok = await appConfirm({
      title: '删除这个素材？',
      body:
        `「${labelOf(a)}」会从素材库里删掉（只删素材库里的副本，不删你电脑上的原文件）。\n` +
        (refs > 0
          ? `\n注意：当前工程有 ${refs} 处在引用它，删除后那些地方会变成空白（可以撤销）。\n` +
            '只想让它离开当前工程、但素材库里留着 —— 请到「项目素材」里右键移除。'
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
    setSelected((prev) => prev.filter((n) => n !== a.name));
    await reload();
    showToast(cleared > 0 ? `已删除，并清空了 ${cleared} 处引用` : '已删除');
  };

  /** 缺失源重新定位（只有内容 hash 一致才接受） */
  const relocateAsset = async (a: GridAsset) => {
    const picked = await window.bc.pickAssetSource?.({ title: `重新定位「${labelOf(a)}」的源文件` });
    if (!picked?.ok || !picked.path) return;
    const r = await window.bc.relocateAssetSource?.({ name: a.name, path: picked.path });
    if (!r?.ok) { showToast(r?.error || '重新定位失败', 'err'); return; }
    useScene.getState().updateAssetSource(a.name, { originalPath: picked.path, sourceKind: 'file' });
    await reload();
    showToast('已重新连接源文件');
  };

  /** 显式冻结到项目（写进 .bcproj，之后不再依赖源文件）；取消冻结恢复引用 */
  const setFrozen = async (a: GridAsset, frozen: boolean) => {
    const st = useScene.getState();
    const cur = st.scene.projectAssets ?? [];
    if (frozen && !cur.some((x) => x.name === a.name)) {
      st.updateProjectAssets([...cur, {
        name: a.name, src: `assets/${a.name}`, bytes: a.bytes,
        originalPath: a.originalPath || a.sourcePath, label: a.displayName || a.originalName,
        originalName: a.originalName, sourceKind: (a.sourceKind === 'html-inline' || a.sourceKind === 'url' || a.sourceKind === 'global' || a.sourceKind === 'file') ? a.sourceKind : 'file',
        fromHtml: a.fromHtml, fromDataUri: a.fromDataUri, frozen: true
      }]);
    } else {
      st.updateAssetSource(a.name, { frozen });
    }
    showToast(frozen ? '已标记冻结：保存工程后写入 .bcproj' : '已取消冻结：恢复直接引用源文件');
    await reload();
  };

  /** 选中的卡来自哪一段（没记录时按"在全局库里就算全局"兜底） */
  const scopeOf = useCallback((name: string): AssetScope => {
    const marked = selScope[name];
    if (marked) return marked;
    return items.some((x) => x.name === name) ? 'global' : 'project';
  }, [selScope, items]);

  /**
   * 批量删除：按来源分成两组，两组的语义分别是"从工程移除"与"真删文件"。
   * 分在一处确认，避免用户点一次删除被弹两次框。
   */
  const removeSelected = async (list?: GridAsset[]) => {
    const targets = list ?? byName(selected);
    if (targets.length === 0) return;
    const proj = targets.filter((t) => scopeOf(t.name) === 'project');
    const glob = targets.filter((t) => scopeOf(t.name) !== 'project');
    const ok = await appConfirm({
      title: `删除选中的 ${targets.length} 个素材？`,
      body: [
        proj.length > 0
          ? `· ${proj.length} 个项目素材：只从当前工程里移除（清空引用 + 移出工程文件），素材库里的那份保留。`
          : '',
        glob.length > 0
          ? `· ${glob.length} 个全局素材：会从素材库删掉（不动你电脑上的原文件），所有工程里引用它们的地方会被清空。`
          : '',
        '',
        '清空引用与移除都可以用 Ctrl+Z 撤销。'
      ].filter(Boolean).join('\n'),
      okText: '删除',
      cancelText: '取消',
      danger: true
    });
    if (!ok) return;
    animateRemove(targets.map((t) => t.name));
    let cleared = 0;
    let failed = 0;
    for (const t of proj) cleared += removeAssetFromProject(t.name);
    for (const t of glob) {
      if ((t.refs ?? 0) > 0) cleared += clearAssetReferences(t.name);
      const r = await deleteAssetFromLibrary(t.name);
      if (!r.ok) failed += 1;
    }
    exitSelect();
    await reload();
    const parts = [
      proj.length ? `从工程移出 ${proj.length} 个` : '',
      glob.length ? `从库里删除 ${glob.length - failed} 个` : ''
    ].filter(Boolean).join('，');
    showToast(failed > 0
      ? `${parts}，${failed} 个删除失败`
      : `已处理 ${targets.length} 个素材（${parts}）${cleared > 0 ? `，清空 ${cleared} 处引用` : ''}`);
  };

  const setEmbedded = (next: NonNullable<ReturnType<typeof useScene.getState>['scene']['embeddedAssets']>) => {
    useScene.getState().setEmbeddedAssets(next);
  };

  /** 单张嵌入：超过阈值（默认 0.5MB，可在设置里改）就提示是否压缩 */
  const embedOne = async (a: GridAsset) => {
    const st = useScene.getState();
    const list = [...(st.scene.embeddedAssets ?? [])];
    if (list.some((x) => x.name === a.name)) return;

    let targetName = a.name;
    let targetBytes = a.bytes;
    let compressedFlag = false;

    const threshold = readCompressThresholdMB() * 1024 * 1024;
    if (a.kind === 'image' && (a.bytes ?? 0) > threshold) {
      const compress = await appConfirm({
        title: '要压缩后再嵌入吗？',
        body:
          `「${labelOf(a)}」有 ${fmtMB(a.bytes)}，超过了你设的提示阈值（${readCompressThresholdMB()} MB）。\n\n` +
          '压缩 = 转成质量 85% 的 JPG；最长边超过 4000 像素时等比缩到 4000 以内。\n' +
          '压缩后原图仍留在素材库里，不会丢。\n\n' +
          '确定 = 压缩后嵌入　取消 = 原样嵌入',
        okText: '压缩后嵌入',
        cancelText: '原样嵌入'
      });
      if (compress) {
        const r = await window.bc.compressAsset(a.name, { quality: 85, maxSide: 4000 });
        if (!r.ok || !r.name) { showToast('压缩失败：' + (r.error || '未知原因'), 'err'); return; }
        const reduced = r.before && r.bytes ? Math.max(0, Math.round((1 - r.bytes / r.before) * 100)) : 0;
        targetName = r.name;
        targetBytes = r.bytes;
        compressedFlag = true;
        showToast(`已压缩 ${fmtMB(r.before)} → ${fmtMB(r.bytes)}${reduced ? `（-${reduced}%）` : ''}，并嵌入工程`);
      }
    }

    if (a.kind === 'video' && (a.bytes ?? 0) > VIDEO_WARN_BYTES) {
      // v0.4.7 第 14 批（用户：「视频嵌入加上全屏弹窗提示，因为视频特别大」）：
      // 大视频一旦嵌入，工程文件会跟着膨胀（几 GB 的视频会让 .bcproj 打不开/传不动）。
      // 这里必须是一个"可取消"的确认框，而不是一条过后就忘的 toast。
      const ok = await appConfirm({
        title: '要把这个视频嵌进工程文件吗？',
        body:
          `「${labelOf(a)}」有 ${fmtMB(a.bytes)}。\n\n` +
          '嵌入后这段视频会「整份复制进工程文件」，工程体积会明显变大（发给别人、备份、云盘同步都会更慢）。\n' +
          '不嵌入也能正常插入和播放 —— 只是工程换机器/换目录时，那份视频要一起带着。\n\n' +
          '确定 = 仍然嵌入　取消 = 只插入不嵌入',
        okText: '仍然嵌入',
        cancelText: '不嵌入',
        danger: true
      });
      if (!ok) return;
    }

    // 用**最新**的场景状态追加（压缩那步是异步的，之前拿的 list 可能已经过期）
    const now = useScene.getState().scene.embeddedAssets ?? [];
    if (now.some((x) => x.name === targetName)) return;
    setEmbedded([...now, {
      name: targetName, src: `assets/${targetName}`, bytes: targetBytes,
      compressed: compressedFlag, originalPath: ''
    }]);
    // 压缩产物 / 新嵌入的名字都要立刻出现在「项目素材」里（列表数据源已改成 refs ∪ embedded）
    await reload();
    showToast('已记入工程：随下次保存写入 .bcproj（Ctrl+S 现在就会写）');
  };

  const unembedOne = async (a: GridAsset) => {
    const list = (useScene.getState().scene.embeddedAssets ?? []).filter((x) => x.name !== a.name);
    setEmbedded(list);
    showToast('已取消嵌入（工程文件里那份会在下次保存时移除）');
  };

  /** 批量嵌入：只对"超过阈值的图片"问一次，避免一张一张弹 */
  const embedSelected = async (list: GridAsset[]) => {
    const st = useScene.getState();
    const already = new Set((st.scene.embeddedAssets ?? []).map((x) => x.name));
    const todo = list.filter((a) => !already.has(a.name));
    if (todo.length === 0) { showToast('这些素材都已经嵌入了'); return; }
    const threshold = readCompressThresholdMB() * 1024 * 1024;
    const heavy = todo.filter((a) => a.kind === 'image' && (a.bytes ?? 0) > threshold);
    let compress = false;
    if (heavy.length > 0) {
      compress = await appConfirm({
        title: `其中 ${heavy.length} 张图片比较大`,
        body:
          `这些图片超过提示阈值（${readCompressThresholdMB()} MB），要压缩后再嵌入吗？\n` +
          '压缩 = 质量 85% JPG；最长边超过 4000 像素时等比缩小。原图仍留在素材库里。',
        okText: '都压缩后嵌入',
        cancelText: '全部原样嵌入'
      });
    }
    const next = [...(useScene.getState().scene.embeddedAssets ?? [])];
    let doneCount = 0;
    for (const a of todo) {
      let name = a.name;
      let bytes = a.bytes;
      let compressed = false;
      if (compress && a.kind === 'image' && (a.bytes ?? 0) > threshold) {
        const r = await window.bc.compressAsset(a.name, { quality: 85, maxSide: 4000 });
        if (r.ok && r.name) { name = r.name; bytes = r.bytes; compressed = true; }
      }
      if (!next.some((x) => x.name === name)) {
        next.push({ name, src: `assets/${name}`, bytes, compressed, originalPath: '' });
        doneCount += 1;
      }
    }
    setEmbedded(next);
    await reload();
    exitSelect();
    showToast(`已嵌入 ${doneCount} 个素材到工程文件`);
  };

  const unembedSelected = async (list: GridAsset[]) => {
    const names = new Set(list.map((a) => a.name));
    const next = (useScene.getState().scene.embeddedAssets ?? []).filter((x) => !names.has(x.name));
    setEmbedded(next);
    await reload();
    exitSelect();
    showToast(`已取消 ${names.size} 个素材的嵌入`);
  };

  const selItems = byName(selected);

  return (
    <div className="asset-gallery">
      <div className="asset-gallery-head">
        <span className="asset-gallery-title">
          <Icon name="image" size={13} /> 素材库
          <span className="asset-gallery-count">{items.length}</span>
        </span>
        <div className="asset-gallery-actions">
          {/* 底部布局：这一排操作会被 portal 进左列；左侧布局时原地渲染 */}
          <RailPortal>
            {!selectMode && (
              <SelectToggle
                onClick={() => setSelectMode(true)}
                title="多选：开启后点卡片按顺序勾选，可批量插入、嵌入或删除"
              />
            )}
            <button className="btn-mini asset-import-btn" onClick={() => void importFiles('project')} disabled={busy}
              title="导入本机文件并嵌入当前工程（项目素材里马上能看到，工程换机器也不会丢）">
              导入到项目
            </button>
            <button className="btn-mini asset-import-btn" onClick={() => void importFiles('global')} disabled={busy}
              title="只收进素材库（所有工程都能用，不自动嵌入当前工程）">
              导入到全局
            </button>
          </RailPortal>
        </div>
      </div>

      {/*
        统一多选条（第 13 批）：开多选后就顶替「多选」按钮，0 个也要显示。
        v0.4.7 第 16 批（用户："多选的这个操作栏会跟我们新增的胶囊操作按钮冲突，写好适配"）：
        多选条也走 RailPortal —— 底部布局时它进顶部那条常驻操作条（占满一整行），
        和胶囊按钮不再挤在一起；左侧布局时它就地渲染，按钮靠 flex-wrap 换行，绝不溢出面板。
      */}
      {selectMode && (
        <RailPortal>
        <SelectionBar
          className="asset-selbar"
          count={selItems.length}
          onSelectAll={() => {
            // 「全部选中」= 选中素材库里的全部（全局段）；来源一并记成 global
            setSelected(items.map((a) => a.name));
            setSelScope(Object.fromEntries(items.map((a) => [a.name, 'global' as AssetScope])));
          }}
          onCancel={exitSelect}
          onDelete={() => void removeSelected(selItems)}
          extra={(
            <>
              <button className="bc-sel-btn is-primary" onClick={() => insertSelected(selItems)} disabled={selItems.length === 0}>
                <Icon name="plus" size={12} /> 插入选中
              </button>
              {/* v0.4.7 第 14 批（用户："多选的时候上方的多选栏的操作不全，例如全部嵌入项目文件"） */}
              <button className="bc-sel-btn" onClick={() => void embedSelected(selItems)} disabled={selItems.length === 0}>
                <Icon name="download" size={12} /> 全部嵌入项目
              </button>
              <button className="bc-sel-btn" onClick={() => void unembedSelected(selItems)} disabled={selItems.length === 0}>
                <Icon name="lockOpen" size={12} /> 取消嵌入
              </button>
              <button
                className="bc-sel-btn"
                disabled={selItems.length === 0}
                onClick={() => void copySelected(selItems)}
              >复制选中</button>
            </>
          )}
        />
        </RailPortal>
      )}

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
              cols={cols}
              className={'asset-cols-' + layout}
              onAdd={() => void importFiles('project')}
              addLabel="导入素材并嵌入当前工程"
              deleteLabel="从工程里移除"
              onInsert={insert}
              onPreview={setPreview}
              onDelete={(a) => void removeFromProject(a)}
              onEmbed={refMode ? undefined : embedOne}
              onUnembed={refMode ? undefined : unembedOne}
              onEmbedSelected={refMode ? undefined : (list) => void embedSelected(list)}
              onUnembedSelected={refMode ? undefined : (list) => void unembedSelected(list)}
              onRelocate={(a) => void relocateAsset(a)}
              onFreeze={refMode ? (a) => void setFrozen(a, true) : undefined}
              onUnfreeze={refMode ? (a) => void setFrozen(a, false) : undefined}
              onInsertSelected={(list) => insertSelected(list)}
              onDeleteSelected={(list) => void removeSelected(list)}
              selected={selectMode ? selected : undefined}
              onToggleSelect={selectMode ? (n) => toggleSelect(n, 'project') : undefined}
              leaving={leaving}
              emptyText="这个工程还没用到素材。"
              emptyHint="插入图片/视频，或把下面的全局素材拖进来，这里就会出现。"
            />
          </div>
        </div>
      </div>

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
              cols={cols}
              className={'asset-cols-' + layout}
              onAdd={() => void importFiles('global')}
              addLabel="导入素材到素材库"
              deleteLabel="从素材库里删除"
              onInsert={insert}
              onPreview={setPreview}
              onDelete={(a) => void removeFromLibrary(a)}
              onEmbed={refMode ? undefined : embedOne}
              onUnembed={refMode ? undefined : unembedOne}
              onEmbedSelected={refMode ? undefined : (list) => void embedSelected(list)}
              onUnembedSelected={refMode ? undefined : (list) => void unembedSelected(list)}
              onRelocate={(a) => void relocateAsset(a)}
              onInsertSelected={(list) => insertSelected(list)}
              onDeleteSelected={(list) => void removeSelected(list)}
              selected={selectMode ? selected : undefined}
              onToggleSelect={selectMode ? (n) => toggleSelect(n, 'global') : undefined}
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
