// ============================================================================
// BlockCanvas · 「导入 HTML」弹窗（v0.4.7 第 6 轮）
// ----------------------------------------------------------------------------
// 入口：标题栏 → 功能 → 导入 HTML。只选单个 .html 文件；导入成一个新的项目（新标签页并保存）。
// 外部 CSS/JS/图片/字体由 htmlImport 管线读取并内联/收进素材；base64 图片在素材栏有专门样式。
// 视觉复用「嵌入第三方应用」的弹窗外壳（.embed-dlg*），这里只补进度/报告区（样式在 63 号分片）。
// ============================================================================
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePresence } from '@lib/motion';
import { useTabStore } from '@store/tabStore';
import { showToast } from '@lib/toast';
import { Icon } from './Icon';
import { HelpButton } from './HelpButton';
import { importHtmlToScene, type HtmlImportReport } from '@lib/htmlImport';

const HELP_Z = 9400;

type Phase = 'idle' | 'running' | 'done' | 'error';

export function ImportHtmlDialog({ open, onClose, onOpened }: {
  open: boolean;
  onClose: () => void;
  onOpened?: () => void;
}) {
  const { mounted, state } = usePresence(open, 160);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<{ phase: string; percent?: number }>({ phase: '' });
  const [report, setReport] = useState<HtmlImportReport | null>(null);
  const [error, setError] = useState('');
  const [savedPath, setSavedPath] = useState('');

  useEffect(() => {
    if (!open) return;
    setPhase('idle'); setProgress({ phase: '' }); setReport(null); setError(''); setSavedPath('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (phase === 'running') return; // 导入中不允许 Esc 中断到不确定状态
      e.stopImmediatePropagation(); e.preventDefault(); onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, phase, onClose]);

  const pickAndImport = async () => {
    if (phase === 'running') return;
    try {
      if (!window.bc?.pickHtmlFile) { showToast('当前环境不支持导入 HTML（需要桌面版）', 'err'); return; }
      const picked = await window.bc.pickHtmlFile();
      if (!picked.ok || !picked.html) {
        if (!picked.canceled) { setError(picked.error || '读取 HTML 失败'); setPhase('error'); }
        return;
      }
      setPhase('running');
      setError(''); setReport(null); setSavedPath('');
      setProgress({ phase: '开始导入…', percent: 1 });
      const result = await importHtmlToScene(
        { html: picked.html, path: picked.path, name: picked.name, baseUrl: picked.baseUrl },
        { onProgress: (p) => setProgress({ phase: p.phase, percent: p.percent }) }
      );
      const name = (result.report.title || picked.name || '导入的 HTML').replace(/\.html?$/i, '').trim() || '导入的 HTML';
      const st = useTabStore.getState();
      const tabId = st.newTab(name, result.scene);
      st.markActiveTabDirty(true);
      onOpened?.();
      // 导入成新项目后立刻存进默认工程目录（失败也不影响已打开的新项目；用户可再 Ctrl+S）
      try {
        const saved = await window.bc.saveProject({ name, scene: result.scene }, false);
        if (saved.ok && saved.path) {
          setSavedPath(saved.path);
          useTabStore.getState().setTabSaved(tabId, saved.path, saved.name || name);
        }
      } catch { /* 保存失败不阻塞导入结果 */ }
      setReport(result.report);
      setPhase('done');
      showToast(`已导入「${name}」为新项目`);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
      setPhase('error');
    }
  };

  if (!mounted) return null;

  return createPortal(
    <>
      <div className="embed-dlg-scrim bc-mx-scrim" data-state={state} onClick={() => { if (phase !== 'running') onClose(); }} />
      <div className="embed-dlg bc-mx-dialog import-dlg" data-state={state} role="dialog" aria-modal="true" aria-label="导入 HTML">
        <div className="embed-dlg-head">
          <div className="embed-dlg-title">
            <Icon name="code" size={17} />
            <span>导入 HTML</span>
            <HelpButton zIndex={HELP_Z} title="导入 HTML 做什么" content={'把一个现成的单页 HTML 逆向导入成 BlockCanvas 的新项目。\n\n· 外部 CSS / JS / 图片 / 字体由程序自己读取并收进工程；\n· 原样式表保留（C 模式），复杂内容（SVG、Canvas、WebGL、自定义元素）整块保留；\n· 画布用实时 iframe 渲染整页，脚本默认运行，可在工具栏「脚本开/关」关掉；\n· base64 图片会提取进素材栏，并用「HTML 内嵌」样式标出来。'} />
          </div>
          <button className="embed-dlg-x" onClick={onClose} disabled={phase === 'running'} title="关闭（Esc）"><Icon name="close" size={16} /></button>
        </div>

        <div className="import-body">
          {phase === 'idle' && (
            <>
              <div className="import-hero">
                <span className="import-hero-ico"><Icon name="code" size={26} /></span>
                <div>
                  <div className="import-hero-title">选择一个单页 HTML 文件</div>
                  <div className="import-hero-desc">导入会新建一个项目，不会改动你当前打开的工程。</div>
                </div>
              </div>
              <ul className="import-points">
                <li>内联样式 / 行内样式 / 外部 CSS 都保留，@import 与 url() 里的资源会一起读进来</li>
                <li>外部 JS、内联脚本都会执行（画布实时渲染，预览 / 导出同样可交互）</li>
                <li>base64 图片、普通图片、SVG、Canvas / WebGL 三维内容都支持</li>
                <li>导入的图片进项目素材栏；base64 图片带「HTML 内嵌」标记</li>
              </ul>
              {error && <div className="import-error"><Icon name="warning" size={14} /> {error}</div>}
              <button className="btn-mini is-primary import-pick" onClick={() => void pickAndImport()}>
                <Icon name="folderOpen" size={15} /> 选择 HTML 文件…
              </button>
            </>
          )}

          {phase === 'running' && (
            <div className="import-running">
              <div className="import-running-phase">{progress.phase || '正在导入…'}</div>
              <div className="import-bar"><span style={{ width: `${Math.max(2, Math.min(98, progress.percent || 2))}%` }} /></div>
              <div className="import-running-tip">正在读取样式、脚本与图片，较大的页面可能需要几秒…</div>
            </div>
          )}

          {phase === 'done' && report && (
            <>
              <div className="import-done-head">
                <span className="import-done-ico"><Icon name="check" size={18} /></span>
                <div>
                  <div className="import-hero-title">已导入为新项目：{report.title || report.sourceName}</div>
                  <div className="import-hero-desc">{savedPath ? '已保存到工程目录，可在「全部项目」里找到。' : '工程已在新标签页打开；按 Ctrl+S 可保存到工程目录。'}</div>
                </div>
              </div>
              <div className="import-stats">
                <span><b>{report.elementCount}</b> 个可编辑元素</span>
                <span><b>{report.rawBlockCount}</b> 个原始块（SVG / Canvas / 脚本等）</span>
                <span><b>{report.styleCount}</b> 份样式</span>
                <span><b>{report.scriptCount}</b> 个脚本</span>
                <span><b>{report.assetCount}</b> 个素材</span>
                <span><b>{report.base64AssetCount}</b> 个 base64 内嵌素材</span>
              </div>
              {report.failed.length > 0 && (
                <div className="import-error import-failed">
                  <div><Icon name="warning" size={14} /> 有 {report.failed.length} 个资源没读到（其余已正常导入）：</div>
                  <ul>{report.failed.slice(0, 8).map((f, i) => <li key={i}>{f}</li>)}</ul>
                </div>
              )}
              <div className="import-done-actions">
                <button className="btn-mini" onClick={onClose}>关闭</button>
                <button className="btn-mini is-primary" onClick={() => { setPhase('idle'); setReport(null); }}>再导入一个…</button>
              </div>
            </>
          )}

          {phase === 'error' && (
            <>
              <div className="import-error"><Icon name="warning" size={14} /> 导入失败：{error || '未知错误'}</div>
              <div className="import-done-actions">
                <button className="btn-mini" onClick={onClose}>关闭</button>
                <button className="btn-mini is-primary" onClick={() => { setPhase('idle'); setError(''); }}>重试</button>
              </div>
            </>
          )}
        </div>
      </div>
    </>,
    document.body
  );
}
