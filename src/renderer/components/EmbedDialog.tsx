// ============================================================================
// BlockCanvas · 「嵌入第三方应用」大弹窗（v0.4.7）
// ----------------------------------------------------------------------------
// 用户：「先加嵌入第三方应用的功能，然后整体适配做好……这个功能能插入的代码也要基本全部举例，
// 包括 GeoGebra。做一个比较全面、细致的大弹窗用来设置。」
//
// 设计取舍：
//   · 内容只有两种来源 —— 网址（src）或整段嵌入代码（srcdoc）。不做"解析 .ggb 自己渲染"
//     （GeoGebra 是完整几何引擎，解析不现实，见 docs/嵌入第三方应用.md）；
//   · 所有设置最后都落到**标准 HTML 属性**上（src/srcdoc/sandbox/allow/loading），
//     所以画布、预览、导出三处天然一致，不引入第二套数据；
//   · 大弹窗 = 左侧表单 + 右侧实时预览 + 底部预设画廊，常用设置一屏内改完。
// ============================================================================
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePresence } from '@lib/motion';
import { useScene } from '@store/sceneStore';
import { useTabStore } from '@store/tabStore';
import { showToast } from '@lib/toast';
import { Icon } from './Icon';
import { HelpButton } from './HelpButton';
import {
  EMBED_PRESETS, DEFAULT_SANDBOX, toSrcdocDocument, type EmbedPreset
} from '@lib/embedPresets';

type Tab = 'preset' | 'url' | 'code' | 'file';
type RatioKey = '16 / 9' | '4 / 3' | '1 / 1' | '3 / 2' | '21 / 9' | 'custom';

const RATIOS: { key: RatioKey; label: string }[] = [
  { key: '16 / 9', label: '16 : 9（视频）' },
  { key: '4 / 3', label: '4 : 3' },
  { key: '1 / 1', label: '1 : 1' },
  { key: '3 / 2', label: '3 : 2' },
  { key: '21 / 9', label: '21 : 9（宽银幕）' },
  { key: 'custom', label: '固定高度…' }
];

const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: 'preset', label: '预设示例', hint: 'GeoGebra / B 站 / YouTube / 网易云 / CodePen' },
  { id: 'url', label: '网址', hint: '填一个允许被 iframe 嵌入的页面地址' },
  { id: 'code', label: '嵌入代码', hint: '粘贴第三方给的整段 <iframe> / <script> 代码' },
  { id: 'file', label: '本地 HTML', hint: '选一个 .html 文件，把它整页嵌进来' }
];

const SANDBOX_HELP =
  '沙箱决定嵌入内容能做什么。默认放开：脚本 / 同源 / 表单 / 弹窗 / 全屏。\n\n' +
  '· 关掉「允许脚本」时，第三方播放器、GeoGebra、CodePen 之类大多会白屏；\n' +
  '· 不要放开 allow-top-navigation —— 那会让第三方页面把你的整站跳走。';

