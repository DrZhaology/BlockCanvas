// ============================================================================
// BlockCanvas · 导入整站备份的全局弹窗（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 用户原话：「备份 .bcbak 导入改为全局高优先级弹窗，不再在设置页下方出现导入按钮；
//            导入后的备份项目需保留会话。」
//
// 为什么必须是"全局"：.bcbak 现在有两个入口 —— 设置页那颗按钮，以及双击 .bcbak 文件
// （桌面端文件关联）。它还可能被菜单或未来的命令调用。做成组件内联就只能从设置页进，
// 文件关联那条路无处落脚。
//
// 弹层本身复用统一进出场（52-v047-motion.css 的 .bc-mx-scrim / .bc-mx-dialog）与
// 全局遮罩单例（lib/overlay.ts），所以连续弹窗不会闪黑。
// ============================================================================
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePresence } from '@lib/motion';
import { useOverlayScrim } from '@lib/overlay';
import { BackupPanel } from './BackupPanel';
import { Icon } from './Icon';

export function BackupModal() {
  const [open, setOpen] = useState(false);
  const presence = usePresence(open, 220);
  useOverlayScrim(presence.mounted);

  const close = useCallback(() => setOpen(false), []);

  // 三个入口都走同一个事件名：设置页按钮 / 桌面菜单 / 双击 .bcbak 文件
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener('bc:open-backup-import', onOpen);
    window.addEventListener('menu:backup-import', onOpen);
    return () => {
      window.removeEventListener('bc:open-backup-import', onOpen);
      window.removeEventListener('menu:backup-import', onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // 弹窗里可能还开着确认框：它自己会先处理 Esc 并 stopPropagation
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  if (!presence.mounted) return null;

  return createPortal(
    <div
      className="bcbak-modal bc-mx-scrim"
      data-state={presence.state}
      role="presentation"
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div
        className="bcbak-dialog bc-mx-dialog"
        data-state={presence.state}
        role="dialog"
        aria-modal="true"
        aria-label="导入整站备份"
      >
        <div className="bcbak-dialog-head">
          <span className="bcbak-dialog-ico"><Icon name="importFolder" size={16} /></span>
          <span className="bcbak-dialog-title">导入整站备份</span>
          <span className="backup-chip">.bcbak</span>
          <span className="spacer" />
          <button className="bcbak-dialog-close" onClick={close} title="关闭（Esc）" aria-label="关闭">
            <Icon name="close" size={15} />
          </button>
        </div>
        <div className="bcbak-dialog-body">
          <BackupPanel variant="import" />
        </div>
      </div>
    </div>,
    document.body
  );
}

export default BackupModal;