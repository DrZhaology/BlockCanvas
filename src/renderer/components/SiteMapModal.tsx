// ============================================================================
// BlockCanvas · 「网站结构」面板（v0.4.7 第 18 批）
// ----------------------------------------------------------------------------
// 用户口述（这一批的唯一需求源）：
//   「这个功能实际上就是将多页面项目中的各个页面形成一个网站的文件夹结构，
//     我希望可以有一个地方来统一管理，比如说这个页面放在哪个结构、这个图片资源放在哪一个地方。
//     所以现在我们要新增一个新的入口，而不是给每个多页面项目的标签页新增一些功能，这样配置很麻烦。」
//   「电脑端你可以在多页面项目的标签页的未保存那个显示状态的地方新增一个按钮，网站结构，
//     做一个类似文件资源管理器的，然后可以设置各个页面放在具体文件夹的哪个结构。
//     注意设置完了这个结构后续用 a 标签来关联页面的话，相对位置不要错了。
//     同时素材库的文件也能控制放在哪个文件夹。」
//
// 设计取舍（为什么长这样）：
//   1. **页面路径的真源是 `pages[].path`**（不是本面板自己的 state）。改路径走
//      `sceneStore.renamePage` —— 可撤销、跟着工程文件保存、和页栏/卡片栏完全一致。
//   2. **不做拖拽**（第一版）：拖拽树在 720px 的弹窗里既难命中、又难撤销。
//      改成"每行一个路径输入框"，写 `pages/about.html` 就等于把它放进 pages 文件夹，
//      文件夹由路径自动长出来 —— 对"建站"这件事，输入路径比拖拽更精确。
//   3. **素材只读路径、目录在顶部统一配**：用户要的是"图片资源放在哪一个地方"，
//      这是**一类**而不是一个一个；逐个素材改目录会让面板变成一堆输入框。
//   4. 动画走统一进出场（`.bc-mx-scrim` / `.bc-mx-dialog` + `usePresence`），
//      手机端（stack）自动变成全屏抽屉式面板 —— 这是"手机端先做原型"的那一版。
// ============================================================================
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useScene } from '@store/sceneStore';
import { useShellLayout } from '@lib/shellMode';
import { usePresence, motionAllowed } from '@lib/motion';
import { useOverlayScrim } from '@lib/overlay';
import { useTabStore } from '@store/tabStore';
import { collectPages } from '@shared/scenePages';
import {
  DEFAULT_SITE, siteOf, pageExportPath, normalizeRelPath, normalizeDirPath,
  assetRelPath, buildSiteRows, validateSite,
  type AssetKind, type SiteConfig
} from '@shared/siteMap';
import { exportSiteFolder, pickSiteFolder } from '@lib/siteExport';
import { showToast } from '@lib/toast';
import { Icon } from './Icon';

