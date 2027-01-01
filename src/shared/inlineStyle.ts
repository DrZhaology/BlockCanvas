// ============================================================================
// BlockCanvas · 行内 style 解析（v0.4.7 第 7 轮，HTML 逆向导入用）
// ----------------------------------------------------------------------------
// 为什么要有这一份：导入器以前把原 style 属性整段塞进 attrs.rawStyle，元素自己的
// style 是 {} —— 画布能看，但右侧「CSS 样式属性」一条都不显示（用户反馈："导入的网页
// 没有一个是有样式属性的，一个都没有"）。
//
// 现在：把 style="…" 解析成场景模型的 ElementStyle（camelCase），并把面板/导出认识
// 的简写（padding / margin / border / border-radius / background 纯色）展开成模型字段；
// 模型表达不了的（!important、复杂 background 简写、font 简写、椭圆圆角…）留在 rest，
// 由导入器继续放进 attrs.rawStyle 原样输出。
//
// 纯函数、零依赖：Node 单测（tests/unit/inline-style.test.mjs）直接 import。
// ============================================================================

export interface ParsedInlineStyle {
  /** camelCase → 值；面板认识的在 SCHEMA 里能显示、可编辑 */
  style: Record<string, string>;
  /** 无法安全解析的声明，按 "prop: value" 原样保留（由调用方放回 rawStyle） */
  rest: string;
}

