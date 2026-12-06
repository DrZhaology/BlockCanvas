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
  /**
   * 双击 .bcbak 时主进程把路径交过来：这里记住它，弹窗一开就自动读清单，
   * 不用再让用户点一次「选择备份文件」。关弹窗时清掉，避免下次误读旧路径。
   */
  const [autoPath, setAutoPath] = useState<string | null>(null);
  const presence = usePresence(open, 220);
  useOverlayScrim(presence.mounted);

  const close = useCallback(() => { setOpen(false); setAutoPath(null); }, []);

  // 三个入口都走同一个事件名：设置页按钮 / 桌面菜单 / 双击 .bcbak 文件
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener('bc:open-backup-import', onOpen);
    window.addEventListener('menu:backup-import', onOpen);
    // 文件关联：主进程 → preload → 这里（浏览器版是空实现）
    const offOsPath = window.bc.onOpenBackupPath?.((p) => {
      if (!p) return;
      setAutoPath(p);
      setOpen(true);
    });
    // App 启动时"主动取待办"拿到 .bcbak 会转成这个事件（见 App.tsx 的 takePendingOsOpen）
    const onOsBackup = (e: Event) => {
      const p = (e as CustomEvent<string>).detail;
      if (!p) return;
      setAutoPath(p);
      setOpen(true);
    };
    window.addEventListener('bc:os-open-backup', onOsBackup);

    /**
     * 启动时双击 .bcbak：**自己来取**，别指望别人转一手。
     * 只取 kind='backup'，不会吃掉 App 要的工程路径（一开始共用一个全取槽位，
     * 谁先调谁就把对方的待办吃掉了 —— 双击 .bcbak 没反应就是这么来的）。
     */
    void window.bc.takePendingOsOpen?.('backup').then((pending) => {
      if (!pending?.backup) return;
      setAutoPath(pending.backup);
      setOpen(true);
    }).catch(() => { /* 浏览器版没有这个通道 */ });

    return () => {
      window.removeEventListener('bc:open-backup-import', onOpen);
      window.removeEventListener('menu:backup-import', onOpen);
      window.removeEventListener('bc:os-open-backup', onOsBackup);
      offOsPath?.();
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
          <BackupPanel variant="import" autoOpenPath={autoPath} />
        </div>
      </div>
    </div>,
    document.body
  );
}

export default BackupModal;