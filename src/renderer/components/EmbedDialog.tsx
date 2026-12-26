// ============================================================================
// BlockCanvas · 「嵌入第三方应用」大弹窗（v0.4.7 第 5 轮重构）
// ----------------------------------------------------------------------------
// 用户这一轮的口径：
//   · 先按"分类"选，再进"二级菜单"选具体平台（B 站 / YouTube…），收录尽量多；
//   · 选了具体平台才显示它的设置项，**竖向逐条**排列、每项都有小问号；
//   · 不同平台用人性化填法（B 站直接填 BV 号）；
//   · 插入 HTML / URL 也收进这个"选择内容"里；
//   · 只有一颗【插入】按钮，插完就关弹窗；可重复插入多个，每次进来都是同一张干净页面；
//   · **这个弹窗不写任何"样式"设置**（宽高比 / 圆角 / 高度…全在右侧属性面板调）；
//     插入元素沿用 iframe 的默认样式（factory 已给 100% 宽 / 360 高 / 12px 圆角）。
//
// 所以这里分两类内容：
//   ① 「选择内容」页签 = 平台目录（分类 → 平台 → 该平台的字段），字段竖向、逐项带 ?。
//   ② 其余三个页签（网址 / 嵌入代码 / 本地 HTML）= "高度自定义"的完整面板，
//      含 sandbox / allow / loading / referrer / 标题 等全部属性开关。
// ============================================================================
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePresence } from '@lib/motion';
import { useScene } from '@store/sceneStore';
import { useTabStore } from '@store/tabStore';
import { showToast } from '@lib/toast';
import type { SceneElement } from '@lib/types';
import { Icon } from './Icon';
import { HelpButton } from './HelpButton';
import {
  EMBED_CATEGORIES, EMBED_PLATFORMS, platformsInCategory, buildEmbedContent,
  toSrcdocDocument, DEFAULT_SANDBOX,
  type EmbedPlatform
} from '@lib/embedPresets';

/** 弹窗里所有小问号的气泡层级要高于弹窗（弹窗 9310），否则被整块盖住 = "点了没反应" */
const HELP_Z = 9400;

type Tab = 'catalog' | 'url' | 'code' | 'file';
type Stage = 'cat' | 'platform' | 'config';

const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: 'catalog', label: '选择内容', hint: '按分类选平台，填几个空就插入（推荐）' },
  { id: 'url', label: '网址', hint: '直接填一个允许被 iframe 嵌入的页面地址' },
  { id: 'code', label: '嵌入代码', hint: '粘贴第三方给的整段 <iframe> / <script> 代码' },
  { id: 'file', label: '本地 HTML', hint: '选一个 .html 文件，把它整页嵌进来' }
];

function findById(root: SceneElement, id: string): SceneElement | null {
  if (root.id === id) return root;
  for (const c of root.children || []) { const hit = findById(c, id); if (hit) return hit; }
  return null;
}