/** 按顶层分号拆声明：引号、括号（url(...)、rgb(...)、calc(...)）里的分号不算 */
export function splitCssDeclarations(raw: string): string[] {
  const text = String(raw || '');
  const out: string[] = [];
  let cur = '';
  let quote = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < text.length) { cur += text[++i]; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
    if (ch === ';' && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** 按顶层空白拆值（calc(100% - 10px) 是一个 token） */
export function splitCssValueTokens(value: string): string[] {
  const text = String(value || '');
  const out: string[] = [];
  let cur = '';
  let quote = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < text.length) { cur += text[++i]; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
    if (/\s/.test(ch) && depth === 0) {
      if (cur) { out.push(cur); cur = ''; }
      continue;
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/** 'background-color' → 'backgroundColor'；'-webkit-text-fill-color' → 'WebkitTextFillColor'；'--x' 原样 */
export function camelizeCssProp(prop: string): string {
  const p = String(prop || '').trim();
  if (!p) return '';
  if (p.startsWith('--')) return p;
  const parts = p.toLowerCase().split('-').filter(Boolean);
  if (parts.length === 0) return '';
  let first = parts[0];
  if (p.startsWith('-')) first = first.charAt(0).toUpperCase() + first.slice(1);
  return parts.map((seg, i) => (i === 0 ? first : seg.charAt(0).toUpperCase() + seg.slice(1))).join('');
}

/** 1~4 个值 → 上/右/下/左；不是 1~4 个返回 null */
function expandFour(tokens: string[]): [string, string, string, string] | null {
  if (tokens.length === 1) return [tokens[0], tokens[0], tokens[0], tokens[0]];
  if (tokens.length === 2) return [tokens[0], tokens[1], tokens[0], tokens[1]];
  if (tokens.length === 3) return [tokens[0], tokens[1], tokens[2], tokens[1]];
  if (tokens.length === 4) return [tokens[0], tokens[1], tokens[2], tokens[3]];
  return null;
}

const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;
const BORDER_STYLES = new Set(['none', 'hidden', 'dotted', 'dashed', 'solid', 'double', 'groove', 'ridge', 'inset', 'outset']);
const BORDER_WIDTH_RE = /^(?:thin|medium|thick|0|[\d.]+(?:[a-z%]+)?)$/i;

/** border 简写 → { width?, style?, color? }；认不出来返回 null（原样进 rest） */
export function parseBorderShorthand(value: string): { width?: string; style?: string; color?: string } | null {
  const tokens = splitCssValueTokens(value);
  if (tokens.length === 0) return null;
  const out: { width?: string; style?: string; color?: string } = {};
  const rest: string[] = [];
  for (const t of tokens) {
    const lower = t.toLowerCase();
    if (!out.style && BORDER_STYLES.has(lower)) { out.style = lower; continue; }
    if (!out.width && BORDER_WIDTH_RE.test(t)) { out.width = t; continue; }
    rest.push(t);
  }
  if (rest.length === 1) out.color = rest[0];
  else if (rest.length > 1) return null;
  if (!out.width && !out.style && !out.color) return null;
  return out;
}

function isPureBackgroundColor(value: string): boolean {
  const tokens = splitCssValueTokens(value);
  if (tokens.length !== 1) return false;
  const v = tokens[0];
  if (/\s/.test(v) || /url\(|gradient\(|image-set\(/i.test(v)) return false;
  // 颜色：十六进制 / 颜色函数 / CSS 变量 / 颜色关键字
  return /^(#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|var)\(.*\)|[a-zA-Z]+)$/i.test(v);
}

/**
 * 把一段 style 属性文本解析成场景模型。
 *  - 认得的属性 → style（camelCase）；padding / margin / border-radius / border 等简写按面板口径展开；
 *  - 带 !important 的声明、模型不认识的简写 → rest（原样保留，保证导出优先级/保真）；
 *  - 重复声明后者覆盖前者（CSS 语义）。
 */
export function parseInlineStyleToScene(raw: string): ParsedInlineStyle {
  const style: Record<string, string> = {};
  const restParts: string[] = [];
  const put = (key: string, value: string | undefined) => {
    if (!key || value == null || !String(value).trim()) return;
    style[key] = String(value).trim();
  };
  for (const decl of splitCssDeclarations(raw)) {
    // 找第一个顶层冒号（自定义属性/值里的冒号在引号或括号里）
    let colon = -1;
    let quote = '';
    let depth = 0;
    for (let i = 0; i < decl.length; i++) {
      const ch = decl[i];
      if (quote) {
        if (ch === '\\') { i++; continue; }
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '(') depth += 1;
      else if (ch === ')' && depth > 0) depth -= 1;
      else if (ch === ':' && depth === 0) { colon = i; break; }
    }
    if (colon <= 0) { restParts.push(decl); continue; }
    const prop = decl.slice(0, colon).trim();
    const value = decl.slice(colon + 1).trim();
    if (!prop || !value) { restParts.push(decl); continue; }
    // !important：模型里每个值都不带优先级 → 整条进 rawStyle，保持原优先级
    if (/!\s*important\s*$/i.test(value)) { restParts.push(decl); continue; }
    const lower = prop.toLowerCase();
    let handled = true;

    if (lower === 'padding' || lower === 'margin') {
      const four = expandFour(splitCssValueTokens(value));
      const cap = lower === 'padding' ? 'padding' : 'margin';
      if (four) four.forEach((v, i) => put(cap + SIDES[i], v));
      else handled = false;
    } else if (lower === 'border-radius') {
      // 椭圆圆角（含 /）模型表达不了 → 原样保留
      if (value.includes('/')) handled = false;
      else {
        const four = expandFour(splitCssValueTokens(value));
        if (four) {
          ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius']
            .forEach((k, i) => put(k, four[i]));
        } else handled = false;
      }
    } else if (lower === 'border') {
      const b = parseBorderShorthand(value);
      if (!b) handled = false;
      else {
        for (const side of SIDES) {
          if (b.width) put('border' + side + 'Width', b.width);
          if (b.style) put('border' + side + 'Style', b.style);
          if (b.color) put('border' + side + 'Color', b.color);
        }
        if (b.width) put('borderWidth', b.width);
        if (b.style) put('borderStyle', b.style);
        if (b.color) put('borderColor', b.color);
      }
    } else if (/^border-(top|right|bottom|left)$/.test(lower)) {
      const side = lower.slice('border-'.length);
      const cap = side.charAt(0).toUpperCase() + side.slice(1);
      const b = parseBorderShorthand(value);
      if (!b) handled = false;
      else {
        if (b.width) put('border' + cap + 'Width', b.width);
        if (b.style) put('border' + cap + 'Style', b.style);
        if (b.color) put('border' + cap + 'Color', b.color);
      }
    } else if (lower === 'border-width' || lower === 'border-style' || lower === 'border-color') {
      const four = expandFour(splitCssValueTokens(value));
      if (!four) handled = false;
      else {
        const cap = lower === 'border-width' ? 'Width' : lower === 'border-style' ? 'Style' : 'Color';
        four.forEach((v, i) => put('border' + SIDES[i] + cap, v));
        if (four.every((v) => v === four[0])) {
          if (cap === 'Width') put('borderWidth', value);
          else if (cap === 'Style') put('borderStyle', value);
          else put('borderColor', value);
        }
      }
    } else if (lower === 'background') {
      // 只把「纯颜色」的 background 简写收敛到 backgroundColor；带图/渐变/定位的整条留给原样输出
      if (isPureBackgroundColor(value)) put('backgroundColor', value);
      else handled = false;
    } else if (lower === 'font') {
      // font 简写包含字号/行高/字族等多值语法，面板没有对应行 → 原样保留
      handled = false;
    } else {
      const camel = camelizeCssProp(lower);
      if (!camel) handled = false;
      else put(camel, value);
    }
    if (!handled) restParts.push(decl);
  }
  return { style, rest: restParts.join('; ') };
}
