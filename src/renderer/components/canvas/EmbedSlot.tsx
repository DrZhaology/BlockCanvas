// ============================================================================
// BlockCanvas · 画布上的「嵌入第三方应用」外壳（v0.4.7，从 CanvasNode.tsx 抽出）
// ----------------------------------------------------------------------------
// 为什么单独一个文件：CanvasNode 已经接近 `probe-arch` 的 600 行红线，iframe 这几段
// 放回去会直接判红。这里只做一件事：把 iframe 包成"能被选中/拖动"的外壳。
//
// 关键约束：内部的真实 iframe 必须 `pointer-events:none`（样式在 06 号分片），
// 否则点进 B 站播放器 / GeoGebra 之后，点击被第三方文档吃掉，元素再也选不中。
// ============================================================================
import type { SceneElement } from '@lib/types';
import { useRunScripts, sandboxForCanvas } from '@lib/runScripts';

export function EmbedSlot({ node, style, commonProps, onClick }: {
  node: SceneElement;
  style: React.CSSProperties;
  commonProps: React.HTMLAttributes<HTMLElement> & { className?: string };
  onClick: (e: React.MouseEvent) => void;
}) {
  // 订阅"脚本是否运行"开关：关闭时画布里的 iframe 去掉 allow-scripts（第三方脚本不跑）
  useRunScripts();
  const userCls = commonProps.className;
  const srcdoc = String(node.attrs?.srcdoc ?? '');
  const src = String(node.attrs?.src ?? '');
  const hasContent = Boolean(srcdoc || src);
  return (
    <span
      {...commonProps}
      className={'bc-embed-slot' + (hasContent ? '' : ' is-empty') + (userCls ? ' ' + userCls : '')}
      style={style}
      onClick={onClick}
      onDoubleClick={(e) => {
        // 双击嵌入块 = 打开「嵌入第三方应用」弹窗编辑它（与 功能 → 页面功能 同一个入口）
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent('bc:open-embed', { detail: { id: node.id } }));
      }}
    >
      {hasContent ? (
        <iframe
          className="bc-embed-frame"
          title={String(node.attrs?.title || '嵌入内容')}
          {...(srcdoc ? { srcDoc: srcdoc } : { src })}
          loading="lazy"
          sandbox={sandboxForCanvas(node.attrs?.sandbox) || undefined}
          allow={node.attrs?.allow || undefined}
          allowFullScreen={node.attrs?.allowfullscreen === '1'}
          referrerPolicy={(node.attrs?.referrerpolicy as React.HTMLAttributeReferrerPolicy) || 'no-referrer-when-downgrade'}
        />
      ) : (
        <span className="bc-embed-empty">未设置内容 —— 选中后用右侧「嵌入」设置网址或代码</span>
      )}
      <span className="bc-embed-badge" aria-hidden="true">嵌入内容 · 预览/导出可交互</span>
    </span>
  );
}
