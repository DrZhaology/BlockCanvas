// ============================================================================
// BlockCanvas · 导出进度（全屏弹窗，v0.4.8）
// ----------------------------------------------------------------------------
// 用户原话：「导出后先全屏弹窗显示进度，因为现在完全没有进度，如果有大项目了那么可能会卡。」
// 数据来自 lib/exportProgress.ts（siteExport 写入），本组件只读并展示。
// ============================================================================
import { useExportProgress } from '@lib/exportProgress';
import { Icon } from './Icon';

export function ExportProgressOverlay() {
  const open = useExportProgress((s) => s.open);
  const phase = useExportProgress((s) => s.phase);
  const title = useExportProgress((s) => s.title);
  const detail = useExportProgress((s) => s.detail);
  const pct = useExportProgress((s) => s.pct);
  const error = useExportProgress((s) => s.error);

  if (!open) return null;
  const done = phase === 'done';
  const failed = phase === 'error';

  return (
    <div className="exp-prog-scrim" role="dialog" aria-modal="true" aria-label="导出进度" data-phase={phase}>
      <div className="exp-prog-card">
        <div className={'exp-prog-ico' + (done ? ' is-done' : '') + (failed ? ' is-err' : '')}>
          <Icon name={done ? 'check' : failed ? 'warning' : 'download'} size={22} />
        </div>
        <div className="exp-prog-title">{title || '正在导出…'}</div>
        <div className="exp-prog-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className={'exp-prog-fill' + (failed ? ' is-err' : '')} style={{ width: `${pct}%` }} />
        </div>
        <div className="exp-prog-meta">
          <span className="exp-prog-detail">{failed ? (error || '导出失败') : detail}</span>
          <span className="exp-prog-pct">{pct}%</span>
        </div>
        {done && <div className="exp-prog-sub">导出完成，正在整理结果…</div>}
      </div>
    </div>
  );
}

export default ExportProgressOverlay;