export function EmbedDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { mounted, state } = usePresence(open, 160);
  const addElement = useScene((s) => s.addElement);
  const updateStyle = useScene((s) => s.updateStyle);
  const setNodeAttr = useScene((s) => s.setNodeAttr);
  const hasTab = useTabStore((s) => Boolean(s.tabs.find((t) => t.id === s.activeTabId)));
  const scene = useScene((s) => s.scene);
  /** 选中的正好是一个 iframe → 本弹窗进入「编辑已有嵌入」模式 */
  const editing = useMemo(() => {
    const id = scene.selectedId;
    if (!id) return null;
    const walk = (n: typeof scene.root): typeof scene.root | null => {
      if (n.id === id) return n;
      for (const c of n.children || []) { const hit = walk(c); if (hit) return hit; }
      return null;
    };
    const node = walk(scene.root);
    return node && node.type === 'iframe' ? node : null;
  }, [scene]);

  const [tab, setTab] = useState<Tab>('preset');
  const [presetId, setPresetId] = useState<string>('geogebra');
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('嵌入内容');
  const [ratio, setRatio] = useState<RatioKey>('16 / 9');
  const [customHeight, setCustomHeight] = useState('420');
  const [radius, setRadius] = useState(12);
  const [allowScripts, setAllowScripts] = useState(true);
  const [allowFullscreen, setAllowFullscreen] = useState(true);
  const [lazy, setLazy] = useState(true);
  const fileRef = useRef<HTMLInputElement | null>(null);

  /** 每次打开回到干净状态（不记忆上一次，避免"上次的代码"被误插进去） */
  useEffect(() => {
    if (!open) return;
    if (editing) {
      // 编辑已有嵌入：把它的属性/样式灌回表单
      const srcdoc = String(editing.attrs?.srcdoc ?? '');
      const src = String(editing.attrs?.src ?? '');
      setTab(srcdoc ? 'code' : 'url');
      setPresetId('');
      setUrl(src);
      setCode(srcdoc);
      setTitle(String(editing.attrs?.title || '嵌入内容'));
      const ar = String((editing.style as Record<string, string | undefined>).aspectRatio ?? '');
      const h = String((editing.style as Record<string, string | undefined>).height ?? '');
      if (ar && RATIOS.some((r) => r.key === ar)) { setRatio(ar as RatioKey); }
      else { setRatio('custom'); setCustomHeight(String(parseInt(h, 10) || 420)); }
      const rad = String((editing.style as Record<string, string | undefined>).borderTopLeftRadius ?? '12px');
      setRadius(parseInt(rad, 10) || 0);
      const sb = String(editing.attrs?.sandbox ?? '');
      setAllowScripts(sb.includes('allow-scripts'));
      setAllowFullscreen(editing.attrs?.allowfullscreen === '1');
      setLazy(String(editing.attrs?.loading ?? 'lazy') !== 'eager');
    } else {
      setTab('preset'); setPresetId('geogebra'); setUrl(''); setCode('');
      setTitle('嵌入内容'); setRatio('16 / 9'); setCustomHeight('420');
      setRadius(12); setAllowScripts(true); setAllowFullscreen(true); setLazy(true);
    }
  }, [open, editing]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const selectedPreset: EmbedPreset | null = useMemo(
    () => EMBED_PRESETS.find((p) => p.id === presetId) ?? null,
    [presetId]
  );

  /** 当前表单折算出来的内容（预览、插入共用同一份，避免"预览和插进去不一样"） */
  const content = useMemo(() => {
    if (tab === 'url' || tab === 'preset') {
      const u = tab === 'preset' ? (selectedPreset?.kind === 'url' ? selectedPreset.url ?? '' : '') : url.trim();
      return { src: u, srcdoc: '' };
    }
    if (tab === 'code') return { src: '', srcdoc: code.trim() ? toSrcdocDocument(code) : '' };
    return { src: '', srcdoc: code.trim() ? toSrcdocDocument(code) : '' }; // file 模式读进 code
  }, [tab, url, code, selectedPreset]);

  const canInsert = Boolean(content.src || content.srcdoc);

  const pickPreset = (p: EmbedPreset) => {
    setPresetId(p.id);
    setTitle(p.name);
    if (p.kind === 'url') { setUrl(p.url ?? ''); setCode(''); setTab('preset'); }
    else { setCode(p.code ?? ''); setUrl(''); setTab('preset'); }
    // 预设代码里如果自带高度（如网易云 66px），用固定高度更贴近原样
    if (p.kind === 'code' && /height:\s*(66|420)px/i.test(p.code ?? '')) {
      setRatio('custom');
      setCustomHeight(/height:\s*66px/i.test(p.code ?? '') ? '66' : '420');
    } else {
      setRatio('16 / 9');
    }
  };

  const onFile = (f: File | null) => {
    if (!f) return;
    if (!/\.html?$/i.test(f.name)) {
      showToast('只支持 .html / .htm 文件（.ggb 请用 GeoGebra 的嵌入代码）');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setCode(String(reader.result || ''));
      setTitle(f.name.replace(/\.html?$/i, '') || '嵌入内容');
      setTab('file');
    };
    reader.readAsText(f, 'utf-8');
  };

  const doInsert = () => {
    if (!canInsert) { showToast('先填网址或粘贴嵌入代码'); return; }
    if (!editing) addElement('iframe');
    const id = editing ? editing.id : useScene.getState().scene.selectedId;
    if (!id) { showToast('插入失败：没有当前页面'); return; }

    const patch: Record<string, string | undefined> = {
      width: '100%',
      aspectRatio: ratio === 'custom' ? undefined : ratio,
      height: ratio === 'custom' ? `${Math.max(40, Number(customHeight) || 420)}px` : undefined,
      minHeight: ratio === 'custom' ? undefined : '160px',
      borderTopLeftRadius: `${radius}px`,
      borderTopRightRadius: `${radius}px`,
      borderBottomRightRadius: `${radius}px`,
      borderBottomLeftRadius: `${radius}px`
    };
    updateStyle(id, patch as never);

    setNodeAttr(id, 'title', title.trim() || '嵌入内容');
    setNodeAttr(id, 'loading', lazy ? 'lazy' : 'eager');
    setNodeAttr(id, 'sandbox', allowScripts ? DEFAULT_SANDBOX : DEFAULT_SANDBOX.replace('allow-scripts', '').replace(/\s+/g, ' ').trim());
    setNodeAttr(id, 'allowfullscreen', allowFullscreen ? '1' : '');
    setNodeAttr(id, 'allow', allowFullscreen
      ? 'fullscreen; autoplay; clipboard-write; encrypted-media; picture-in-picture'
      : 'autoplay; clipboard-write; encrypted-media; picture-in-picture');
    if (content.srcdoc) {
      setNodeAttr(id, 'srcdoc', content.srcdoc);
      setNodeAttr(id, 'src', '');
    } else {
      setNodeAttr(id, 'src', content.src);
      setNodeAttr(id, 'srcdoc', '');
    }
    showToast(editing ? '已更新嵌入内容' : '已插入嵌入内容（画布内不可交互，预览/导出可交互）');
    onClose();
  };

  if (!mounted) return null;

  const preset = selectedPreset;
  const previewDoc = tab === 'preset' && preset
    ? (preset.kind === 'url' ? { src: preset.url ?? '', srcdoc: '' } : { src: '', srcdoc: toSrcdocDocument(preset.code ?? '') })
    : content;

  return createPortal(
    <>
      <div className="embed-dlg-scrim bc-mx-scrim" data-state={state} onClick={onClose} />
      <div className="embed-dlg bc-mx-dialog" data-state={state} role="dialog" aria-modal="true" aria-label="嵌入第三方应用">
        <div className="embed-dlg-head">
          <div className="embed-dlg-title">
            <Icon name="globe" size={17} />
            <span>嵌入第三方应用</span>
            <HelpButton title="什么是嵌入" content={"把一个外部网页/应用（GeoGebra、视频、地图、CodePen…）以 iframe 形式放进页面。\n\n· 画布上显示画面但不可交互（点了是选中这个元素）；\n· 预览与导出后可以正常交互；\n· 第三方站点若禁止被 iframe 嵌入（X-Frame-Options / CSP），会显示空白 —— 这是对方的限制，不是本功能坏了。"} />
          </div>
          <button className="embed-dlg-x" onClick={onClose} title="关闭（Esc）"><Icon name="close" size={16} /></button>
        </div>

        {!hasTab ? (
          <div className="embed-dlg-nodoc">先打开或新建一个项目，再插入嵌入内容。</div>
        ) : (
          <div className="embed-dlg-body">
            <div className="embed-dlg-form">
              <div className="embed-dlg-tabs">
                {TABS.map((t) => (
                  <button key={t.id} className={'embed-tab' + (tab === t.id ? ' is-on' : '')}
                    onClick={() => setTab(t.id)} title={t.hint}>{t.label}</button>
                ))}
              </div>

              {tab === 'preset' && (
                <div className="embed-presets">
                  {EMBED_PRESETS.map((p) => (
                    <button key={p.id} className={'embed-preset' + (presetId === p.id ? ' is-on' : '')}
                      onClick={() => pickPreset(p)}>
                      <b>{p.name}</b>
                      <span>{p.desc}</span>
                    </button>
                  ))}
                </div>
              )}

              {(tab === 'url' || tab === 'preset') && (
                <label className="embed-field">
                  <span>网址 {tab === 'preset' && preset?.kind === 'code' ? '（此预设用代码，见下方说明）' : ''}</span>
                  <input type="url" value={tab === 'preset' ? (preset?.kind === 'url' ? preset.url ?? '' : '') : url}
                    onChange={(e) => { setTab('url'); setUrl(e.target.value); }}
                    placeholder="https://example.com/embed/..." spellCheck={false} />
                </label>
              )}

              {(tab === 'code' || tab === 'file' || (tab === 'preset' && preset?.kind === 'code')) && (
                <label className="embed-field">
                  <span>嵌入代码（整段 HTML，可含 &lt;script&gt;）</span>
                  <textarea rows={7} value={tab === 'preset' ? (preset?.code ?? '') : code}
                    onChange={(e) => { setTab('code'); setCode(e.target.value); }}
                    placeholder={'<iframe src="..." width="800" height="600" style="border:0"></iframe>'} spellCheck={false} />
                </label>
              )}

              {tab === 'file' && (
                <div className="embed-field">
                  <span>本地 HTML</span>
                  <div className="embed-file-row">
                    <button className="btn-mini" onClick={() => fileRef.current?.click()}>选择 .html 文件…</button>
                    <span className="embed-file-hint">{code ? '已读取，内容在下方代码框里可再编辑' : '把整页 HTML 读进代码框（外链资源需要能访问到）'}</span>
                    <input ref={fileRef} type="file" accept=".html,.htm,text/html" hidden
                      onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
                  </div>
                  <textarea rows={6} value={code} onChange={(e) => setCode(e.target.value)}
                    placeholder="（选择文件后这里会显示 HTML 源码）" spellCheck={false} />
                </div>
              )}

              {(preset?.fillHint || preset?.note) && tab === 'preset' && (
                <div className="embed-note">
                  {preset.fillHint && <p><b>怎么填：</b>{preset.fillHint}</p>}
                  {preset.note && <p className="is-warn"><b>注意：</b>{preset.note}</p>}
                </div>
              )}

              <div className="embed-grid2">
                <label className="embed-field">
                  <span>标题（读屏 / 悬停提示）</span>
                  <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：GeoGebra 函数演示" />
                </label>
                <label className="embed-field">
                  <span>宽高比</span>
                  <select value={ratio} onChange={(e) => setRatio(e.target.value as RatioKey)}>
                    {RATIOS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                  </select>
                </label>
              </div>

              {ratio === 'custom' && (
                <label className="embed-field">
                  <span>固定高度（px）</span>
                  <input type="number" min={40} max={2000} value={customHeight} onChange={(e) => setCustomHeight(e.target.value)} />
                </label>
              )}

              <div className="embed-grid2">
                <label className="embed-field">
                  <span>圆角</span>
                  <select value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
                    {[0, 8, 12, 16, 24].map((r) => <option key={r} value={r}>{r}px</option>)}
                  </select>
                </label>
                <div className="embed-checks">
                  <label><input type="checkbox" checked={lazy} onChange={(e) => setLazy(e.target.checked)} /> 懒加载</label>
                  <label><input type="checkbox" checked={allowScripts} onChange={(e) => setAllowScripts(e.target.checked)} /> 允许脚本</label>
                  <label><input type="checkbox" checked={allowFullscreen} onChange={(e) => setAllowFullscreen(e.target.checked)} /> 允许全屏</label>
                  <HelpButton title="沙箱与权限" content={SANDBOX_HELP} />
                </div>
              </div>
            </div>

            <div className="embed-dlg-preview">
              <div className="embed-preview-head">
                <span>实时预览</span>
                <span className="embed-preview-hint">预览可交互；画布内不可交互</span>
              </div>
              <div className="embed-preview-stage">
                {previewDoc.src || previewDoc.srcdoc ? (
                  <iframe
                    title="嵌入预览"
                    {...(previewDoc.srcdoc ? { srcDoc: previewDoc.srcdoc } : { src: previewDoc.src })}
                    sandbox={allowScripts ? DEFAULT_SANDBOX : DEFAULT_SANDBOX.replace('allow-scripts', '')}
                    allow={allowFullscreen ? 'fullscreen; autoplay' : 'autoplay'}
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                ) : (
                  <div className="embed-preview-empty">左边填网址 / 选预设 / 粘贴代码，这里会实时显示</div>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="embed-dlg-foot">
          <span className="embed-foot-note">第三方内容的可用性与授权由各站点决定（GeoGebra 的 Web 服务仅限非商业使用）。</span>
          <span className="embed-foot-fill" />
          <button className="btn-mini" onClick={onClose}>取消</button>
          <button className="btn-mini is-primary" disabled={!hasTab || !canInsert} onClick={doInsert}>
            {editing ? '保存修改' : '插入到页面'}
          </button>
        </div>
      </div>
    </>,
    document.body
  );
}
