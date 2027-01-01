import type { SceneGraph, SceneElement } from '@lib/types';
import { SELF_CLOSING_TAGS } from '@lib/types';
import { collectStyleClasses, buildStyleBlock, createStyleClassSet, styleToCssText, simplifyStyle, type StyleClassSet } from '@lib/styleClass';
import { collectTableSelectors } from '@lib/tableOps';
import { applyExportPostHooks } from './pluginHost';

// BlockCanvas · HTML 导出器
// 阶段 3 第 1 轮（类名化）：样式抽进 <style> 块，相同样式共用规则。
// 阶段 4・4-C（选择器策略）：与画布共用 lib/styleClass 的同一套规则文本 →
//   - 有类名的元素：选择器用它的类名（.btn.primary），不再自动生成 hash 类
//   - 只有 ID：选择器用 #id
//   - 都没有：兜底自动 hash 类（样式相同自动共用）
//   - 同名类样式不同：规则按 CSS 语义合并，warnings 带回（界面导出后提示拆类名）
//   - 无类名无 ID 的元素：unclassified 带回（提示建议添加类名，便于后续用类统一管理）
//   - <style> 块顺序：① 生成的规则 ② 用户全局 CSS（放最后 → 用户可覆盖）

function buildAttrsString(node: SceneElement, ctx: StyleClassSet, bridge?: boolean): { attrsStr: string } {
  const attrs = (node.attrs ?? {}) as Record<string, string | undefined>;
  const get = (k: string): string => (attrs[k] ?? '').trim();
  const out: string[] = [];

  // v0.4.7 第 6 轮：导入项目的画布运行时用 data-bc-id 做点击选中桥接（只在 bridge 模式输出，导出/预览不含）
  if (bridge && node.type !== 'html') out.push(`data-bc-id="${escapeAttr(node.id)}"`);

  // class 与 id 由收集阶段决定（类名优先 → ID → 行内样式），与画布渲染完全一致
  const cls = ctx.byId.get(node.id);
  if (cls) out.push(`class="${escapeAttr(cls)}"`);
  if (get('id')) out.push(`id="${escapeAttr(get('id'))}"`);

  // 行内 style：无名元素 / 导入元素的解析后行内样式（inlineCss）＋ 模型表达不了的原始声明（rawStyle）
  // v0.4.7 第 7 轮：两者合并成**一个** style 属性输出 —— 写两个 style 属性是非法 HTML，浏览器只认第一个。
  const inline = ctx.inlineCss.get(node.id);
  const rawStyle = get('rawStyle');
  const styleText = [inline, rawStyle].filter(Boolean).join(' ');
  if (styleText) out.push(`style="${escapeAttr(styleText)}"`);

  // 元素专属属性
  if (node.type === 'img') {
    const alt = (get('alt') || node.text || '').trim();
    out.push(`alt="${escapeAttr(alt)}"`);
    const src = get('src');
    if (src) out.push(`src="${escapeAttr(src)}"`);
  }
  if (node.type === 'a' && get('href')) out.push(`href="${escapeAttr(get('href'))}"`);
  // v0.4.5：媒体元素 —— 导出必须带真实 src；控件/自动播放按属性决定
  if (node.type === 'video' || node.type === 'audio') {
    const src = get('src');
    if (src) out.push(`src="${escapeAttr(src)}"`);
    const bgMode = get('controls') === '0';
    const wantsAutoplay = get('autoplay') === '1';
    const wantsMuted = get('muted') === '1';
    if (!bgMode) out.push('controls');
    if (wantsAutoplay) {
      // 自动播放必须带 muted，否则浏览器会静默拦掉；导出时一并写上
      out.push('autoplay');
      out.push('muted');
    } else if (wantsMuted) {
      out.push('muted');
    }
    if (get('loop') === '1') out.push('loop');
    if (node.type === 'video') out.push('playsinline');
  }
  /**
   * v0.4.7：嵌入第三方应用。两种内容源二选一：
   *   · attrs.srcdoc —— 用户粘贴的嵌入代码（整段 HTML，里面可能含 <script>）；
   *   · attrs.src    —— 一个网址。
   * srcdoc 优先；写进属性时把引号和 & 转义（`<`/`>` 留在属性值里是合法的，
   * 但为了不在源文件里"看起来像标签"，统一走 escapeAttr 之外再处理不了 —— 浏览器按属性解析，
   * 只有 `"` 和 `&` 需要转义，这里与 escapeAttr 保持一致）。
   */
  if (node.type === 'iframe') {
    const srcdoc = attrs['srcdoc'] ?? '';
    const src = get('src');
    if (srcdoc) out.push(`srcdoc="${escapeAttr(srcdoc)}"`);
    else if (src) out.push(`src="${escapeAttr(src)}"`);
    const title = get('title') || '嵌入内容';
    out.push(`title="${escapeAttr(title)}"`);
    if (get('allow')) out.push(`allow="${escapeAttr(get('allow'))}"`);
    if (get('allowfullscreen') === '1') out.push('allowfullscreen');
    if (get('sandbox')) out.push(`sandbox="${escapeAttr(get('sandbox'))}"`);
    if (get('loading')) out.push(`loading="${escapeAttr(get('loading'))}"`);
    if (get('referrerpolicy')) out.push(`referrerpolicy="${escapeAttr(get('referrerpolicy'))}"`);
  }
  if ((node.type === 'input' || node.type === 'textarea') && get('placeholder')) {
    out.push(`placeholder="${escapeAttr(get('placeholder'))}"`);
  }
  if (node.type === 'input' && get('typeAttr')) {
    out.push(`type="${escapeAttr(get('typeAttr'))}"`);
  }
  // 表格单元格：colspan / rowspan（值为 1 时不写，保持代码干净）
  if (node.type === 'th' || node.type === 'td') {
    const cs = get('colspan');
    if (cs && cs !== '1') out.push(`colspan="${escapeAttr(cs)}"`);
    const rs = get('rowspan');
    if (rs && rs !== '1') out.push(`rowspan="${escapeAttr(rs)}"`);
  }
  // 表头单元格：scope（col / row / colgroup / rowgroup）
  if (node.type === 'th' && get('scope')) {
    out.push(`scope="${escapeAttr(get('scope'))}"`);
  }
  const attrsStr = out.length ? ' ' + out.join(' ') : '';
  return { attrsStr };
}

