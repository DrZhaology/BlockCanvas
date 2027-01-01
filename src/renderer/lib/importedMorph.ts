// ============================================================================
// BlockCanvas · 导入项目 iframe 的「原地增量更新」（v0.4.7 第 23 批）
// ----------------------------------------------------------------------------
// 用途：脚本关闭（sandbox 不给 allow-scripts，桥接脚本跑不了）时，父窗口通过 allow-same-origin
// 直接对 iframe 的 contentDocument 做 DOM 补丁：保持已有元素节点（滚动位置 / 事件监听 / 状态不丢），
// 只更新变化的属性/文本/结构；不重载整页。
// 脚本开启时由 iframe 内的桥接脚本做同样的事（见 exporter.ts 的 IMPORT_BRIDGE_SCRIPT），两边算法保持一致。
// ============================================================================
function keyOf(node: Node): string {
  if (node.nodeType === 1) {
    const el = node as Element;
    const id = el.getAttribute('data-bc-id');
    if (id) return `id:${id}`;
  }
  return '';
}

function syncAttrs(oldEl: Element, newEl: Element): void {
  for (let i = oldEl.attributes.length - 1; i >= 0; i--) {
    const a = oldEl.attributes[i];
    if (!newEl.hasAttribute(a.name)) oldEl.removeAttribute(a.name);
  }
  for (let i = 0; i < newEl.attributes.length; i++) {
    const a = newEl.attributes[i];
    if (oldEl.getAttribute(a.name) !== a.value) oldEl.setAttribute(a.name, a.value);
  }
}

function findMatch(oldKids: Node[], newKid: Node): Node | null {
  const key = keyOf(newKid);
  if (key) {
    for (const ok of oldKids) if (keyOf(ok) === key) return ok;
    return null;
  }
  for (const ok of oldKids) {
    if (keyOf(ok)) continue;
    if (ok.nodeType !== newKid.nodeType) continue;
    if (newKid.nodeType === 1) {
      const oe = ok as Element;
      const ne = newKid as Element;
      if (oe.tagName === ne.tagName && oe.outerHTML === ne.outerHTML) return ok;
    } else if (newKid.nodeType === 3 && (ok.textContent || '') === (newKid.textContent || '')) {
      return ok;
    }
  }
  return null;
}

function morphNode(ok: Node, nk: Node, doc: Document): void {
  if (ok.nodeType !== nk.nodeType || (ok.nodeType === 1 && (ok as Element).tagName !== (nk as Element).tagName)) {
    ok.parentNode?.replaceChild(doc.importNode(nk, true), ok);
    return;
  }
  if (ok.nodeType === 3) {
    if ((ok.textContent || '') !== (nk.textContent || '')) ok.textContent = nk.textContent;
    return;
  }
  if (ok.nodeType === 1) {
    syncAttrs(ok as Element, nk as Element);
    morphChildren(ok as Element, nk as Element, doc);
  }
}

function morphChildren(oldP: Element, newP: Element, doc: Document): void {
  const oldKids: Node[] = Array.from(oldP.childNodes);
  const newKids: Node[] = Array.from(newP.childNodes);
  let refNode: Node | null = null;
  for (let i = newKids.length - 1; i >= 0; i--) {
    const nk = newKids[i];
    const match = findMatch(oldKids, nk);
    if (match) {
      const idx = oldKids.indexOf(match);
      if (idx >= 0) oldKids.splice(idx, 1);
      morphNode(match, nk, doc);
      if (match.parentNode !== oldP || match.nextSibling !== refNode) oldP.insertBefore(match, refNode);
      refNode = match;
    } else {
      const clone = doc.importNode(nk, true);
      oldP.insertBefore(clone, refNode);
      refNode = clone;
    }
  }
  for (const k of oldKids) {
    if (k.parentNode === oldP) oldP.removeChild(k as ChildNode);
  }
}

/** 把新的整页 HTML 的内容增量同步进已有文档（只用于脚本关闭的导入 iframe） */
export function applyImportedPatch(doc: Document, html: string): boolean {
  try {
    const nd = new DOMParser().parseFromString(html, 'text/html');
    if (!nd || !nd.body || !doc.head || !doc.body) return false;
    const oldStyles = Array.from(doc.head.querySelectorAll('style'));
    const newStyles = Array.from(nd.head.querySelectorAll('style'));
    if (oldStyles.length !== newStyles.length) {
      for (const s of oldStyles) s.remove();
      for (const s of newStyles) doc.head.appendChild(doc.importNode(s, true));
    } else {
      for (let i = 0; i < newStyles.length; i++) {
        if (oldStyles[i].textContent !== newStyles[i].textContent) oldStyles[i].textContent = newStyles[i].textContent;
        const media = newStyles[i].getAttribute('media');
        if (media === null) oldStyles[i].removeAttribute('media'); else if (oldStyles[i].getAttribute('media') !== media) oldStyles[i].setAttribute('media', media);
      }
    }
    syncAttrs(doc.body, nd.body);
    morphChildren(doc.body, nd.body, doc);
    return true;
  } catch {
    return false;
  }
}
