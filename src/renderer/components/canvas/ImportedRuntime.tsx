// ============================================================================
// BlockCanvas · 导入项目的画布运行时（v0.4.7 第 6 轮）
// ----------------------------------------------------------------------------
// 导入 HTML 的保真关键：画布不能把别人的页面拆进编辑器文档里渲染 —— 原 CSS 的级联、伪元素、
// 媒体查询、@keyframes、SVG/Canvas/WebGL、脚本都会失真，脚本还可能把编辑器搞坏。
// 所以导入项目在画布上用一个 srcdoc iframe 渲染**整份导出页面**：
//   · 与预览/导出同一份 HTML（exportHTML），所见即所得；
//   · 脚本默认运行（工具栏「脚本开/关」可关；关掉后沙箱去掉 allow-scripts，只剩静态结果）；
//   · 点击通过注入的桥接脚本 postMessage 回编辑器 → 选中对应场景元素，右侧属性面板照常可改；
//   · 父窗口再 postMessage 回选中 id，iframe 里画高亮。
// ============================================================================
import { useEffect, useMemo, useRef, useState } from 'react';
import { useScene, findNode } from '@store/sceneStore';
import { exportHTML } from '@lib/exporter';
import { useRunScripts } from '@lib/runScripts';

const SANDBOX_RUN = 'allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-presentation';
const SANDBOX_OFF = 'allow-same-origin allow-forms allow-popups allow-modals';

export function ImportedRuntime() {
  const scene = useScene((s) => s.scene);
  const selectedId = useScene((s) => s.scene.selectedId);
  const runScripts = useRunScripts();
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  // 画布可见就按原页面结构/样式/脚本渲染；脚本开关只决定沙箱是否放开脚本
  // v0.4.7 第 6 轮：只依赖与渲染相关的内容字段 —— 否则选中别的元素（selectedId 进场景）也会重建 iframe，
  // 整页脚本重跑、视频/动画重来。选中变化走下面的 postMessage 单独通知。
  const html = useMemo(
    () => exportHTML({ ...scene, selectedId: null, selectedIds: [] }, { title: scene.importedDoc?.title }, { bridge: true }).html,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scene.root, scene.importedDoc, scene.globalCss, scene.quickCss, scene.tokens, scene.bodyExtra, scene.viewportHeight]
  );
  const height = Math.max(600, Number(scene.viewportHeight) || 900);

  // 父窗口接收桥接消息：点击选中 / ready / 运行时报错
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { source?: string; type?: string; id?: string; message?: string } | null;
      if (!d || d.source !== 'bc-import-runtime') return;
      // 只认自己 iframe 发来的消息
      if (frameRef.current && e.source && e.source !== frameRef.current.contentWindow) return;
      if (d.type === 'select' && d.id) {
        const st = useScene.getState();
        // 已删除的元素不再选中
        if (findNode(st.scene.root, d.id)) st.selectElement(d.id);
      } else if (d.type === 'ready') {
        const cur = useScene.getState().scene.selectedId;
        if (cur) frameRef.current?.contentWindow?.postMessage({ source: 'bc-import-host', type: 'select', id: cur }, '*');
      } else if (d.type === 'error' && d.message) {
        setErrors((prev) => (prev.includes(d.message!) ? prev : [...prev.slice(-3), d.message!]));
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  // 选中变化 → 通知 iframe 高亮
  useEffect(() => {
    frameRef.current?.contentWindow?.postMessage({ source: 'bc-import-host', type: 'select', id: selectedId }, '*');
  }, [selectedId, html]);

  return (
    <div className="bc-imported-runtime" data-scripts={runScripts ? 'on' : 'off'}>
      <iframe
        ref={frameRef}
        className="bc-imported-frame"
        title={scene.importedDoc?.title || '导入的 HTML 页面'}
        srcDoc={html}
        sandbox={runScripts ? SANDBOX_RUN : SANDBOX_OFF}
        style={{ height }}
      />
      <span className="bc-imported-badge" aria-hidden="true">
        HTML 导入 · {runScripts ? '实时渲染' : '脚本已关 · 静态'}
      </span>
      {errors.length > 0 && runScripts && (
        <span
          className="bc-imported-err"
          title={errors.join('\n').slice(0, 2000)}
          aria-label={`页面脚本有 ${errors.length} 条运行时提示`}
        >
          脚本提示 {errors.length}
        </span>
      )}
    </div>
  );
}
