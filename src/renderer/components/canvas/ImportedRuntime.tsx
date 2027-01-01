// ============================================================================
// BlockCanvas · 导入项目的画布运行时（v0.4.7 第 6 轮 → 第 23 批大改）
// ----------------------------------------------------------------------------
// 第 23 批起：
//   · iframe 只首次加载整页；之后场景改动走桥接「原地 DOM 补丁」（不换 srcdoc / 不重载 / 不重跑脚本），
//     滚动位置、自定义 JS 滚动条、JS 状态全部保留（关脚本时由父窗口直接 patch contentDocument）。
//   · iframe 尺寸 = 画布可用区（底部菜单栏之上即视口底）；页面自己内部滚动。
//   · 选中框改为父层浮层（.bc-sel-overlay）：橙色呼吸、实时跟随；悬停自动隐藏（默认 50px 缓冲）；
//     元素超出视口/被面板挡住时在边缘显示箭头，点击滚动定位。
//   · Alt / Esc 键盘事件由桥接回父窗口；Alt+点击 = 选父级。
// ============================================================================
import { useEffect, useMemo, useRef, useState } from 'react';
import { useScene, findNode, findParent } from '@store/sceneStore';
import { exportHTML } from '@lib/exporter';
import { useRunScripts } from '@lib/runScripts';
import { applyImportedPatch } from '@lib/importedMorph';
import { SelArrowIcon } from './SelArrowIcon';

const SANDBOX_RUN = 'allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-presentation';
const SANDBOX_OFF = 'allow-same-origin allow-forms allow-popups allow-modals';

const AUTO_HIDE_KEY = 'bc-import-sel-autohide';

interface Rect { left: number; top: number; width: number; height: number }
interface OverlayState { rect: Rect | null; vw: number; vh: number; hidden: boolean }

