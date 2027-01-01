// ============================================================================
// BlockCanvas · 程序内确认框的宿主（v0.4.7 第 4 批，第 9 批改成统一进出场）
// ----------------------------------------------------------------------------
// 背景（这是一个**一直都在，但没人发现**的坑）：
//   `lib/appConfirm.ts` 从 v0.4.4 就定义了 `onConfirmRequest()`，
//   注释写着"由 App 挂载的 <ConfirmHost /> 负责渲染"——但这个组件**从来没被创建过**。
//   于是 `listeners.size === 0` 永远成立，走的是代码里那句兜底：
//      `done(window.confirm(...))`
//   也就是说：全程序十几处 `appConfirm()`（删项目 / 删页 / 清存储 / 覆盖快照…）
//   实际弹的都是**系统原生 confirm**——正是当初用户要求"不要再用系统弹窗"要改掉的东西。
//
// v0.4.7 第 9 批（用户："连续两次全局弹窗中间的黑色遮罩会关一下又回来"）：
//   之前每次确认框都是"有内容就挂、没内容就卸载"，两个连续的 appConfirm 之间
//   遮罩会被卸掉再挂回来 —— 那就是肉眼看到的"闪一下"。
//   现在用 `usePresence`：出场先播完再卸载；如果下一个请求在出场期间到达，
//   直接取消出场、遮罩原地留着只换内容。所以连续弹窗时**遮罩从头到尾只有一层**。
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import { onConfirmRequest, type ConfirmOptions, type ConfirmChoice } from '@lib/appConfirm';
import { usePresence } from '@lib/motion';
import { useOverlayScrim } from '@lib/overlay';

interface PendingConfirm extends ConfirmOptions {
  id: number;
  resolve: (v: ConfirmChoice) => void;
}

export function ConfirmHost() {
  const [queue, setQueue] = useState<PendingConfirm[]>([]);
  const cur = queue[0] ?? null;
  const primaryRef = useRef<HTMLButtonElement | null>(null);

  // 注册监听（appConfirm 是同步派发的，这里只是把请求排进队列）
  useEffect(() => onConfirmRequest((req, resolve) => {
    setQueue((q) => (q.some((x) => x.id === req.id) ? q : [...q, { ...req, resolve }]));
  }), []);

  const finish = (v: ConfirmChoice) => {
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
          if (head) head.resolve('cancel');
          return q.slice(1);
        });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [curId]);

  // 出场期间还要保留最后一屏内容，否则遮罩里会突然变空
  const lastRef = useRef<PendingConfirm | null>(null);
  if (cur) lastRef.current = cur;
  const view = cur ?? lastRef.current;
  const { mounted, state } = usePresence(Boolean(cur));
  // 全局只有一层遮罩：连开两个确认框时它不会消失（见 lib/overlay.ts）
  useOverlayScrim(mounted);

  if (!mounted || !view) return null;

  // `appAlert()` 传进来的 okText 与 cancelText 相同 → 只渲染一颗按钮（不然是两个一模一样的键）
  const single = !view.cancelText || view.cancelText === view.okText;

  return (
    <div
      className="bc-confirm-scrim bc-mx-scrim"
      data-state={state}
      role="dialog"
      aria-modal="true"
      aria-label={view.title}
    >
      <div className="bc-confirm bc-mx-dialog" data-state={state} data-confirm-id={view.id}>
        <div className="bc-confirm-title">{view.title}</div>
        {view.body ? <div className="bc-confirm-body">{view.body}</div> : null}
        <div className="bc-confirm-actions">
          <button
            ref={primaryRef}
            type="button"
            className={'bc-confirm-btn ' + (view.danger ? 'is-danger' : 'is-primary')}
            onClick={() => finish('ok')}
            disabled={!cur}
          >
            {view.okText || '确定'}
          </button>
          {/* 第三颗按钮（v0.4.7 第 18 批）：只有 appChoose() 传了 altText 才会出现。
              放在主键与取消之间 —— "另一条出路"夹在"确认"和"取消"中间最不容易误点。 */}
          {view.altText && (
            <button type="button" className="bc-confirm-btn" onClick={() => finish('alt')} disabled={!cur}>
              {view.altText}
            </button>
          )}
          {!single && (
            <button type="button" className="bc-confirm-btn" onClick={() => finish('cancel')} disabled={!cur}>
              {view.cancelText || '取消'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
