// ============================================================================
// BlockCanvas · HTML 导入 · 原页面 CSS 规则匹配（v0.4.7 第 7 轮）
// ----------------------------------------------------------------------------
// 背景（用户反馈）：「导入的网页没有一个是有样式属性的，一个都没有。」
// 导入项目的原样式表是原样保留的（C 模式），大多数元素只有 class、没有行内 style ——
// 右侧「CSS 样式属性」按元素自己的 style 判断显不显示行，结果一条都不显示。
//
// 这里做两件事（只读、仅在导入时跑一次）：
//   1. 用构造式 CSSStyleSheet 解析内联后的各 <style>，收集「普通样式规则」的声明（只留面板认识的字段）；
//      @media / @container / @keyframes 不进来 —— 断点与动画交给原样式表自己生效，不把桌面值锁死。
//   2. 对每个可编辑元素用 el.matches(selector) 找命中规则，按「!important > 特异性 > 先后」算出
//      它的原页面样式（baseline），存到 SceneElement.importedStyle。
//
// importedStyle **只用于面板显示**（getEffectiveStyle 合并、PropertyRow 读值），导出器不读它 ——
// 原样式表照旧决定外观；用户在面板里改一个属性会写进 node.style（覆盖层），导出时按行内样式输出，
// 于是能盖过原 CSS，而未改的部分仍走原站样式，响应式/伪类/变量一点都不丢。
// ============================================================================
import { SCHEMA } from './propertySchema';
import { camelizeCssProp } from '@shared/inlineStyle';

export interface ImportedStyleDecl {
  key: string;
  value: string;
  important: boolean;
}
export interface ImportedStyleRule {
  selector: string;
  decls: ImportedStyleDecl[];
  order: number;
}

/** 面板会显示 / 编辑的字段：SCHEMA 的 key + 四向 sides + 边框长写 + background 别名 */
const PANEL_KEYS = new Set<string>();
for (const s of SCHEMA as Array<{ key?: string; sides?: Array<{ key?: string }> }>) {
  if (s.key) PANEL_KEYS.add(s.key);
  if (Array.isArray(s.sides)) for (const side of s.sides) if (side?.key) PANEL_KEYS.add(side.key);
}
for (const k of [
  'borderColor', 'borderStyle', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  'borderTopStyle', 'borderRightStyle', 'borderBottomStyle', 'borderLeftStyle', 'background',
  // 文字渐变配套（QuickHelper 识别文字渐变要靠这组字段；不在 SCHEMA 里但必须进基线）
  'backgroundImage', 'backgroundClip', 'WebkitBackgroundClip', 'WebkitTextFillColor'
]) PANEL_KEYS.add(k);

/** 从文档当前的 <style> 收集普通规则（@supports/@layer 里的也收；@media/@container/@keyframes 跳过） */
export function collectImportedStyleRules(doc: Document): ImportedStyleRule[] {
  const out: ImportedStyleRule[] = [];
  if (typeof CSSStyleSheet === 'undefined' || typeof doc.querySelectorAll !== 'function') return out;
  let order = 0;
  const addSheet = (cssText: string): void => {
    const text = String(cssText || '').trim();
    if (!text) return;
    let sheet: CSSStyleSheet;
    try {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(text);
    } catch { return; }
    const walk = (rules: CSSRuleList): void => {
      for (const rule of Array.from(rules)) {
        const r = rule as CSSStyleRule & { cssRules?: CSSRuleList };
        if (r.selectorText && r.style) {
          const decls: ImportedStyleDecl[] = [];
          for (let i = 0; i < r.style.length; i++) {
            const prop = r.style[i];
            const value = r.style.getPropertyValue(prop);
            if (!value) continue;
            const key = camelizeCssProp(prop);
            if (!PANEL_KEYS.has(key)) continue;
            decls.push({ key, value: value.trim(), important: r.style.getPropertyPriority(prop) === 'important' });
          }
          if (decls.length) out.push({ selector: r.selectorText, decls, order: order++ });
        } else if (r.cssRules) {
          const name = (r as unknown as { constructor?: { name?: string } }).constructor?.name || '';
          if (/Supports|Layer|Scope|StartingStyle/.test(name)) walk(r.cssRules);
        }
      }
    };
    walk(sheet.cssRules);
  };
  for (const s of Array.from(doc.querySelectorAll('style'))) addSheet(s.textContent || '');
  return out;
}