export function ImportedRuntime() {
  const scene = useScene((s) => s.scene);
  const selectedId = useScene((s) => s.scene.selectedId);
  const runScripts = useRunScripts();
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [overlay, setOverlay] = useState<OverlayState>({ rect: null, vw: 0, vh: 0, hidden: false });
  const [autoHide, setAutoHide] = useState<boolean>(() => {
    try { return localStorage.getItem(AUTO_HIDE_KEY) !== '0'; } catch { return true; }
  });
  const autoHideRef = useRef(autoHide);
  autoHideRef.current = autoHide;
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const runRef = useRef(runScripts);
  const prevRunRef = useRef(runScripts);
  const docRef = useRef(scene.importedDoc);
  const readyRef = useRef(false);
  const pendingRef = useRef('');
  /** 离线（脚本关闭）模式下，选中元素的当前矩形（用于 mousemove 自动隐藏） */
  const offlineRectRef = useRef<Rect | null>(null);
  const offlineHiddenRef = useRef(false);
  const offlineArmedRef = useRef(false);

  const html = useMemo(
    () => exportHTML({ ...scene, selectedId: null, selectedIds: [] }, { title: scene.importedDoc?.title }, { bridge: true }).html,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scene.root, scene.importedDoc, scene.globalCss, scene.quickCss, scene.tokens, scene.bodyExtra, scene.viewportHeight]
  );
  const [srcDoc, setSrcDoc] = useState(html);
  const lastHtmlRef = useRef(html);

  const post = (msg: Record<string, unknown>) => {
    try { frameRef.current?.contentWindow?.postMessage({ source: 'bc-import-host', ...msg }, '*'); } catch { /* ignore */ }
  };

  /** 离线（脚本关）模式：父窗口直接监听 iframe contentDocument（同源），补齐选中/键盘/悬停隐藏/矩形跟随 */
  const attachOffline = (doc: Document | null) => {
    if (!doc) return;
    const win = doc.defaultView;
    if (!win) return;
    const findSel = (): HTMLElement | null => {
      const id = selectedIdRef.current;
      if (!id) return null;
      try { return doc.querySelector(`[data-bc-id="${String(id).replace(/"/g, '\\"')}"]`) as HTMLElement | null; } catch { return null; }
    };
    const measure = () => {
      const el = findSel();
      if (!el) { offlineRectRef.current = null; setOverlay({ rect: null, vw: win.innerWidth, vh: win.innerHeight, hidden: false }); return; }
      const r = el.getBoundingClientRect();
      offlineRectRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
      setOverlay({ rect: offlineRectRef.current, vw: win.innerWidth, vh: win.innerHeight, hidden: offlineHiddenRef.current });
    };
    const setHidden = (h: boolean) => { if (offlineHiddenRef.current === h) return; offlineHiddenRef.current = h; measure(); };
    doc.addEventListener('click', (e) => {
      const t = (e.target as Element | null)?.closest?.('[data-bc-id]');
      e.preventDefault(); e.stopPropagation();
      if (t) {
        const id = t.getAttribute('data-bc-id') || '';
        const st = useScene.getState();
        const target = (e as MouseEvent).altKey ? (findParent(st.scene.root, id)?.id || id) : id;
        if (target) st.selectElement(target);
      }
    }, true);
    doc.addEventListener('mousemove', (e) => {
      const r = offlineRectRef.current;
      if (!r || !selectedIdRef.current) return;
      const inside = (pad: number) => e.clientX >= r.left - pad && e.clientX <= r.left + r.width + pad && e.clientY >= r.top - pad && e.clientY <= r.top + r.height + pad;
      if (!offlineArmedRef.current) { if (!inside(0)) offlineArmedRef.current = true; return; }
      if (!offlineHiddenRef.current) { if (autoHideRef.current && inside(0)) setHidden(true); }
      else if (!inside(50)) setHidden(false);
    }, true);
    doc.addEventListener('mouseleave', () => { if (offlineHiddenRef.current) setHidden(false); });
    doc.addEventListener('keydown', (e) => {
      if (e.key === 'Alt' || e.key === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, altKey: e.key === 'Alt', bubbles: true, cancelable: true }));
    }, true);
    doc.addEventListener('keyup', (e) => { if (e.key === 'Alt') window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false, bubbles: true })); }, true);
    win.addEventListener('scroll', measure, true);
    win.addEventListener('resize', measure);
    measure();
  };

  // 父窗口接收桥接消息：点击选中 / ready / 运行时报错 / 选中矩形 / 隐藏状态 / 键盘
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { source?: string; type?: string; id?: string; message?: string; altKey?: boolean; hidden?: boolean; rect?: Rect; vw?: number; vh?: number; key?: string; down?: boolean } | null;
      if (!d || d.source !== 'bc-import-runtime') return;
      if (frameRef.current && e.source && e.source !== frameRef.current.contentWindow) return;
      if (d.type === 'select' && d.id) {
        const st = useScene.getState();
        const target = d.altKey ? (findParent(st.scene.root, d.id)?.id || d.id) : d.id;
        if (findNode(st.scene.root, target)) st.selectElement(target);
      } else if (d.type === 'ready') {
        readyRef.current = true;
        post({ type: 'config', autoHide: autoHideRef.current, hideMargin: 50 });
        post({ type: 'select', id: selectedIdRef.current });
        if (pendingRef.current) { post({ type: 'patch', html: pendingRef.current }); pendingRef.current = ''; }
      } else if (d.type === 'rect') {
        if (!d.id || d.id !== selectedIdRef.current) { setOverlay({ rect: null, vw: 0, vh: 0, hidden: false }); return; }
        if (!d.rect) { setOverlay({ rect: null, vw: 0, vh: 0, hidden: Boolean(d.hidden) }); return; }
        setOverlay({ rect: d.rect, vw: Number(d.vw) || 0, vh: Number(d.vh) || 0, hidden: Boolean(d.hidden) });
      } else if (d.type === 'hide') {
        if (!d.id || d.id === selectedIdRef.current) setOverlay((prev) => ({ ...prev, hidden: Boolean(d.hidden) }));
      } else if (d.type === 'key' && d.key) {
        if (d.key === 'Alt') {
          window.dispatchEvent(new KeyboardEvent(d.down ? 'keydown' : 'keyup', { key: 'Alt', altKey: Boolean(d.down), bubbles: true, cancelable: true }));
        } else if (d.key === 'Escape' && d.down) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        }
      } else if (d.type === 'error' && d.message) {
        setErrors((prev) => (prev.includes(d.message!) ? prev : [...prev.slice(-3), d.message!]));
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  // 场景变化：首次/换项目才设 srcDoc；其余走原地 patch（不重载）
  useEffect(() => {
    if (scene.importedDoc !== docRef.current) {
      docRef.current = scene.importedDoc;
      readyRef.current = false;
      pendingRef.current = '';
      offlineHiddenRef.current = false;
      offlineRectRef.current = null;
      setSrcDoc(html);
      lastHtmlRef.current = html;
      setOverlay({ rect: null, vw: 0, vh: 0, hidden: false });
      return;
    }
    if (html === lastHtmlRef.current) return;
    lastHtmlRef.current = html;
    if (!readyRef.current) { pendingRef.current = html; return; }
    if (runRef.current) {
      post({ type: 'patch', html });
    } else {
      const doc = frameRef.current?.contentDocument;
      if (doc) applyImportedPatch(doc, html);
      offlineHiddenRef.current = false;
      window.setTimeout(() => { try { const r = doc?.querySelector(`[data-bc-id="${String(selectedIdRef.current || '').replace(/"/g, '\\"')}"]`)?.getBoundingClientRect(); if (r && doc?.defaultView) { offlineRectRef.current = { left: r.left, top: r.top, width: r.width, height: r.height }; setOverlay({ rect: offlineRectRef.current, vw: doc.defaultView.innerWidth, vh: doc.defaultView.innerHeight, hidden: false }); } } catch { /* ignore */ } }, 30);
    }
  }, [html, scene.importedDoc]);

  // 脚本开关切换：sandbox 变化会让浏览器重载 iframe → 用最新 html 重置一次（仅此一次会重载）
  useEffect(() => {
    runRef.current = runScripts;
    if (prevRunRef.current === runScripts) return;
    prevRunRef.current = runScripts;
    readyRef.current = false;
    pendingRef.current = '';
    setSrcDoc(lastHtmlRef.current);
  }, [runScripts]);

  // 选中变化 / 自动隐藏设置变化 → 通知 iframe
  useEffect(() => {
    offlineHiddenRef.current = false;
    offlineArmedRef.current = false;
    if (runRef.current) {
      post({ type: 'config', autoHide, hideMargin: 50 });
      post({ type: 'select', id: selectedId });
    }
    setOverlay((prev) => ({ ...prev, hidden: false }));
  }, [selectedId, autoHide]);

  // 自动隐藏设置热更新（设置页会写 localStorage 并派发同名事件）
  useEffect(() => {
    const sync = () => { try { setAutoHide(localStorage.getItem(AUTO_HIDE_KEY) !== '0'); } catch { /* ignore */ } };
    window.addEventListener('storage', sync);
    window.addEventListener('bc:import-sel-autohide-changed', sync);
    return () => { window.removeEventListener('storage', sync); window.removeEventListener('bc:import-sel-autohide-changed', sync); };
  }, []);

  // 选中变化时，下一次 paint 让离线模式 / 初始状态拿到新矩形
  useEffect(() => {
    if (runRef.current || !readyRef.current) return;
    const doc = frameRef.current?.contentDocument;
    const id = selectedId;
    if (!doc || !id) { setOverlay({ rect: null, vw: 0, vh: 0, hidden: false }); return; }
    let r: DOMRect | null = null;
    try { r = doc.querySelector(`[data-bc-id="${String(id).replace(/"/g, '\\"')}"]`)?.getBoundingClientRect() || null; } catch { /* ignore */ }
    if (r && doc.defaultView) {
      offlineRectRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
      setOverlay({ rect: offlineRectRef.current, vw: doc.defaultView.innerWidth, vh: doc.defaultView.innerHeight, hidden: false });
    } else setOverlay({ rect: null, vw: 0, vh: 0, hidden: false });
  }, [selectedId, runScripts]);

  const r = overlay.rect;
  const ovBox = r && r.width > 0 && r.height > 0 ? r : null;
  const ov = ovBox && !overlay.hidden ? ovBox : null;
  const vw = overlay.vw || 0;
  const vh = overlay.vh || 0;
  const ARROW_W = 64;
  const ARROW_HALF = ARROW_W / 2;
  const arrows: { key: string; dir: string; style: React.CSSProperties }[] = [];
  if (ov && vw && vh) {
    // 同普通画布：看元素中心点落在视口的哪一侧，同一轴最多一个箭头；
    // 比视口还长的元素中心在视口内 → 不画箭头（不再上下各出现一个）。
    const midX = ov.left + ov.width / 2;
    const midY = ov.top + ov.height / 2;
    const cx = Math.max(8 + ARROW_HALF, Math.min(vw - 8 - ARROW_HALF, midX));
    const cy = Math.max(8 + ARROW_HALF, Math.min(vh - 8 - ARROW_HALF, midY));
    if (midY < 0) arrows.push({ key: 'up', dir: 'up', style: { left: cx - ARROW_HALF, top: 8 } });
    else if (midY > vh) arrows.push({ key: 'down', dir: 'down', style: { left: cx - ARROW_HALF, top: vh - 8 - ARROW_W } });
    if (midX < 0) arrows.push({ key: 'left', dir: 'left', style: { left: 8, top: cy - ARROW_HALF } });
    else if (midX > vw) arrows.push({ key: 'right', dir: 'right', style: { left: vw - 8 - ARROW_W, top: cy - ARROW_HALF } });
  }
  const edgeDirs = [...new Set(arrows.map((a) => a.dir))];
  const scrollToSelected = () => {
    if (runRef.current) { post({ type: 'scrollTo', id: selectedIdRef.current }); return; }
    try {
      const doc = frameRef.current?.contentDocument;
      const id = selectedIdRef.current;
      if (doc && id) (doc.querySelector(`[data-bc-id="${String(id).replace(/"/g, '\\"')}"]`) as HTMLElement | null)?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    } catch { /* ignore */ }
  };

  return (
    <div className="bc-imported-runtime" data-scripts={runScripts ? 'on' : 'off'}>
      <iframe
        ref={frameRef}
        className="bc-imported-frame"
        title={scene.importedDoc?.title || '导入的 HTML 页面'}
        srcDoc={srcDoc}
        sandbox={runScripts ? SANDBOX_RUN : SANDBOX_OFF}
        onLoad={() => {
          if (!runRef.current) {
            readyRef.current = true;
            attachOffline(frameRef.current?.contentDocument || null);
            if (pendingRef.current) {
              const doc = frameRef.current?.contentDocument;
              if (doc) applyImportedPatch(doc, pendingRef.current);
              pendingRef.current = '';
            }
          }
        }}
      />
      {ovBox && (
        <div className={'bc-sel-fade' + (overlay.hidden ? ' is-hidden' : '')}>
          <div className={'bc-sel-halo' + (overlay.hidden ? ' is-hidden' : '')} style={{ left: ovBox.left, top: ovBox.top, width: ovBox.width, height: ovBox.height }} />
          <div className={'bc-sel-overlay' + (overlay.hidden ? ' is-hidden' : '')} data-import-sel="1" style={{ left: ovBox.left, top: ovBox.top, width: ovBox.width, height: ovBox.height }} />
        </div>
      )}
      {edgeDirs.map((dir) => (
        <div
          key={'bcsel-edge:' + dir}
          className="bc-sel-edge"
          data-bc-sel-edge={dir}
          style={dir === 'up' ? { left: 0, top: 0, right: 0, height: 6 }
            : dir === 'down' ? { left: 0, bottom: 0, right: 0, height: 6 }
              : dir === 'left' ? { left: 0, top: 0, bottom: 0, width: 6 }
                : { right: 0, top: 0, bottom: 0, width: 6 }}
        />
      ))}
      {arrows.map((a) => (
        <button key={a.key} type="button" className="bc-sel-arrow" data-bc-sel-arrow={a.dir} style={a.style} title="选中元素在视口外，点击滚动定位" aria-label="选中元素在视口外，点击滚动定位" onClick={scrollToSelected}><SelArrowIcon /></button>
      ))}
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
