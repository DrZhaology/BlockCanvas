// ============================================================================
// BlockCanvas · 统一的多选操作条（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 用户这一轮给了**一套必须全站统一**的多选规范：
//   · 没开多选时只留一个「多选」按钮（不许太小）；
//   · 点开后按钮消失，改成「已选中 X 个」（0 个也要显示）；
//   · 右侧固定三项：全部选中 / 取消选中 / 删除选中；
//   · 取消选中就退出多选；手动清到 0 个也退出，多选按钮自己回来；
//   · 画布下方的素材库再多两颗：插入选中 / 复制选中。
//
// 这个组件只负责"长什么样"，状态机（什么时候退出多选）留在各自的页面里，
// 因为"清到 0 就退出"要跟各自的数据源绑在一起（素材库 / 设置 / 以后别的地方）。
// ============================================================================
import type { ReactNode } from 'react';
import { Icon } from '../Icon';

export function SelectionBar(props: {
  count: number;
  onSelectAll: () => void;
  onCancel: () => void;
  onDelete: () => void;
  /** 额外的主操作（素材库的「插入选中 / 复制选中」） */
  extra?: ReactNode;
  /** 删除按钮的文案（默认「删除选中」） */
  deleteText?: string;
  className?: string;
}) {
  const { count, onSelectAll, onCancel, onDelete, extra, deleteText = '删除选中', className } = props;
  return (
    <div className={'bc-selbar' + (className ? ' ' + className : '')} role="toolbar" aria-label="多选操作">
      <span className="bc-selbar-count">已选中 <b>{count}</b> 个</span>
      {extra ? <div className="bc-selbar-extra">{extra}</div> : null}
      <div className="bc-selbar-actions">
        <button type="button" className="bc-sel-btn" onClick={onSelectAll}>全部选中</button>
        <button type="button" className="bc-sel-btn" onClick={onCancel}>取消选中</button>
        <button
          type="button"
          className="bc-sel-btn is-danger"
          onClick={onDelete}
          disabled={count === 0}
        >
          <Icon name="trash" size={12} /> {deleteText}
        </button>
      </div>
    </div>
  );
}

/** 没开多选时那个「多选」按钮（用户要求"按钮不得过小"，所以单独一个类，不复用 btn-mini） */
export function SelectToggle(props: {
  onClick: () => void;
  title?: string;
  text?: string;
  className?: string;
}) {
  const { onClick, title, text = '多选', className } = props;
  return (
    <button
      type="button"
      className={'bc-sel-toggle' + (className ? ' ' + className : '')}
      onClick={onClick}
      title={title ?? '多选：开启后点卡片按顺序勾选，可批量操作'}
    >
      <Icon name="check" size={13} /> {text}
    </button>
  );
}

/**
 * 放进剪贴板（素材库的「复制选中」用）。
 * 为什么不用 window.bc：主进程没有这个通道，而素材名/路径本来就是纯文本，
 * 用 Web Clipboard 就够；execCommand 兜底是为了旧内核与非安全上下文。
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 落到下面的兜底
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default SelectionBar;