function nodeToHTML(node: SceneElement, ctx: StyleClassSet, indent = 2, bridge?: boolean, preserveText = false): string {
  if (node.hidden) return '';
  const pad = ' '.repeat(indent);
  const tag = node.type;
  // v0.4.7 第 6 轮：原始 HTML 块（svg / canvas / 自定义元素 / 脚本等）——整段原样输出，不拆不改
  if (tag === 'html') {
    const raw = String(node.attrs?.rawHtml ?? '');
    if (!raw.trim()) return '';
    return raw.split('\n').map((l) => pad + l).join('\n');
  }
  const { attrsStr } = buildAttrsString(node, ctx, bridge);

  let html = `${pad}<${tag}${attrsStr}`;

  if (tag === 'input') {
    if (!node.attrs?.typeAttr) html += ' type="text"';
    html += '>';
    return html;
  }
  if (tag === 'textarea') {
    html += ' rows="3" cols="40">' + (node.text ? escapeText(node.text) : '') + `</${tag}>`;
    return html;
  }
  if (SELF_CLOSING_TAGS.has(tag)) {
    html += '>';
    return html;
  }

  html += '>';
  if (node.runs && node.runs.length > 0) {
    // 富文本片段（v0.4.4d）：带样式的片段输出成 <span style="…">（内联，不用选择器）
    html += node.runs.map((r) => {
      const t = escapeTextBr(r.text);
      const css = r.style ? styleToCssText(simplifyStyle(r.style)) : '';
      return css ? `<span style="${escapeAttr(css)}">${t}</span>` : t;
    }).join('');
  } else if (node.text) {
    // 导入项目：原文换行/空白按 HTML 默认折叠，不把每个换行变成 <br>（否则排版多出一堆空行）
    html += preserveText ? escapeText(node.text) : escapeTextBr(node.text);
  }
  if (node.children.length > 0) {
    const childrenHtml = node.children
      .map((c) => nodeToHTML(c, ctx, indent + 2, bridge, preserveText))
      .filter((s) => s.length > 0);
    if (childrenHtml.length > 0) html += '\n' + childrenHtml.join('\n') + `\n${pad}`;
  }
  html += `</${tag}>`;
  return html;
}

