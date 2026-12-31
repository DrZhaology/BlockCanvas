// BlockCanvas · 多页预览首次说明弹窗（v0.4.7 第 23 批）
// 用户口径：预览前要说明「为什么启动本机服务器 / 自动端口 / 只读导出文件夹」；可勾「下次不再提醒」。
// 遮罩点击不关闭（第 23 批全量规则）—— 只能点按钮或 Esc 取消。
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export function MultiPreviewNotice({ onCancel, onConfirm }: {
  onCancel: () => void;
  onConfirm: (dontRemind: boolean) => void;
}) {
  const [dont, setDont] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); onCancel(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onCancel]);

  return createPortal(
    <div className="bc-confirm-scrim bc-mx-scrim" role="dialog" aria-modal="true" aria-label="多页预览说明">
      <div className="bc-confirm bc-mx-dialog" data-preview-notice="1">
        <div className="bc-confirm-title">多页预览会先启动本机小服务器</div>
        <div className="bc-confirm-body">
          {'预览直接读取你「已导出的文件夹」，不会另外生成临时预览页。\n\n' +
            '· 本机会临时启动一个只监听 127.0.0.1 的静态服务器，供系统浏览器访问；\n' +
            '· 端口从 4173 开始自动试，被占用就自动 +1；\n' +
            '· 它只服务导出的网站文件夹，不对外网开放；关掉 BlockCanvas 后自动停止；\n' +
            '· 必须先「导出到文件夹」才能预览；导出后又有修改，请重新导出再预览。'}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '10px 0 4px', fontSize: 13, cursor: 'pointer', userSelect: 'none' }}>
          <input type="checkbox" checked={dont} onChange={(e) => setDont(e.target.checked)} />
          <span>下次不再提醒</span>
        </label>
        <div className="bc-confirm-actions">
          <button type="button" className="bc-confirm-btn" onClick={onCancel}>取消</button>
          <button type="button" className="bc-confirm-btn is-primary" autoFocus onClick={() => onConfirm(dont)}>开始预览</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
