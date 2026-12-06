// ============================================================================
// BlockCanvas · 单页 → 多页 转换弹层（v0.4.7 第 8 批）
// ----------------------------------------------------------------------------
// 用户原话（上一轮构思）：「标签上的单页/多页 SVG 标识，点它做单→多切换（弹全屏提示）」。
//
// 为什么需要弹层而不是直接转：
//   多页会改**工程文件形状**（scene.json 里多出 pages 字段），而且转过去**不能变回来**
//   （删到只剩一页也只是"只剩一页的多页工程"，不会退回单页结构）。
//   这种单向操作必须先讲清楚后果 —— 所以是"铺满窗口的解释 + 一个明确的确认按钮"。
import { createPortal } from 'react-dom';
import { usePresence } from '@lib/motion';
import { useOverlayScrim } from '@lib/overlay';
import { Icon } from './Icon';

export type MultiPageModalMode = 'convert' | 'already';

export function MultiPageModal(props: {
  open: boolean;
  mode: MultiPageModalMode;
  /** 工程当前页数（already 模式用来报数） */
  pages: number;
  projectName?: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm?: () => void;
}) {
  const { open, mode, pages, projectName, busy, onClose, onConfirm } = props;
  /** 出场也要播完（统一走 lib/motion 的 usePresence + .bc-mx-* 通用类） */
  const presence = usePresence(open);
  useOverlayScrim(presence.mounted);
  if (!presence.mounted) return null;

  const isConvert = mode === 'convert';

  /**
   * 必须 Portal 到 body：这个弹层是从**标签栏**里点出来的，而标签栏是一条被裁切、
   * 且带自己层叠上下文的窄条 —— 直接渲染会变成"弹窗只有左边一半露在画布上、
   * 右边被属性面板盖住"（实测截图里就是这样）。
   */
  return createPortal(
    <div
      className="bc-multipage-scrim bc-mx-scrim"
      data-state={presence.state}
      role="dialog"
      aria-modal="true"
      aria-label="多页项目"
    >
      <div className="bc-multipage bc-mx-dialog" data-state={presence.state}>
        <div className="bc-multipage-art" aria-hidden="true">
          <svg width="86" height="66" viewBox="0 0 86 66">
            <rect x="22" y="2" width="46" height="56" rx="6" fill="none" stroke="currentColor" strokeWidth="2" opacity=".38" />
            <rect x="14" y="10" width="46" height="54" rx="6" fill="var(--bg-panel, #fff)" stroke="currentColor" strokeWidth="2" opacity=".62" />
            <rect x="6" y="18" width="46" height="44" rx="6" fill="var(--bg-panel, #fff)" stroke="currentColor" strokeWidth="2" />
            <path d="M14 30h30M14 38h30M14 46h18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity=".45" />
          </svg>
        </div>

        <div className="bc-multipage-title">
          {isConvert ? '转为多页项目' : '这已经是多页项目'}
          {projectName && <span className="bc-multipage-project">{projectName}</span>}
        </div>

        {isConvert ? (
          <>
            <div className="bc-multipage-desc">
              多页项目 = 一个工程里放多个页面，相当于把一个小网站装在同一份工程里。
            </div>
            <ul className="bc-multipage-list">
              <li><Icon name="plus" size={12} /> 转换后会多出「第 2 页」，在页面栏里可以继续加页、改名、删页</li>
              <li><Icon name="layers" size={12} /> 每页有自己的元素与样式；设计变量、全局 CSS 由所有页共用</li>
              <li><Icon name="download" size={12} /> 导出时每页一个 HTML 文件，素材只拷贝一份</li>
              <li><Icon name="warning" size={12} /> 转换是单向的：之后不能变回单页项目（只能删页删到只剩一页）</li>
            </ul>
          </>
        ) : (
          <>
            <div className="bc-multipage-desc">
              这个工程现在有 <b>{pages}</b> 页。多页项目不能转回单页项目 —— 单页结构里没有地方放页表。
            </div>
            <ul className="bc-multipage-list">
              <li><Icon name="layers" size={12} /> 想回到"只有一个页面"：在页面栏里把多余的页删掉，只留一页即可</li>
              <li><Icon name="download" size={12} /> 只留一页时导出就只有一个 HTML，和单页项目一样</li>
            </ul>
          </>
        )}

        <div className="bc-multipage-actions">
          {isConvert ? (
            <>
              <button className="btn-secondary" onClick={onClose} disabled={busy}>先不转</button>
              <button className="btn-primary" onClick={onConfirm} disabled={busy}>
                {busy ? '转换中…' : '转为多页项目'}
              </button>
            </>
          ) : (
            <button className="btn-primary" onClick={onClose}>知道了</button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}