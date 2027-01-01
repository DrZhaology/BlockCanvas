// ============================================================================
// BlockCanvas · 多页项目的「导出」二级菜单(v0.4.8)
// ----------------------------------------------------------------------------
// 用户原话：
//   「导出 HTML 在多页面项目，修改成叫“导出”的二级菜单，之前没有导出过，也就是第一次导出的时候，
//     显示成“选择文件夹”，然后选择完了按钮变成“导出”二级菜单，两个选项：“切换文件夹”和“导出到文件夹”，
//     切换文件夹点击后全屏弹窗，选择是否清除旧文件夹内容，没有导出操作，导出到文件夹就是导出，
//     导出后先全屏弹窗显示进度。」
//
// 流程：
//   1) site.exportDir 为空 → 按钮显示「选择文件夹」，点它只选文件夹（不导出）；
//   2) 已选 → 按钮变成「导出 ▾」→ 菜单两项：切换文件夹 / 导出到文件夹；
//   3) 切换文件夹 → 全屏弹窗（选新目录 + 是否清除旧文件夹里上次导出的文件），只切换、不导出；
//   4) 导出到文件夹 → exportSiteFolder()（它自己弹全屏进度）。
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useScene } from '@store/sceneStore';
import { siteOf } from '@shared/siteMap';
import { exportSiteFolder, pickSiteFolder, sameExportDir } from '@lib/siteExport';
import { showToast } from '@lib/toast';
import { Icon } from './Icon';
import { AnchoredPanel } from './AnchoredPanel';

export function ExportMenu() {
  const scene = useScene((s) => s.scene);
  const site = siteOf(scene);
  const exportDir = site.exportDir;
  const [menuOpen, setMenuOpen] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  const chooseFirst = async () => {
    const d = await pickSiteFolder(exportDir || undefined);
    if (!d) return;
    useScene.getState().setSite({ exportDir: d });
    showToast('已选择导出文件夹：' + d);
  };

  if (!exportDir) {
    return (
      <button
        ref={btnRef}
        className="tb-btn-primary tb-export-main"
        title="第一次导出：先选择要导出到的文件夹（选完不会立刻导出）"
        onClick={() => void chooseFirst()}
      >
        <span className="tb-icon"><Icon name="download" size={15} /></span>选择文件夹
      </button>
    );
  }

  return (
    <div className="tb-export-wrap">
      <button
        ref={btnRef}
        className="tb-btn-primary tb-export-main"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title={'导出到：' + exportDir}
        onClick={() => setMenuOpen((v) => !v)}
      >
        <span className="tb-icon"><Icon name="download" size={15} /></span>导出
        <span className="tb-export-caret" aria-hidden="true">▾</span>
      </button>
      <AnchoredPanel
        open={menuOpen}
        anchorRef={btnRef}
        onClose={() => setMenuOpen(false)}
        className="tb-more-panel tb-export-menu"
        align="left"
      >
        <button
          type="button"
          className="tb-more-item"
          onClick={() => { setMenuOpen(false); setSwitchOpen(true); }}
        >切换文件夹</button>
        <button
          type="button"
          className="tb-more-item"
          onClick={() => { setMenuOpen(false); void exportSiteFolder(); }}
        >导出到文件夹</button>
      </AnchoredPanel>
      <SwitchFolderModal open={switchOpen} onClose={() => setSwitchOpen(false)} />
    </div>
  );
}

/**
 * 「切换文件夹」全屏弹窗：只选新导出目录 + 是否清除旧文件夹内容，**没有导出操作**。
 * 清除范围严格限制在工程里记录的上次导出文件（scene.site.lastExportFiles），不动用户自己的文件。
 */
export function SwitchFolderModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const scene = useScene((s) => s.scene);
  const site = siteOf(scene);
  const [newDir, setNewDir] = useState<string | null>(null);
  const [clearOld, setClearOld] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) { setNewDir(null); setClearOld(false); setBusy(false); }
  }, [open]);

  if (!open) return null;

  const oldDir = site.exportDir;
  const hasCleanable = Boolean(site.lastExportDir && site.lastExportFiles.length > 0 && sameExportDir(site.lastExportDir, oldDir));
  const same = newDir ? sameExportDir(newDir, oldDir) : false;
  const canConfirm = Boolean(newDir) && !same && !busy;

  const pickNew = async () => {
    const d = await pickSiteFolder(newDir || oldDir || undefined);
    if (d) setNewDir(d);
  };

  const confirm = async () => {
    if (!newDir || !canConfirm) return;
    setBusy(true);
    let cleaned = 0;
    try {
      if (clearOld && hasCleanable && typeof window.bc.cleanExportFiles === 'function') {
        const r = await window.bc.cleanExportFiles({ dir: site.lastExportDir, files: site.lastExportFiles });
        if (r && (r as { blocked?: boolean }).blocked) {
          showToast(String((r as { error?: string }).error || '旧导出目录里有素材的最后一份副本，不能清理'), 'err');
          return;
        }
        cleaned = r?.cleaned ?? 0;
      }
      useScene.getState().setSite({
        exportDir: newDir,
        lastExportDir: '',
        lastExportFiles: []
      });
      showToast(
        cleaned > 0
          ? `已切换导出文件夹，并清除了旧文件夹里 ${cleaned} 个上次导出的文件`
          : '已切换导出文件夹（还没有导出）'
      );
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="exp-switch-scrim" role="dialog" aria-modal="true" aria-label="切换导出文件夹">
      <div className="exp-switch-card">
        <div className="exp-switch-head">
          <span className="exp-switch-ico"><Icon name="folderTree" size={22} /></span>
          <div>
            <div className="exp-switch-title">切换导出文件夹</div>
            <div className="exp-switch-sub">只改导出位置，不会自动导出</div>
          </div>
          <button className="exp-switch-x" onClick={() => { if (!busy) onClose(); }} title="关闭（Esc）" aria-label="关闭"><Icon name="close" size={16} /></button>
        </div>

        <div className="exp-switch-row">
          <span className="exp-switch-label">当前文件夹</span>
          <span className="exp-switch-path" title={oldDir}>{oldDir || '（还没选择）'}</span>
        </div>
        <div className="exp-switch-row">
          <span className="exp-switch-label">新文件夹</span>
          <span className={'exp-switch-path' + (newDir ? ' is-new' : '')} title={newDir || ''}>
            {newDir || (same ? '（和当前相同，请选择另一个文件夹）' : '（还没选择新文件夹）')}
          </span>
          <button className="btn-secondary exp-switch-pick" onClick={() => void pickNew()} disabled={busy}>
            <Icon name="folderOpen" size={14} /> 选择新文件夹…
          </button>
        </div>

        <label className={'exp-switch-check' + (hasCleanable ? '' : ' is-disabled')}>
          <input
            type="checkbox"
            checked={clearOld}
            disabled={!hasCleanable || busy}
            onChange={(e) => setClearOld(e.target.checked)}
          />
          <span>
            <b>清除旧文件夹内容</b>
            <em>
              {hasCleanable
                ? '只删除旧文件夹里上次由 BlockCanvas 导出的文件，不会动你自己放进去的文件。'
                : '旧文件夹里还没有「上次导出」的记录，没有可清除的内容。'}
            </em>
          </span>
        </label>

        <div className="exp-switch-actions">
          <button className="btn-secondary" onClick={() => { if (!busy) onClose(); }} disabled={busy}>取消</button>
          <button className="btn-primary" onClick={() => void confirm()} disabled={!canConfirm}>
            {busy ? '切换中…' : '确认切换（不导出）'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