/** 从场景 JSON 里扫出所有被引用的容器内素材名（与导出器认的引用同一套前缀） */
export function collectAssetNames(scene: unknown): { name: string; kind: AssetKind }[] {
  const out = new Map<string, AssetKind>();
  const json = (() => {
    try { return JSON.stringify(scene ?? {}); } catch { return ''; }
  })();
  for (const m of json.matchAll(/bc-img:\\?\/\\?\/asset\\?\/([^"'\\\s)]+)/g)) {
    const raw = m[1].replace(/\\\//g, '/');
    let name = raw;
    try { name = decodeURIComponent(raw); } catch { /* 保持原样 */ }
    if (!name || out.has(name)) continue;
    const ext = (name.match(/\.[a-z0-9]+$/i)?.[0] ?? '').toLowerCase();
    const kind: AssetKind = /^\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/.test(ext) ? 'image'
      : /^\.(mp4|webm|ogv|mov|mkv|m4v)$/.test(ext) ? 'video'
        : /^\.(mp3|wav|ogg|flac|m4a|aac|opus)$/.test(ext) ? 'audio' : 'file';
    out.set(name, kind);
  }
  return [...out.entries()].map(([name, kind]) => ({ name, kind }));
}

export function SiteMapModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const scene = useScene((s) => s.scene);
  const renamePage = useScene((s) => s.renamePage);
  const setSite = useScene((s) => s.setSite);
  /**
   * ⚠ 所有 hook 必须在下面 `if (!mounted) return null` **之前**。
   * 第一版把 `useTabStore` 写在 early return 后面 → 打开面板那一刻 hook 数量变化，
   * React 直接抛 #310（"Rendered more hooks than during the previous render"），整个 App 白屏。
   */
  const tab = useTabStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const shell = useShellLayout();
  const portrait = shell.layout === 'stack';

  const { mounted, state } = usePresence(open);
  useOverlayScrim(mounted);

  const site: SiteConfig = useMemo(() => siteOf(scene), [scene]);
  const pages = useMemo(() => collectPages(scene), [scene]);
  const assets = useMemo(() => collectAssetNames(scene), [scene]);
  const rows = useMemo(
    () => buildSiteRows(
      pages.map((p) => ({ id: p.id, name: p.name, path: p.path })),
      assets.map((a) => ({ name: a.name, rel: assetRelPath(site, a.kind, a.name) }))
    ),
    [pages, assets, site]
  );
  const problems = useMemo(
    () => validateSite(
      pages.map((p) => ({ id: p.id, name: p.name, path: p.path })),
      assets.map((a) => ({ name: a.name, rel: assetRelPath(site, a.kind, a.name) })),
      site
    ),
    [pages, assets, site]
  );

  /** 正在编辑路径的页面（同时只编一个） */
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [assetDirDraft, setAssetDirDraft] = useState(site.assetDir);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => { if (open) setAssetDirDraft(site.assetDir); }, [open, site.assetDir]);
  useEffect(() => {
    if (!editId) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editId]);

  // Esc 关（弹窗的通用出口）
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editId) { setEditId(null); return; }
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, editId, onClose]);

  if (!mounted) return null;

  const commitPagePath = (pageId: string) => {
    const next = normalizeRelPath(draft, { ensureHtml: true, fallback: 'index.html' });
    setEditId(null);
    const cur = pages.find((p) => p.id === pageId);
    if (cur && pageExportPath(cur) === next) return;
    renamePage(pageId, { path: next });
  };

  const commitAssetDir = () => {
    const next = normalizeDirPath(assetDirDraft, 'assets') || DEFAULT_SITE.assetDir;
    setAssetDirDraft(next);
    if (next !== site.assetDir) setSite({ assetDir: next });
  };

  const bindFolder = async () => {
    const dir = await pickSiteFolder(site.exportDir || undefined);
    if (!dir) {
      if (typeof window.bc.pickExportDir !== 'function') showToast('网页版没有文件夹可绑定，导出会下载一个 zip');
      return;
    }
    setSite({ exportDir: dir });
    showToast('已绑定导出文件夹：' + dir);
  };

  const doExport = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await exportSiteFolder();
      if (res.ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  const errs = problems.filter((p) => p.level === 'error');
  const warns = problems.filter((p) => p.level === 'warn');

  return createPortal(
    <div
      className={'bc-sitemap-scrim bc-mx-scrim' + (portrait ? ' is-pt-scrim' : '')}
      data-state={state}
      role="dialog"
      aria-modal="true"
      aria-label="网站结构"
      onClick={onClose}
    >
      <div
        className={'bc-sitemap bc-mx-dialog' + (portrait ? ' is-pt' : '')}
        data-state={state}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bc-sitemap-head">
          <span className="bc-sitemap-title"><Icon name="folder" size={15} /> 网站结构</span>
          <span className="bc-sitemap-project">{tab?.name || '当前项目'}</span>
          <span className="bc-sitemap-count">{pages.length} 页 · {assets.length} 个素材</span>
          <button className="bc-sitemap-x" type="button" aria-label="关闭" title="关闭（Esc）" onClick={onClose}>
            <Icon name="close" size={13} />
          </button>
        </div>

        {/* 素材目录：整类素材放哪儿（用户："素材库的文件也能控制放在哪个文件夹"） */}
        <div className="bc-sitemap-dirbar">
          <label className="bc-sitemap-field">
            <span>素材目录</span>
            <input
              className="bc-sitemap-input"
              value={assetDirDraft}
              spellCheck={false}
              onChange={(e) => setAssetDirDraft(e.target.value)}
              onBlur={commitAssetDir}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); commitAssetDir(); }
                if (e.key === 'Escape') { e.preventDefault(); setAssetDirDraft(site.assetDir); }
              }}
              placeholder="assets"
              title="图片 / 视频 / 音频放在导出文件夹的哪个目录；可写子目录（如 static/media）"
            />
          </label>
          <label className="bc-sitemap-check" title="再按类型分 images / videos / audio 三个子目录">
            <input
              type="checkbox"
              checked={site.assetByKind}
              onChange={(e) => setSite({ assetByKind: e.target.checked })}
            />
            <span>按类型分子目录</span>
          </label>
          <span className="bc-sitemap-hint">示例：{assetRelPath(site, 'image', 'a1b2c3.png')}</span>
        </div>

        {/* 树：目录 / 页面 / 素材（目录由路径自动长出来） */}
        <div className={'bc-sitemap-rows' + (motionAllowed() ? ' is-anim' : '')} role="tree" aria-label="导出结构">
          {rows.map((r, i) => {
            const page = r.kind === 'page' ? pages.find((p) => p.id === r.pageId) : null;
            const isEditing = Boolean(page && editId === page.id);
            return (
              <div
                key={`${r.kind}:${r.path}:${i}`}
                className={'bc-sitemap-row is-' + r.kind + (isEditing ? ' is-editing' : '')}
                style={{ ['--i']: String(i), paddingLeft: 8 + r.depth * 16 } as React.CSSProperties}
                role="treeitem"
                aria-level={r.depth + 1}
              >
                <span className="bc-sitemap-ico" aria-hidden="true">
                  <Icon name={r.kind === 'dir' ? 'folder' : r.kind === 'page' ? 'file' : 'image'} size={13} />
                </span>
                {r.kind === 'page' && page ? (
                  isEditing ? (
                    <input
                      ref={inputRef}
                      className="bc-sitemap-input is-row"
                      value={draft}
                      spellCheck={false}
                      onChange={(e) => setDraft(e.target.value)}
                      onBlur={() => commitPagePath(page.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); commitPagePath(page.id); }
                        if (e.key === 'Escape') { e.preventDefault(); setEditId(null); }
                        e.stopPropagation();
                      }}
                      title="导出成什么路径；写 pages/about.html 就会放进 pages 文件夹"
                    />
                  ) : (
                    <>
                      <span className="bc-sitemap-name">{page.name}</span>
                      <button
                        className="bc-sitemap-path"
                        type="button"
                        title="点这里改导出路径（可写子目录，如 pages/about.html）"
                        onClick={() => { setEditId(page.id); setDraft(pageExportPath(page)); }}
                      >
                        {r.path}
                      </button>
                    </>
                  )
                ) : (
                  <>
                    <span className="bc-sitemap-name">{r.name}</span>
                    <span className="bc-sitemap-path is-static">{r.kind === 'dir' ? '' : r.path}</span>
                  </>
                )}
              </div>
            );
          })}
          {rows.length === 0 && <div className="bc-sitemap-empty">这个工程还没有页面</div>}
        </div>

        {/* 体检：撞名 / 非法 / 页面进了素材目录 */}
        {(errs.length > 0 || warns.length > 0) && (
          <div className="bc-sitemap-problems" role="status">
            {errs.map((p, i) => <div key={'e' + i} className="is-error">· {p.msg}</div>)}
            {warns.slice(0, 3).map((p, i) => <div key={'w' + i} className="is-warn">· {p.msg}</div>)}
          </div>
        )}

        {/* 底部：绑定文件夹 + 导出 */}
        <div className="bc-sitemap-foot">
          <div className="bc-sitemap-bind">
            <Icon name="folder" size={13} />
            <span className="bc-sitemap-bind-text" title={site.exportDir || '还没绑定文件夹'}>
              {site.exportDir || '还没绑定导出文件夹（导出时会让你选）'}
            </span>
            <button className="bc-sitemap-btn is-ghost" type="button" onClick={() => void bindFolder()} title="选一个文件夹；以后导出直接覆盖它">
              选择文件夹
            </button>
          </div>
          <div className="bc-sitemap-actions">
            <button className="bc-sitemap-btn" type="button" onClick={onClose}>关闭</button>
            <button
              className="bc-sitemap-btn is-primary"
              type="button"
              disabled={busy || errs.length > 0}
              title={errs.length > 0 ? '先把上面的结构问题解决掉' : '导出到绑定的文件夹（没绑定会让你选）'}
              onClick={() => void doExport()}
            >
              {busy ? '导出中…' : '导出到文件夹'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default SiteMapModal;