/** 把选择器列表按顶层逗号拆开（:is(.a, .b) / [data-x="a,b"] 里的逗号不算） */
export function splitSelectorList(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote = '';
  let paren = 0;
  let bracket = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < text.length) { cur += text[++i]; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(') paren += 1;
    else if (ch === ')' && paren > 0) paren -= 1;
    else if (ch === '[') bracket += 1;
    else if (ch === ']' && bracket > 0) bracket -= 1;
    if (ch === ',' && paren === 0 && bracket === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** 近似计算选择器特异性 [id, class/attr/pseudo-class, element/pseudo-element] */
export function selectorSpecificity(sel: string): [number, number, number] {
  let s = sel.replace(/:where\([^)]*\)/g, ' ');
  // :is / :not / :has 取参数里最高的（单层近似：把内容摊平后与自身合并计算）
  s = s.replace(/:(?:is|not|has|matches)\(([^()]*)\)/g, ' $1 ');
  s = s.replace(/::[a-z-]+(\([^)]*\))?/gi, ' ');
  const ids = (s.match(/#[\w-]+/g) || []).length;
  const classes = (s.match(/\.[\w-]+/g) || []).length;
  const attrs = (s.match(/\[[^\]]+\]/g) || []).length;
  const pseudoClasses = (s.match(/:[a-z-]+(?:\([^)]*\))?/gi) || []).length;
  const stripped = s
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/#[\w-]+/g, ' ')
    .replace(/\.[\w-]+/g, ' ')
    .replace(/::?[a-z-]+(?:\([^)]*\))?/gi, ' ');
  const elements = (stripped.match(/(?:^|[\s>+~])([a-z][\w-]*)/gi) || []).length;
  return [ids, classes + attrs + pseudoClasses, elements];
}

const DYNAMIC_PSEUDO = /:(?:hover|active|focus|focus-visible|focus-within|visited|target|checked|disabled|enabled|placeholder-shown|invalid|valid|required|optional|read-only|read-write|indeterminate|autofill|defined|link|any-link|user-invalid|user-valid)\b/i;

/** 只接受「静态」选择器：伪元素、交互/状态伪类不属于基础样式（它们仍由原 CSS 生效） */
export function isStaticSelector(sel: string): boolean {
  if (!sel) return false;
  if (/::/.test(sel)) return false;
  if (/:(?:before|after|first-line|first-letter|selection|placeholder|marker|backdrop)\b/i.test(sel)) return false;
  if (DYNAMIC_PSEUDO.test(sel)) return false;
  return true;
}

function cmpSpec(a: [number, number, number], b: [number, number, number]): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

/**
 * 算某个元素在「原页面样式表」里命中的声明（不含原行内 style —— 那部分由解析器放进 node.style）。
 * 只返回面板认识的字段，值保持 CSS 里写的原样（rem / var() / clamp() 等不落地成 px）。
 */
export function computeImportedBaseline(el: Element, rules: ImportedStyleRule[]): Record<string, string> {
  const best = new Map<string, { value: string; spec: [number, number, number]; order: number; important: boolean }>();
  for (const rule of rules) {
    let bestSpec: [number, number, number] | null = null;
    for (const sel of splitSelectorList(rule.selector)) {
      if (!isStaticSelector(sel)) continue;
      let ok = false;
      try { ok = el.matches(sel); } catch { ok = false; }
      if (!ok) continue;
      const sp = selectorSpecificity(sel);
      if (!bestSpec || cmpSpec(sp, bestSpec) > 0) bestSpec = sp;
    }
    if (!bestSpec) continue;
    for (const d of rule.decls) {
      const cur = best.get(d.key);
      let beats = false;
      if (!cur) beats = true;
      else if (d.important !== cur.important) beats = d.important;
      else {
        const c = cmpSpec(bestSpec, cur.spec);
        beats = c > 0 || (c === 0 && rule.order >= cur.order);
      }
      if (beats) best.set(d.key, { value: d.value, spec: bestSpec, order: rule.order, important: d.important });
    }
  }
  const out: Record<string, string> = {};
  for (const [k, v] of best) out[k] = v.value;
  return out;
}