export function EmbedDialog({ open, onClose, editId }: { open: boolean; onClose: () => void; editId?: string | null }) {
  const { mounted, state } = usePresence(open, 160);
  const addElement = useScene((s) => s.addElement);
  const setNodeAttr = useScene((s) => s.setNodeAttr);
  const hasTab = useTabStore((s) => Boolean(s.tabs.find((t) => t.id === s.activeTabId)));

  const [tab, setTab] = useState<Tab>('catalog');
  const [stage, setStage] = useState<Stage>('cat');
  const [catId, setCatId] = useState('');
  const [platformId, setPlatformId] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  // 高级面板字段
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('嵌入内容');
  const [lazy, setLazy] = useState(true);
  const [allowScripts, setAllowScripts] = useState(true);
  const [allowFullscreen, setAllowFullscreen] = useState(true);
  const [referrer, setReferrer] = useState('no-referrer-when-downgrade');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const platform: EmbedPlatform | null = useMemo(
    () => EMBED_PLATFORMS.find((p) => p.id === platformId) ?? null,
    [platformId]
  );
  const catName = useMemo(
    () => EMBED_CATEGORIES.find((c) => c.id === catId)?.name ?? '',
    [catId]
  );

  /** 每次打开回到干净状态（插入模式永远从"分类列表"开始；编辑模式把已有内容灌进高级面板） */
  useEffect(() => {
    if (!open) return;
    setStage('cat'); setCatId(''); setPlatformId(''); setValues({});
    setUrl(''); setCode(''); setTitle('嵌入内容');
    setLazy(true); setAllowScripts(true); setAllowFullscreen(true); setReferrer('no-referrer-when-downgrade');
    if (editId) {
      const node = findById(useScene.getState().scene.root, editId);
      const srcdoc = String(node?.attrs?.srcdoc ?? '');
      const src = String(node?.attrs?.src ?? '');
      setTab(srcdoc ? 'code' : 'url');
      setUrl(src); setCode(srcdoc);
      setTitle(String(node?.attrs?.title || '嵌入内容'));
      const sb = String(node?.attrs?.sandbox ?? '');
      setAllowScripts(sb ? sb.includes('allow-scripts') : true);
      setAllowFullscreen(node?.attrs?.allowfullscreen === '1');
      setLazy(String(node?.attrs?.loading ?? 'lazy') !== 'eager');
      setReferrer(String(node?.attrs?.referrerpolicy || 'no-referrer-when-downgrade'));
    } else {
      setTab('catalog');
    }
  }, [open, editId]);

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

  const choosePlatform = (p: EmbedPlatform) => {
    setPlatformId(p.id);
    const init: Record<string, string> = {};
    for (const f of p.fields ?? []) init[f.key] = f.defaultValue ?? '';
    setValues(init);
    setStage('config');
  };

  /** 当前表单折算出的内容（预览 / 插入共用同一份） */
  const content = useMemo(() => {
    if (tab === 'catalog') {
      if (!platform || stage !== 'config') return { src: '', srcdoc: '' };
      const r = buildEmbedContent(platform, values);
      return { src: r.src, srcdoc: r.srcdoc };
    }
    if (tab === 'url') return { src: url.trim(), srcdoc: '' };
    const c = code.trim();
    return { src: '', srcdoc: c ? toSrcdocDocument(c) : '' };
  }, [tab, stage, platform, values, url, code]);

  const requiredMissing = useMemo(() => {
    if (tab !== 'catalog' || !platform) return false;
    return (platform.fields ?? []).some((f) => f.required && !(values[f.key] ?? '').trim());
  }, [tab, platform, values]);

  const canInsert = Boolean(hasTab && !requiredMissing && (content.src || content.srcdoc));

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
    if (!canInsert) { showToast(requiredMissing ? '请把标 * 的必填项填完' : '先选择要插入的内容'); return; }
    let id = editId ?? '';
    if (!id) {
      addElement('iframe');
      id = useScene.getState().scene.selectedId ?? '';
    }
    if (!id) { showToast('插入失败：没有当前页面'); return; }

    const finalTitle = tab === 'catalog' ? (platform?.name || '嵌入内容') : (title.trim() || '嵌入内容');
    setNodeAttr(id, 'title', finalTitle);
    if (tab === 'catalog') {
      // 平台目录：沿用 iframe 的出厂默认属性（sandbox 允许脚本 / allow / lazy），只换内容
      if (content.srcdoc) { setNodeAttr(id, 'srcdoc', content.srcdoc); setNodeAttr(id, 'src', ''); }
      else { setNodeAttr(id, 'src', content.src); setNodeAttr(id, 'srcdoc', ''); }
    } else {
      setNodeAttr(id, 'loading', lazy ? 'lazy' : 'eager');
      const sb = allowScripts ? DEFAULT_SANDBOX : DEFAULT_SANDBOX.replace('allow-scripts', '').replace(/\s+/g, ' ').trim();
      setNodeAttr(id, 'sandbox', sb);
      setNodeAttr(id, 'allowfullscreen', allowFullscreen ? '1' : '');
      setNodeAttr(id, 'allow', allowFullscreen
        ? 'fullscreen; autoplay; clipboard-write; encrypted-media; picture-in-picture'
        : 'autoplay; clipboard-write; encrypted-media; picture-in-picture');
      setNodeAttr(id, 'referrerpolicy', referrer || 'no-referrer-when-downgrade');
      if (content.srcdoc) { setNodeAttr(id, 'srcdoc', content.srcdoc); setNodeAttr(id, 'src', ''); }
      else { setNodeAttr(id, 'src', content.src); setNodeAttr(id, 'srcdoc', ''); }
    }
    showToast(editId ? '已更新嵌入内容' : '已插入嵌入内容（画布不可交互，预览/导出可交互）');
    onClose();
  };

  if (!mounted) return null;

  // 预览：目录里还没选到 config、或高级面板为空时显示空态
  const showPreview = Boolean(content.src || content.srcdoc);

  const renderField = (label: string, help: string, required: boolean, node: React.ReactNode) => (
    <div className="embed-field" key={label}>
      <span className="embed-field-label">
        {label}{required && <b className="embed-req">*</b>}
        <HelpButton title={label} content={help} zIndex={HELP_Z} />
      </span>
      {node}
    </div>
  );

  const renderCatalog = () => {
    if (stage === 'cat') {
      return (
        <div className="embed-cat-list">
          {EMBED_CATEGORIES.map((c) => (
            <button key={c.id} className="embed-cat" onClick={() => { setCatId(c.id); setStage('platform'); }}>
              <span className="embed-cat-main">
                <span className="embed-cat-name">{c.name}</span>
                <span className="embed-cat-desc">{c.desc}</span>
              </span>
              <span className="embed-cat-count">{platformsInCategory(c.id).length} 个 ›</span>
            </button>
          ))}
        </div>
      );
    }
    if (stage === 'platform') {
      return (
        <>
          <div className="embed-crumb">
            <button className="embed-crumb-back" onClick={() => setStage('cat')}>‹ 全部分类</button>
            <span className="embed-crumb-cur">{catName}</span>
          </div>
          <div className="embed-plat-list">
            {platformsInCategory(catId).map((p) => (
              <button key={p.id} className={'embed-plat' + (platformId === p.id ? ' is-on' : '')} onClick={() => choosePlatform(p)}>
                <b>{p.name}</b>
                <span>{p.desc}</span>
              </button>
            ))}
          </div>
        </>
      );
    }
    if (!platform) return null;
    return (
      <>
        <div className="embed-crumb">
          <button className="embed-crumb-back" onClick={() => setStage('platform')}>‹ 返回</button>
          <span className="embed-crumb-cur">{catName} / {platform.name}</span>
        </div>
        <div className="embed-plat-head">
          <span>{platform.name}</span>
          <HelpButton title={platform.name} content={platform.desc} zIndex={HELP_Z} />
        </div>
        {(platform.fields ?? []).map((f) => renderField(
          f.label, f.help, Boolean(f.required),
          f.kind === 'textarea'
            ? (
              <textarea rows={6} value={values[f.key] ?? ''} placeholder={f.placeholder} spellCheck={false}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
            ) : (
              <input type={f.kind === 'url' ? 'url' : 'text'} value={values[f.key] ?? ''} placeholder={f.placeholder}
                spellCheck={false} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
            )
        ))}
        {platform.note && (
          <div className="embed-note"><p className="is-warn"><b>注意：</b>{platform.note}</p></div>
        )}
      </>
    );
  };

  const renderAdvanced = () => (
    <>
      {tab === 'url' && renderField(
        '网页地址', '填一个允许被 iframe 嵌入的页面地址。对方若设了 X-Frame-Options / CSP，会显示空白。', true,
        <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/embed/..." spellCheck={false} />
      )}
      {tab === 'code' && renderField(
        '嵌入代码', '粘贴第三方给的整段 <iframe> / <script> 代码。只是一小段时会自动补最小页面骨架再嵌入。', true,
        <textarea rows={8} value={code} onChange={(e) => setCode(e.target.value)} placeholder={'<iframe src="..." width="800" height="600" style="border:0"></iframe>'} spellCheck={false} />
      )}
      {tab === 'file' && (
        <div className="embed-field">
          <span className="embed-field-label">本地 HTML
            <HelpButton title="本地 HTML" content="选一个 .html 文件，把它整页读进下面的代码框再嵌进来。外链的图片/脚本需要访客能访问到。" zIndex={HELP_Z} />
          </span>
          <div className="embed-file-row">
            <button className="btn-mini" onClick={() => fileRef.current?.click()}>选择 .html 文件…</button>
            <span className="embed-file-hint">{code ? '已读取，可在下方再编辑' : '把整页 HTML 读进代码框'}</span>
            <input ref={fileRef} type="file" accept=".html,.htm,text/html" hidden onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
          </div>
          <textarea rows={7} value={code} onChange={(e) => setCode(e.target.value)} placeholder="（选择文件后这里显示 HTML 源码）" spellCheck={false} style={{ marginTop: 8 }} />
        </div>
      )}

      <div className="embed-adv-sec">高级属性</div>
      {renderField(
        '标题', '给读屏软件 / 鼠标悬停时显示的名字，不影响画面。', false,
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：品牌宣传片" />
      )}
      {renderField(
        'referrer 策略', '控制把本页地址作为来源信息带给第三方的程度。默认不降级发送；怕泄露就把来源关掉。', false,
        <select value={referrer} onChange={(e) => setReferrer(e.target.value)}>
          <option value="no-referrer">不发送（no-referrer）</option>
          <option value="no-referrer-when-downgrade">默认（no-referrer-when-downgrade）</option>
          <option value="origin">只发域名（origin）</option>
          <option value="strict-origin">同协议才发域名（strict-origin）</option>
        </select>
      )}
      <div className="embed-checks">
        <label><input type="checkbox" checked={lazy} onChange={(e) => setLazy(e.target.checked)} /> 懒加载</label>
        <label><input type="checkbox" checked={allowScripts} onChange={(e) => setAllowScripts(e.target.checked)} /> 允许脚本</label>
        <label><input type="checkbox" checked={allowFullscreen} onChange={(e) => setAllowFullscreen(e.target.checked)} /> 允许全屏</label>
        <HelpButton zIndex={HELP_Z} title="沙箱与权限" content={'沙箱决定嵌入内容能做什么。默认放开：脚本 / 同源 / 表单 / 弹窗 / 全屏。\n\n· 关掉「允许脚本」时，第三方播放器、GeoGebra、CodePen 之类大多会白屏；\n· 不要放开 allow-top-navigation —— 那会让第三方页面把你的整站跳走。'} />
      </div>
    </>
  );

  return createPortal(
    <>
      <div className="embed-dlg-scrim bc-mx-scrim" data-state={state} onClick={onClose} />
      <div className="embed-dlg bc-mx-dialog" data-state={state} role="dialog" aria-modal="true" aria-label="嵌入第三方应用">
        <div className="embed-dlg-head">
          <div className="embed-dlg-title">
            <Icon name="globe" size={17} />
            <span>{editId ? '编辑嵌入内容' : '嵌入第三方应用'}</span>
            <HelpButton zIndex={HELP_Z} title="什么是嵌入" content={'把一个外部网页/应用（GeoGebra、视频、地图、CodePen…）以 iframe 形式放进页面。\n\n· 画布上显示画面但不可交互（点了是选中这个元素）；\n· 预览与导出后可以正常交互；\n· 第三方站点若禁止被 iframe 嵌入（X-Frame-Options / CSP），会显示空白 —— 这是对方的限制，不是本功能坏了。\n· 大小、圆角等样式在右侧属性面板里调。'} />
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
                    onClick={() => { setTab(t.id); if (t.id === 'catalog' && stage === 'config' && !platformId) setStage('cat'); }}
                    title={t.hint}>{t.label}</button>
                ))}
              </div>
              {tab === 'catalog' ? renderCatalog() : renderAdvanced()}
            </div>

            <div className="embed-dlg-preview">
              <div className="embed-preview-head">
                <span>实时预览</span>
                <span className="embed-preview-hint">预览可交互；画布内不可交互</span>
              </div>
              <div className="embed-preview-stage">
                {showPreview ? (
                  <iframe
                    title="嵌入预览"
                    {...(content.srcdoc ? { srcDoc: content.srcdoc } : { src: content.src })}
                    sandbox={allowScripts ? DEFAULT_SANDBOX : DEFAULT_SANDBOX.replace('allow-scripts', '')}
                    allow={allowFullscreen ? 'fullscreen; autoplay' : 'autoplay'}
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                ) : (
                  <div className="embed-preview-empty">
                    {tab === 'catalog' && stage !== 'config'
                      ? '左边按分类选一个平台，填好参数后这里实时显示'
                      : '左边填好内容，这里会实时显示'}
                  </div>
                )}
              </div>
              <div className="embed-preview-foot">预览空白？有些网站不允许被别的站点嵌入，换它的官方「嵌入代码」通常就行。</div>
            </div>
          </div>
        )}

        <div className="embed-dlg-foot">
          <span className="embed-foot-fill" />
          <button className="btn-mini is-primary" disabled={!hasTab || !canInsert} onClick={doInsert}>
            {editId ? '保存修改' : '插入到页面'}
          </button>
        </div>
      </div>
    </>,
    document.body
  );
}
