// ============================================================================
// BlockCanvas · 程序内确认框的宿主（v0.4.7 第 4 批）
// ----------------------------------------------------------------------------
// 背景（这是一个**一直都在，但没人发现**的坑）：
//   `lib/appConfirm.ts` 从 v0.4.4 就定义了 `onConfirmRequest()`，
//   注释写着"由 App 挂载的 <ConfirmHost /> 负责渲染"——但这个组件**从来没被创建过**。
//   于是 `listeners.size === 0` 永远成立，走的是代码里那句兜底：
//      `done(window.confirm(...))`
//   也就是说：全程序十几处 `appConfirm()`（删项目 / 删页 / 清存储 / 覆盖快照…）
//   实际弹的都是**系统原生 confirm**——正是当初用户要求"不要再用系统弹窗"要改掉的东西。
//   （`probe-tab-close-guard` 那条"不许用原生弹窗"的断言只覆盖了关标签那条路，
//     那条走的是 TabCloseGuard 自己的弹窗，所以一直没红。）
//
// 这个组件做的事很窄：注册监听 → 排队 → 用现成的 `.bc-confirm-*` 样式渲染 → 回填 Promise。
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import { onConfirmRequest, type ConfirmOptions } from '@lib/appConfirm';

interface PendingConfirm extends ConfirmOptions {
  id: number;
  resolve: (v: boolean) => void;
}

export function ConfirmHost() {
  const [queue, setQueue] = useState<PendingConfirm[]>([]);
  const cur = queue[0] ?? null;
  const primaryRef = useRef<HTMLButtonElement | null>(null);

  // 注册监听（appConfirm 是同步派发的，这里只是把请求排进队列）
  useEffect(() => onConfirmRequest((req, resolve) => {
    setQueue((q) => (q.some((x) => x.id === req.id) ? q : [...q, { ...req, resolve }]));
  }), []);

  const finish = (v: boolean) => {
    if (!cur) return;
    cur.resolve(v);
    setQueue((q) => q.filter((x) => x.id !== cur.id));
  };

  // Esc = 取消（危险动作尤其需要这个出口）；遮罩本身**不关闭** —— 防误触
  const curId = cur?.id ?? null;
  useEffect(() => {
    if (curId === null) return;
    primaryRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setQueue((q) => {
          const head = q[0];
          if (head) head.resolve(false);
          return q.slice(1);
        });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [curId]);

  if (!cur) return null;

  // `appAlert()` 传进来的 okText 与 cancelText 相同 → 只渲染一颗按钮（不然是两个一模一样的键）
  const single = !cur.cancelText || cur.cancelText === cur.okText;

  return (
    <div className="bc-confirm-scrim" role="dialog" aria-modal="true" aria-label={cur.title}>
      <div className="bc-confirm" data-confirm-id={cur.id}>
        <div className="bc-confirm-title">{cur.title}</div>
        {cur.body ? <div className="bc-confirm-body">{cur.body}</div> : null}
        <div className="bc-confirm-actions">
          <button
            ref={primaryRef}
            type="button"
            className={'bc-confirm-btn ' + (cur.danger ? 'is-danger' : 'is-primary')}
            onClick={() => finish(true)}
          >
            {cur.okText || '确定'}
          </button>
          {!single && (
            <button type="button" className="bc-confirm-btn" onClick={() => finish(false)}>
              {cur.cancelText || '取消'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