function escapeText(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
/** 文本内容转义 + 换行转 <br>（v0.4.4e：编辑器里的换行导出成真正的换行标签） */
function escapeTextBr(t: string): string {
  return escapeText(t).replace(/\n/g, '<br>');
}
function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/**
 * 第 20 批：`<head>` 里那三个值（title 文本 / description 的 content / favicon 的 href）的统一转义。
 *
 * 为什么不复用上面的 `escapeAttr`：那个只转 `&` 和 `"`，够它自己的用途（都是往属性里写
 * 我们自己的文本），但 title 是**元素文本**——用户把页名写成 `a<b>c` 时，
 * 不转 `<`/`>` 会把标签结构直接撕开。这里四个字符全转，两个位置都能安全使用。
 *
 * 为什么不引依赖：四个 `replace` 就是全部需求，引一个转义库反而多一份要升级的供应链。
 */
function escAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function indentLines(s: string, pad: string): string {
  return s.split('\n').map((l) => (l ? pad + l : l)).join('\n');
}

export interface ExportResult {
  html: string;
  warnings: { selector: string; reason: string }[];
  unclassified: { id: string; type: string }[];
}

/**
 * 第 20 批：一页的 `<head>` 三件套（全部可选 —— 不给就与旧输出逐字节一致）。
 *
 * 为什么由**调用方**算好再传进来（而不是在导出器里读 `scene.pages[].title`）：
 *   · 导出器只认"要写进 HTML 的最终值"，不认工程数据结构 —— 多页顺序、favicon 落盘归属
 *     都是导出流程（siteExport）才知道的事；导出器再读一遍页表等于把同一套规则抄两遍；
 *   · 单页导出（工具栏「导出 HTML」）压根没有多页上下文，走默认分支即可。
 */
export interface ExportHead {
  /** `<title>` 内容。空 = 用旧的固定文案 `BlockCanvas 导出`（探针断言了那句，别改） */
  title?: string;
  /** `<meta name="description">`。空 = 不写这个标签（写空串会把浏览器/搜索引擎的推断覆盖掉） */
  description?: string;
  /** `<link rel="icon" href="…">`。空 = 不写 */
  iconHref?: string;
}

/**
 * v0.4.7 第 6 轮：导入项目的画布运行时桥接脚本。
 *
 * 画布把整页放进 srcdoc iframe 里渲染（隔离 + 保真），所以父文档拿不到里面的 DOM。
 * 这个脚本只做三件事：点击时把最近的 [data-bc-id] 报给父窗口；把父窗口的选中同步成高亮；
 * 页面加载完报一次 ready。不随导出/预览输出（只有画布运行时传 bridge）。
 */
const IMPORT_BRIDGE_SCRIPT = `
(function(){
  var post=function(m){ try{ parent.postMessage(m,'*'); }catch(e){} };
  var selId=null, autoHide=true, hideMargin=50, hidden=false, armed=false, lastRect=null, roiRaf=0, ro=null;
  function byId(id){ try{ return document.querySelector('[data-bc-id="'+String(id).replace(/"/g,'\\"')+'"]'); }catch(e){ return null; } }
  function reportRect(){
    if(!selId){ post({source:'bc-import-runtime',type:'rect',id:null}); return; }
    var el=byId(selId); if(!el){ post({source:'bc-import-runtime',type:'rect',id:selId,missing:true}); return; }
    var r=el.getBoundingClientRect();
    lastRect={left:r.left,top:r.top,width:r.width,height:r.height};
    post({source:'bc-import-runtime',type:'rect',id:selId,rect:lastRect,hidden:hidden});
  }
  function scheduleRect(){ if(roiRaf) return; roiRaf=requestAnimationFrame(function(){ roiRaf=0; reportRect(); }); }
  function bindRO(el){ try{ if(ro){ro.disconnect();ro=null;} if(el && typeof ResizeObserver!=='undefined'){ ro=new ResizeObserver(scheduleRect); ro.observe(el); } }catch(e){} }
  function setHidden(h){ if(hidden===h) return; hidden=h; post({source:'bc-import-runtime',type:'hide',id:selId,hidden:h}); }
  function inside(r,x,y,pad){ return x>=r.left-pad && x<=r.left+r.width+pad && y>=r.top-pad && y<=r.top+r.height+pad; }
  document.addEventListener('mousemove',function(e){
    if(!selId || !lastRect) return;
    var x=e.clientX, y=e.clientY;
    // 刚选中时鼠标还在元素上：先显示；鼠标离开元素一次后再进来才隐藏
    if(!armed){ if(!inside(lastRect,x,y,0)) armed=true; return; }
    if(!hidden){ if(autoHide && inside(lastRect,x,y,0)) setHidden(true); }
    else { if(!inside(lastRect,x,y,hideMargin)) setHidden(false); }
  }, true);
  document.addEventListener('mouseleave',function(){ if(hidden) setHidden(false); });
  document.addEventListener('click',function(e){
    var t=e.target && e.target.closest ? e.target.closest('[data-bc-id]') : null;
    e.preventDefault(); e.stopPropagation();
    if(t) post({source:'bc-import-runtime',type:'select',id:t.getAttribute('data-bc-id'),altKey:!!e.altKey});
  },true);
  document.addEventListener('mousedown',function(e){
    var t=e.target && e.target.closest ? e.target.closest('[data-bc-id]') : null;
    if(t){ e.preventDefault(); }
  },true);
  document.addEventListener('contextmenu',function(e){ e.preventDefault(); },true);
  document.addEventListener('keydown',function(e){
    if(e.key==='Alt'){ post({source:'bc-import-runtime',type:'key',key:'Alt',down:true}); }
    else if(e.key==='Escape'){ post({source:'bc-import-runtime',type:'key',key:'Escape',down:true}); }
  }, true);
  document.addEventListener('keyup',function(e){
    if(e.key==='Alt'){ post({source:'bc-import-runtime',type:'key',key:'Alt',down:false}); }
  }, true);
  window.addEventListener('scroll',scheduleRect,true);
  window.addEventListener('resize',scheduleRect);
  window.addEventListener('message',function(e){
    var d=e.data; if(!d || d.source!=='bc-import-host') return;
    if(d.type==='config'){ if(typeof d.autoHide==='boolean') autoHide=d.autoHide; if(typeof d.hideMargin==='number') hideMargin=d.hideMargin; }
    if(d.type==='select'){
      selId=d.id||null; hidden=false; armed=false; bindRO(selId?byId(selId):null); reportRect();
    }
    if(d.type==='scrollTo'){ var scEl=byId(d.id); if(scEl){ try{ scEl.scrollIntoView({block:'center',inline:'center',behavior:'smooth'}); }catch(err){} } }
    if(d.type==='patch' && typeof d.html==='string'){
      try{ morphDoc(d.html); scheduleRect(); }catch(err){ post({source:'bc-import-runtime',type:'error',message:'增量更新失败：'+String(err&&err.message||err)}); }
    }
  });
  function keyOf(n){ if(n&&n.nodeType===1&&n.getAttribute){ var id=n.getAttribute('data-bc-id'); if(id) return 'id:'+id; } return ''; }
  function syncAttrs(o,n){ var i,a; for(i=o.attributes.length-1;i>=0;i--){ a=o.attributes[i]; if(!n.hasAttribute(a.name)) o.removeAttribute(a.name); } for(i=0;i<n.attributes.length;i++){ a=n.attributes[i]; if(o.getAttribute(a.name)!==a.value) o.setAttribute(a.name,a.value); } }
  function findMatch(oldKids,nk){ var k=keyOf(nk), i; if(k){ for(i=0;i<oldKids.length;i++) if(keyOf(oldKids[i])===k) return oldKids[i]; return null; } for(i=0;i<oldKids.length;i++){ var ok=oldKids[i]; if(keyOf(ok)) continue; if(ok.nodeType!==nk.nodeType) continue; if(nk.nodeType===1){ if(ok.tagName===nk.tagName && ok.outerHTML===nk.outerHTML) return ok; } else if(nk.nodeType===3 && (ok.textContent||'')===(nk.textContent||'')) return ok; } return null; }
  function morphNode(ok,nk){ if(ok.nodeType!==nk.nodeType || (ok.nodeType===1 && ok.tagName!==nk.tagName)){ ok.parentNode.replaceChild(document.importNode(nk,true),ok); return; } if(ok.nodeType===3){ if((ok.textContent||'')!==(nk.textContent||'')) ok.textContent=nk.textContent; return; } if(ok.nodeType===1){ syncAttrs(ok,nk); morphChildren(ok,nk); } }
  function morphChildren(op,np){ var oldKids=Array.prototype.slice.call(op.childNodes), newKids=Array.prototype.slice.call(np.childNodes), ref=null, i; for(i=newKids.length-1;i>=0;i--){ var nk=newKids[i], m=findMatch(oldKids,nk); if(m){ var ix=oldKids.indexOf(m); if(ix>=0) oldKids.splice(ix,1); morphNode(m,nk); if(m.parentNode!==op || m.nextSibling!==ref) op.insertBefore(m,ref); ref=m; } else { var c=document.importNode(nk,true); op.insertBefore(c,ref); ref=c; } } for(i=0;i<oldKids.length;i++){ var k=oldKids[i]; if(k.parentNode===op) op.removeChild(k); } }
  function morphDoc(html){
    var nd=new DOMParser().parseFromString(html,'text/html'); if(!nd||!nd.body) return;
    var os=Array.prototype.slice.call(document.head.querySelectorAll('style')), ns=Array.prototype.slice.call(nd.head.querySelectorAll('style')), i;
    if(os.length!==ns.length){ for(i=0;i<os.length;i++) os[i].remove(); for(i=0;i<ns.length;i++) document.head.appendChild(document.importNode(ns[i],true)); }
    else { for(i=0;i<ns.length;i++){ if(os[i].textContent!==ns[i].textContent) os[i].textContent=ns[i].textContent; var md=ns[i].getAttribute('media'); if(md===null) os[i].removeAttribute('media'); else if(os[i].getAttribute('media')!==md) os[i].setAttribute('media',md); } }
    syncAttrs(document.body,nd.body); morphChildren(document.body,nd.body);
  }
  window.addEventListener('load',function(){ post({source:'bc-import-runtime',type:'ready'}); reportRect(); });
})();
`;

/**
 * 画布运行时前置脚本：放在原 <head> 之前，抢在页面脚本之前：
 *   · 给 opaque-origin（sandbox 无 allow-same-origin）里的脚本补一个内存版 localStorage/sessionStorage，
 *     避免常见主题脚本一读 localStorage 就抛错；
 *   · 把运行时报错 / 资源错误回报给父窗口（画布显示「运行时提示」，不打断渲染）。
 */
const IMPORT_RUNTIME_PRELUDE = `
(function(){
  var post=function(m){ try{ parent.postMessage(m,'*'); }catch(e){} };
  var mem=function(){ var m={}; return { getItem:function(k){ return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null; }, setItem:function(k,v){ m[k]=String(v); }, removeItem:function(k){ delete m[k]; }, clear:function(){ m={}; }, key:function(i){ return Object.keys(m)[i]||null; }, get length(){ return Object.keys(m).length; } }; };
  try{ window.localStorage.getItem('__bc'); }catch(e){ try{ Object.defineProperty(window,'localStorage',{ value: mem(), configurable:true }); }catch(err){} }
  try{ window.sessionStorage.getItem('__bc'); }catch(e){ try{ Object.defineProperty(window,'sessionStorage',{ value: mem(), configurable:true }); }catch(err){} }
  window.addEventListener('error',function(ev){ post({source:'bc-import-runtime',type:'error',message:String(ev.message||'脚本错误')}); }, true);
  window.addEventListener('unhandledrejection',function(ev){ var r=ev.reason; post({source:'bc-import-runtime',type:'error',message:'Promise 未处理：'+String((r&&r.message)||r||'')}); });
})();
`;

/**
 * v0.4.7 第 23 批（#5）：JS 运行时资源桥 —— 放在所有页面脚本之前（导出 / 预览 / 画布都要带），
 * 把 JS 动态设置的 img.src / setAttribute('src') / fetch / XHR 中的原始路径按导入时的映射
 * 换成项目素材引用（导出时这些 bc-img 引用会被 siteWriter 统一改成导出相对路径）。
 */
function importAssetRuntimeScript(map: Record<string, string>): string {
  const json = JSON.stringify(map || {}).replace(/<\/script/gi, '<\\/script');
  return `<script data-bc-asset-runtime="1">(function(){
  var M=${json};
  function fix(u){ if(typeof u!=='string'||!u) return u; if(M[u]) return M[u]; try{ var a=new URL(u,document.baseURI).href; if(M[a]) return M[a]; }catch(e){} return u; }
  try{
    var setSrc=function(proto){ try{ var d=Object.getOwnPropertyDescriptor(proto,'src'); if(d&&d.set){ Object.defineProperty(proto,'src',{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){ return d.set.call(this,fix(v)); }}); } }catch(e){} };
    setSrc(HTMLImageElement.prototype); if(window.HTMLMediaElement) setSrc(HTMLMediaElement.prototype); if(window.HTMLSourceElement) setSrc(HTMLSourceElement.prototype);
  }catch(e){}
  try{ var sa=Element.prototype.setAttribute; Element.prototype.setAttribute=function(n,v){ if(typeof v==='string' && (n==='src'||n==='href'||n==='poster')) v=fix(v); return sa.call(this,n,v); }; }catch(e){}
  try{ var of=window.fetch; if(of) window.fetch=function(input,init){ try{ if(typeof input==='string') input=fix(input); else if(input && typeof input.url==='string'){ var nu=fix(input.url); if(nu!==input.url) input=new Request(nu,input); } }catch(e){} return of.call(this,input,init); }; }catch(e){}
  try{ var xo=XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open=function(){ var a=[].slice.call(arguments); if(a.length>1) a[1]=fix(a[1]); return xo.apply(this,a); }; }catch(e){}
})();</script>\n`;
}

/** HTML 属性对象 → 属性串（用于 <html>/<body> 的原始属性，如 class/style/data-*） */
function attrMapToString(map?: Record<string, string>): string {
  if (!map) return '';
  const out: string[] = [];
  for (const [k, v] of Object.entries(map)) {
    if (!k || k === 'lang') continue;
    if (v === undefined || v === null) continue;
    out.push(`${k}="${escAttr(String(v))}"`);
  }
  return out.length ? ' ' + out.join(' ') : '';
}

export interface ExportOptions {
  /** 画布运行时桥接：输出 data-bc-id + 注入选中桥接脚本（默认关，导出/预览不受影响） */
  bridge?: boolean;
}

export function exportHTML(scene: SceneGraph, head?: ExportHead, opts?: ExportOptions): ExportResult {
  // 预扫全部元素：决定每个元素的选择器 + 去重合并后的规则（与画布渲染共用同一生成逻辑）
  const ctx: StyleClassSet = createStyleClassSet();
  for (const c of scene.root.children) collectStyleClasses(c, ctx);

  // —— 表格：每张表单独成一个 <style> 标签（v0.4.4）——
  // 理由：表格的 CSS 又多又"只服务这一张表"，混在通用样式里很难读、也容易和别的表互相覆盖。
  // 做法：先把每张表会用到哪些选择器算出来，主块把它们排除，再逐表输出一块。
  const tables: { label: string; selectors: Set<string> }[] = [];
  const collectTables = (n: SceneElement): void => {
    if (n.hidden) return;
    if (n.type === 'table') {
      const cls = (n.attrs?.className ?? '').trim().split(/\s+/)[0];
      tables.push({
        label: cls || `table-${tables.length + 1}`,
        selectors: new Set(collectTableSelectors(n))
      });
    }
    for (const c of n.children) collectTables(c);
  };
  for (const c of scene.root.children) collectTables(c);
  const allTableSelectors = new Set<string>();
  for (const t of tables) for (const s of t.selectors) allTableSelectors.add(s);

  // 基础重置默认【不】添加（用户可在「页面」页签按需勾选）：
  // ① 去白边：html,body 默认 8px 边距 ② 标题/段落默认间距：h1~h6、p、列表等 UA 外边距
  // （真实网站都有 CSS Reset；还原网站排版时勾上第二项即可对齐原站观感）
  const RESET_TAGS = 'h1, h2, h3, h4, h5, h6, p, ul, ol, figure, blockquote, table';
  const resets: string[] = [];
  if (scene.quickCss?.resetMargin === '1') {
    resets.push('/* ==== 基础重置：去掉浏览器默认边距（「页面」页签已开启） ==== */\nhtml, body { margin: 0; padding: 0; }');
  }
  if (scene.quickCss?.resetHeadingMargin === '1') {
    resets.push('/* ==== 重置标题/段落/列表的浏览器默认外边距 ==== */\n' + RESET_TAGS + ' { margin: 0; }');
  }
  const indentBlock = (css: string, attr = ''): string =>
    css ? `  <style${attr}>\n${indentLines(css, '    ')}\n  </style>\n` : '';

  let styleHtml: string;
  if (tables.length === 0) {
    // 没有表格：完全保持原来的单块输出（不打扰既有工程）
    const full = [...resets, buildStyleBlock(ctx, scene.globalCss, scene.quickCss, scene.tokens, { bodyExtra: scene.bodyExtra })].filter(Boolean).join('\n\n');
    styleHtml = indentBlock(full);
  } else {
    // ① 主块：重置 + 设计变量 + 非表格的自动规则 + 非表格响应式
    const mainCss = [
      ...resets,
      buildStyleBlock(ctx, undefined, undefined, scene.tokens, {
        excludeSelectors: allTableSelectors,
        withPageCss: false
      })
    ].filter(Boolean).join('\n\n');
    // ② 每张表一块：只放这张表自己的规则
    const tableBlocks = tables.map((t, i) =>
      indentBlock(
        buildStyleBlock(ctx, undefined, undefined, undefined, {
          onlySelectors: t.selectors,
          withTokens: false,
          withPageCss: false,
          autoComment: `/* ==== 表 ${i + 1} · .${t.label} 的样式（这张表专属） ==== */`
        }),
        ` data-bc-table="${escapeAttr(t.label)}"`
      )
    ).join('');
    // ③ 尾块：快速设置 + 用户全局 CSS（放最后 → 仍然可以覆盖表格样式）
    const tailCss = buildStyleBlock(ctx, scene.globalCss, scene.quickCss, undefined, {
      onlySelectors: new Set<string>(),
      withTokens: false,
      bodyExtra: scene.bodyExtra
    });
    styleHtml = indentBlock(mainCss) + tableBlocks + indentBlock(tailCss);
  }

  const preserveText = Boolean(scene.importedDoc);
  const bodyInner = scene.root.children
    .map((c) => nodeToHTML(c, ctx, 2, opts?.bridge, preserveText))
    .filter((s) => s.length > 0)
    .join('\n');

  // —— 第 20 批：每页的 <head> 三件套（标题 / 描述 / favicon）——
  // 三个都是"给了才写"：**默认分支必须与旧输出逐字节相同**
  // （`probe-v047-export` 断言的就是 `<title>BlockCanvas 导出</title>` 那句原文）。
  // 空判断用 trim（纯空白等于没给），写出去的是 trim 之后的值 ——
  // `<title>` 与 `content=""` 里前后空白没有任何意义，留着只会让探针/对比难对齐。
  const rawTitle = (head?.title ?? scene.importedDoc?.title ?? '').trim();
  const rawDesc = (head?.description ?? '').trim();
  const rawIcon = (head?.iconHref ?? '').trim();
  const titleTag = rawTitle ? `<title>${escAttr(rawTitle)}</title>` : '<title>BlockCanvas 导出</title>';
  // description / icon 用**自闭合 + 前置缩进**，与 charset / viewport 那两行同一风格；
  // 空值给空串 → 整行连缩进一起消失（不是留一行空白）
  const descTag = rawDesc ? `  <meta name="description" content="${escAttr(rawDesc)}" />\n` : '';
  const iconTag = rawIcon ? `  <link rel="icon" href="${escAttr(rawIcon)}" />\n` : '';

  // v0.4.7 第 6 轮：导入项目 —— 原 <head> 原文（已内联 CSS/JS、已改写资源）接在自动样式之后，
  // 保证原样式表后出现、同优先级时按原页面口径生效；<html>/<body> 的原始属性也一并还原。
  const importedHead = scene.importedDoc?.headHtml
    ? `\n${scene.importedDoc.headHtml}\n`
    : '';
  const preludeTag = opts?.bridge ? `<script data-bc-import-prelude="1">${IMPORT_RUNTIME_PRELUDE}</script>\n` : '';
  const jsAssetMap = scene.importedDoc?.jsAssetMap;
  const assetRuntimeTag = jsAssetMap && Object.keys(jsAssetMap).length > 0 ? importAssetRuntimeScript(jsAssetMap) : '';
  const htmlAttrs = attrMapToString(scene.importedDoc?.htmlAttrs);
  const bodyAttrs = attrMapToString(scene.importedDoc?.bodyAttrs);
  const htmlLang = scene.importedDoc?.htmlAttrs?.lang || scene.importedDoc?.lang || 'zh-CN';
  const bridgeTag = opts?.bridge ? `\n<script data-bc-import-bridge="1">${IMPORT_BRIDGE_SCRIPT}</script>\n` : '';

  const html = `<!DOCTYPE html>
<html lang="${escAttr(htmlLang)}"${htmlAttrs}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${titleTag}
  ${descTag}${iconTag}${preludeTag}${assetRuntimeTag}${importedHead}${styleHtml}</head>
<body${bodyAttrs}>
${bodyInner}
${bridgeTag}</body>
</html>`;

  return { html: applyExportPostHooks(html), warnings: ctx.warnings, unclassified: ctx.unclassified };
}

// 测试钩子：E2E 探针直接调导出器验证产物（与 sceneStore 的 window.__sceneStore 同一套做法）
if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__bcExportHTML = exportHTML;
}
