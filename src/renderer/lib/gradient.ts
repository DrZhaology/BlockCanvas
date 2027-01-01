// BlockCanvas · 渐变内核（背景渐变 / 文字渐变共用）
// 设计目标：
//  1. 结构化模型（类型 / 角度 / 色标），供可视化编辑器（PowerPoint 风格）双向绑定；
//  2. 与原生 CSS 字符串 **无损互转** —— 模板里手写的 linear-gradient(...) 能完美导入，
//     编辑后再原样写回 background-image；
//  3. 容错解析：方向关键字(to right)、单位省略、色标缺位置、rgba/英文色名、
//     逗号嵌套（rgba(0,0,0,.5)）都要能正确切分。

export interface GradientStop {
  /** 任意合法 CSS 颜色（hex / rgb / rgba / 英文色名） */
  color: string;
  /** 位置百分比 0~100 */
  pos: number;
}

/** 径向渐变的"扩散范围"（原生 CSS radial-gradient 支持的尺寸关键字） */
export type RadialExtent = 'farthest-corner' | 'closest-side' | 'farthest-side' | 'closest-corner';

export interface GradientSpec {
  type: 'linear' | 'radial' | 'conic';
  /** 线性渐变角度（deg）。CSS 语义：0deg = 向上，90deg = 向右，180deg = 向下 */
  angle: number;
  /** 径向渐变的形状（原生 CSS 只有 circle / ellipse 两种形状） */
  shape: 'circle' | 'ellipse';
  /** 径向渐变扩散到多大（原生 CSS 的尺寸关键字；缺省 = farthest-corner） */
  radialExtent?: RadialExtent;
  /** 径向渐变中心位置（原生 CSS 的 at 位置；缺省 = center） */
  radialPos?: string;
  /** 非标准径向头部（带具体尺寸 / 颜色插值等）原样保留，编辑色标时不丢语法 */
  rawHead?: string;
  /** 线性渐变插值色彩空间（in oklab 等，原样保留） */
  interpolation?: string;
  stops: GradientStop[];
}

/** 合法的径向中心位置（供 UI 下拉与解析校验） */
export const RADIAL_POSITIONS = [
  'center', 'top', 'bottom', 'left', 'right',
  'top left', 'top right', 'bottom left', 'bottom right'
] as const;

/** 合法的径向扩散范围（人话说明供 UI 提示） */
export const RADIAL_EXTENTS: { id: RadialExtent; label: string; hint: string }[] = [
  { id: 'farthest-corner', label: '最远角', hint: '扩散到最远的角（默认，铺满整个盒子）' },
  { id: 'farthest-side', label: '最远边', hint: '扩散到最远的边' },
  { id: 'closest-side', label: '最近边', hint: '扩散到最近的边（适合做小圆光晕）' },
  { id: 'closest-corner', label: '最近角', hint: '扩散到最近的角' }
];

/** 判断一段 CSS 值是否为渐变 */
export function isGradient(v: string | undefined | null): boolean {
  if (!v) return false;
  return /(?:^|[^-])(?:repeating-)?(?:linear|radial|conic)-gradient\s*\(/i.test(v);
}

/** 方向关键字 → 角度（CSS 渐变角度：0deg 指向上，顺时针增加） */
const DIR_TO_ANGLE: Record<string, number> = {
  'to top': 0,
  'to right': 90,
  'to bottom': 180,
  'to left': 270,
  'to top right': 45,
  'to right top': 45,
  'to bottom right': 135,
  'to right bottom': 135,
  'to bottom left': 225,
  'to left bottom': 225,
  'to top left': 315,
  'to left top': 315
};

/** 角度 → 人话方向说明（供 UI 提示） */
export function angleHint(deg: number): string {
  const d = ((deg % 360) + 360) % 360;
  if (d === 0) return '向上 (↑)';
  if (d === 90) return '向右 (→)';
  if (d === 180) return '向下 (↓)';
  if (d === 270) return '向左 (←)';
  if (d < 90) return '右上 ↗';
  if (d < 180) return '右下 ↘';
  if (d < 270) return '左下 ↙';
  return '左上 ↖';
}

/** 按顶层逗号切分（忽略括号内的逗号，如 rgba(0, 0, 0, .5)） */
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** v0.4.7 第 23 批收尾：把多背景（逗号分隔的层）按顶层逗号拆开；单层返回 [原值] */
export function splitBackgroundLayers(value: string | undefined | null): string[] {
  const s = String(value ?? '').trim();
  if (!s) return [];
  const parts = splitTopLevel(s.replace(/!\s*important\s*$/i, '').trim());
  return parts.length > 0 ? parts : [s];
}

const COLOR_LIKE = /^(#[0-9a-f]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|var)\(|transparent$|currentcolor$|[a-z]+$)/i;

/** 解析单个色标 "rgba(0,0,0,.5) 30%" / "#fff" / "red 0%" */
function parseStop(raw: string, angleUnits = false): GradientStop | null {
  const t = raw.trim();
  if (!t) return null;
  // 末尾百分比（允许 0、0.5、30.5%）
  const m = t.match(/\s+(-?[\d.]+)(%|deg|rad|grad|turn)?\s*$/i);
  if (m) {
    const before = t.slice(0, m.index).trim();
    if (before && COLOR_LIKE.test(before)) {
      let pos = parseFloat(m[1]);
      const unit = (m[2] || '').toLowerCase();
      if (angleUnits && unit && unit !== '%') {
        const deg = angleToDeg(m[1], unit);
        if (deg != null) pos = (deg / 360) * 100;
      }
      return { color: before, pos: clampNum(pos, 0, 100) };
    }
  }
  if (COLOR_LIKE.test(t)) return { color: t, pos: NaN };
  return null;
}

function clampNum(v: number, lo: number, hi: number): number {
  if (Number.isNaN(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

/** 解析 CSS 渐变字符串 → 结构化模型；非渐变或无法解析时返回 null */
/** 角度单位 → 度（deg / rad / grad / turn） */
function angleToDeg(num: string, unit: string | undefined): number | null {
  const n = parseFloat(num);
  if (!Number.isFinite(n)) return null;
  const u = (unit || 'deg').toLowerCase();
  if (u === 'deg') return n;
  if (u === 'rad') return (n * 180) / Math.PI;
  if (u === 'grad') return n * 0.9;
  if (u === 'turn') return n * 360;
  return null;
}

const LEGACY_DIR: Record<string, number> = { top: 180, bottom: 0, left: 90, right: 270, 'top left': 135, 'left top': 135, 'top right': 225, 'right top': 225, 'bottom left': 45, 'left bottom': 45, 'bottom right': 315, 'right bottom': 315 };

export function parseGradient(input: string | undefined | null): GradientSpec | null {
  if (!input) return null;
  let s = String(input).trim().replace(/!\s*important\s*$/i, '').trim();
  // 1) 一次只解析单个渐变层（多背景层 / 多个渐变并排 → 返回 null，由调用方按纯文本只读保留，避免编辑时丢层）
  const legacy = /^-(?:webkit|moz|o)-(linear|radial|conic)-gradient\s*\(([\s\S]*)\)\s*$/i.exec(s);
  if (legacy) s = `${legacy[1]}-gradient(${legacy[2]})`;
  const m = s.match(/^((?:repeating-)?(?:linear|radial|conic)-gradient)\s*\(([\s\S]*)\)\s*$/i);
  if (!m) return null;
  const fnName = m[1].toLowerCase();
  const kind = fnName.includes('linear') ? 'linear' : fnName.includes('radial') ? 'radial' : 'conic';
  const body = m[2];
  const parts = splitTopLevel(body);
  if (parts.length < 2) return null;

  const spec: GradientSpec = { type: kind, angle: 180, shape: 'circle', stops: [] };
  if (kind === 'conic') spec.angle = 0;
  let rest = parts;

  if (kind === 'linear') {
    spec.type = 'linear';
    const head = parts[0].trim();
    const isLegacy = /^-(?:webkit|moz|o)-linear-gradient/i.test(String(input).trim());
    // `to right` / `to top right in oklab`
    const toM = head.match(/^to\s+([a-z\s]+?)(?:\s+in\s+([\w-]+))?$/i);
    const angM = head.match(/^(-?[\d.]+)\s*(deg|rad|grad|turn)?\s*(?:\s+in\s+([\w-]+))?$/i);
    if (isLegacy && /^(top|bottom|left|right|top left|left top|top right|right top|bottom left|left bottom|bottom right|right bottom)$/i.test(head)) {
      spec.angle = LEGACY_DIR[head.toLowerCase()] ?? 180;
      rest = parts.slice(1);
    } else if (toM) {
      const key = `to ${toM[1].replace(/\s+/g, ' ').trim().toLowerCase()}`;
      spec.angle = DIR_TO_ANGLE[key] ?? 180;
      if (toM[2]) spec.interpolation = `in ${toM[2]}`;
      rest = parts.slice(1);
    } else if (angM && !Number.isNaN(Number(angM[1]))) {
      const deg = angleToDeg(angM[1], angM[2]);
      if (deg != null) spec.angle = ((deg % 360) + 360) % 360;
      if (angM[3]) spec.interpolation = `in ${angM[3]}`;
      rest = parts.slice(1);
    } else {
      spec.angle = 180;
    }
  } else if (kind === 'conic') {
    spec.type = 'conic';
    const head = parts[0].trim();
    const looksHead = /^(?:from\b|at\b|in\b|[-+]?[\d.]+(?:deg|rad|grad|turn)\b)/i.test(head) || /\b(?:from|at)\b/i.test(head);
    if (looksHead) {
      let restHead = head;
      const im = /\s+in\s+([\w-]+)\s*$/i.exec(restHead);
      if (im) { spec.interpolation = `in ${im[1]}`; restHead = restHead.slice(0, im.index).trim(); }
      const atIdx = restHead.search(/\bat\s+/i);
      if (atIdx >= 0) { spec.radialPos = restHead.slice(atIdx + 3).trim(); restHead = restHead.slice(0, atIdx).trim(); }
      const fromM = /^from\s+(-?[\d.]+)\s*(deg|rad|grad|turn)?/i.exec(restHead);
      if (fromM) {
        const deg = angleToDeg(fromM[1], fromM[2]);
        if (deg != null) spec.angle = ((deg % 360) + 360) % 360;
        restHead = restHead.slice(fromM[0].length).trim();
      }
      rest = parts.slice(1);
    }
  } else {
    spec.type = 'radial';
    const head = parts[0].trim();
    // 头部形如：`circle` / `circle farthest-corner` / `ellipse at top left` / `farthest-side at 30% 70%` / `circle 80px at center` …
    const looksHead = /^(?:(?:circle|ellipse)\b|(?:closest|farthest)-(?:side|corner)\b|at\s+|(?:\d*\.?\d+(?:px|%|em|rem|vw|vh|ch|ex|cm|mm|in|pt|pc|r?em)?\s+){1,2})/i.test(head)
      || /\bat\s+/i.test(head);
    if (looksHead) {
      const atIdx = head.search(/\bat\s+/i);
      const beforeAt = (atIdx >= 0 ? head.slice(0, atIdx) : head).trim();
      let posText = atIdx >= 0 ? head.slice(atIdx).replace(/^at\s+/i, '').trim() : '';
      posText = posText.replace(/\s+in\s+[\w-]+$/i, '').trim();
      // 去掉 beforeAt 里的颜色插值（`circle in oklab`）
      const interp = /(?:^|\s)(in\s+[\w-]+)$/i.exec(beforeAt)?.[1];
      const shapePart = beforeAt.replace(/\s+in\s+[\w-]+$/i, '').trim();
      const shapeM = shapePart.match(/^(circle|ellipse)?\s*(closest-side|closest-corner|farthest-side|farthest-corner)?/i);
      const shape = shapeM?.[1]?.toLowerCase();
      const ext = shapeM?.[2]?.toLowerCase();
      const extra = shapePart.slice(shapeM?.[0]?.length ?? 0).trim();
      if (shape === 'ellipse' || shape === 'circle') spec.shape = shape;
      if (ext) spec.radialExtent = ext as RadialExtent;
      if (posText) spec.radialPos = posText.toLowerCase();
      if (interp) spec.interpolation = interp.toLowerCase();
      // 带具体尺寸（`80px` / `50% 80%`）或无法完整结构化表示 → 头部原文保留，保证不改坏
      if (extra) {
        const sizeLike = extra.replace(/\s+in\s+[\w-]+$/i, '').trim();
        if (sizeLike) spec.rawHead = `${shapePart}${posText ? ` at ${posText}` : ''}`;
      }
      rest = parts.slice(1);
    }
  }

  const stops: GradientStop[] = [];
  for (const p of rest) {
    // 颜色提示（color hint，如 `#fff, 30%, #000` 中的 30%）跳过，不硬塞成色标
    if (/^-?[\d.]+%$/.test(p.trim())) continue;
    const st = parseStop(p, kind === 'conic');
    if (st) stops.push(st);
  }
  if (stops.length < 2) return null;

  // 缺位置的色标按均匀分布补全（保留已有位置，仅填补 NaN）
  const missing = stops.filter((s) => Number.isNaN(s.pos));
  if (missing.length > 0) {
    const n = stops.length;
    stops.forEach((s, i) => {
      if (Number.isNaN(s.pos)) s.pos = n === 1 ? 0 : Math.round((i / (n - 1)) * 100);
    });
  }
  // 位置单调递增修正（保证可读、可视）
  for (let i = 1; i < stops.length; i += 1) {
    if (stops[i].pos < stops[i - 1].pos) stops[i].pos = stops[i - 1].pos;
  }
  spec.stops = stops;
  return spec;
}

/** 结构化模型 → CSS 字符串 */
export function serializeGradient(spec: GradientSpec): string {
  const stops = [...spec.stops].sort((a, b) => a.pos - b.pos);
  const body = stops.map((s) => `${s.color} ${round2(s.pos)}%`).join(', ');
  if (spec.type === 'radial') {
    if (spec.rawHead) {
      return `radial-gradient(${spec.rawHead}${spec.interpolation ? ` ${spec.interpolation}` : ''}, ${body})`;
    }
    // 形状 + 扩散范围 + 中心位置：范围缺省（farthest-corner）时省略，保持字符串干净
    const head: string[] = [spec.shape];
    if (spec.radialExtent && spec.radialExtent !== 'farthest-corner') head.push(spec.radialExtent);
    head.push('at', spec.radialPos && spec.radialPos.trim() ? spec.radialPos.trim() : 'center');
    return `radial-gradient(${head.join(' ')}${spec.interpolation ? ` ${spec.interpolation}` : ''}, ${body})`;
  }
  if (spec.type === 'conic') {
    const pos = spec.radialPos && spec.radialPos.trim() ? spec.radialPos.trim() : 'center';
    return `conic-gradient(from ${round2(spec.angle)}deg at ${pos}${spec.interpolation ? ` ${spec.interpolation}` : ''}, ${body})`;
  }
  return `linear-gradient(${round2(spec.angle)}deg${spec.interpolation ? ` ${spec.interpolation}` : ''}, ${body})`;
}

function round2(n: number): number {
  return Math.round(n * 10) / 10;
}

/** 缺省渐变（新建渐变时的初值） */
export function defaultGradient(): GradientSpec {
  return {
    type: 'linear',
    angle: 135,
    shape: 'circle',
    stops: [
      { color: '#667eea', pos: 0 },
      { color: '#764ba2', pos: 100 }
    ]
  };
}

// ============ 预制渐变（PowerPoint 风格的常用好看配色） ============
export interface GradientPreset {
  name: string;
  /** 直接可用的 CSS 值 */
  css: string;
  /** 归类：暖色 / 冷色 / 中性 / 高级 / 径向扩散（多形状）/ 多色标 */
  group: '暖色系' | '冷色系' | '自然系' | '高级感' | '径向扩散' | '多色标';
}

export const GRADIENT_PRESETS: GradientPreset[] = [
  // —— 暖色系 ——
  { name: '晨曦暖阳', group: '暖色系', css: 'linear-gradient(135deg, #ff9a9e 0%, #fecfef 100%)' },
  { name: '珊瑚海岸', group: '暖色系', css: 'linear-gradient(135deg, #ff7e5f 0%, #feb47b 100%)' },
  { name: '蜜桃气泡', group: '暖色系', css: 'linear-gradient(135deg, #ffecd2 0%, #fcb69f 100%)' },
  { name: '落日熔金', group: '暖色系', css: 'linear-gradient(135deg, #f7971e 0%, #ffd200 100%)' },
  { name: '烈焰橙红', group: '暖色系', css: 'linear-gradient(135deg, #f12711 0%, #f5af19 100%)' },
  { name: '玫瑰金', group: '暖色系', css: 'linear-gradient(135deg, #ffafbd 0%, #ffc3a0 100%)' },
  { name: '焦糖暖棕', group: '暖色系', css: 'linear-gradient(135deg, #c79081 0%, #dfa579 100%)' },
  { name: '日出三重奏', group: '暖色系', css: 'linear-gradient(135deg, #ff512f 0%, #f09819 50%, #ffd200 100%)' },
  { name: '玫瑰晚霞', group: '暖色系', css: 'linear-gradient(120deg, #f093fb 0%, #f5576c 50%, #f7b733 100%)' },

  // —— 冷色系 ——
  { name: '极光紫', group: '冷色系', css: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' },
  { name: '深海蓝调', group: '冷色系', css: 'linear-gradient(135deg, #2193b0 0%, #6dd5ed 100%)' },
  { name: '蔚蓝天空', group: '冷色系', css: 'linear-gradient(135deg, #56ccf2 0%, #2f80ed 100%)' },
  { name: '星尘紫', group: '冷色系', css: 'linear-gradient(135deg, #8e2de2 0%, #4a00e0 100%)' },
  { name: '紫罗兰', group: '冷色系', css: 'linear-gradient(135deg, #7f00ff 0%, #e100ff 100%)' },
  { name: '薰衣草', group: '冷色系', css: 'linear-gradient(135deg, #a18cd1 0%, #fbc2eb 100%)' },
  { name: '蓝莓慕斯', group: '冷色系', css: 'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)' },
  { name: '极夜蓝紫', group: '冷色系', css: 'linear-gradient(120deg, #141e30 0%, #243b55 50%, #4b6cb7 100%)' },
  { name: '赛博霓虹', group: '冷色系', css: 'linear-gradient(135deg, #00f5a0 0%, #00d9f5 50%, #7f00ff 100%)' },

  // —— 自然系 ——
  { name: '薄荷青柠', group: '自然系', css: 'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)' },
  { name: '翡翠湖', group: '自然系', css: 'linear-gradient(135deg, #02aab0 0%, #00cdac 100%)' },
  { name: '森林晨雾', group: '自然系', css: 'linear-gradient(135deg, #134e5e 0%, #71b280 100%)' },
  { name: '柠檬青', group: '自然系', css: 'linear-gradient(135deg, #a8ff78 0%, #78ffd6 100%)' },
  { name: '青柠苏打', group: '自然系', css: 'linear-gradient(135deg, #00c6ff 0%, #0072ff 100%)' },
  { name: '青草三色', group: '自然系', css: 'linear-gradient(120deg, #f7f779 0%, #86e57a 50%, #12b0a0 100%)' },
  { name: '春日原野', group: '自然系', css: 'linear-gradient(135deg, #d4fc79 0%, #96e6a1 50%, #4facfe 100%)' },

  // —— 高级感 ——
  { name: '午夜星河', group: '高级感', css: 'linear-gradient(135deg, #0f2027 0%, #203a43 50%, #2c5364 100%)' },
  { name: '商务深蓝', group: '高级感', css: 'linear-gradient(135deg, #1e3c72 0%, #2a5298 100%)' },
  { name: '石墨灰', group: '高级感', css: 'linear-gradient(135deg, #485563 0%, #29323c 100%)' },
  { name: '黑金暗夜', group: '高级感', css: 'linear-gradient(135deg, #232526 0%, #414345 100%)' },
  { name: '静谧蓝绿', group: '高级感', css: 'linear-gradient(135deg, #e0eafc 0%, #cfdef3 100%)' },
  { name: '银灰渐变', group: '高级感', css: 'linear-gradient(135deg, #bdc3c7 0%, #2c3e50 100%)' },
  { name: '玫瑰星云', group: '高级感', css: 'linear-gradient(135deg, #ee9ca7 0%, #ffdde1 100%)' },
  { name: '香槟金属', group: '高级感', css: 'linear-gradient(120deg, #b9936c 0%, #dac292 50%, #f2e6d9 100%)' },
  { name: '暗夜金线', group: '高级感', css: 'linear-gradient(135deg, #1a1a1a 0%, #3d2b1f 50%, #c9a227 100%)' },

  // —— 径向扩散（不同形状 / 扩散范围 / 中心位置；原生 CSS radial-gradient 支持） ——
  { name: '中心光晕', group: '径向扩散', css: 'radial-gradient(circle farthest-corner at center, #ffffff 0%, #667eea 60%, #2b2b6b 100%)' },
  { name: '小圆高光', group: '径向扩散', css: 'radial-gradient(circle closest-side at center, #ffffff 0%, #ffd200 40%, #f7971e 100%)' },
  { name: '左上角光', group: '径向扩散', css: 'radial-gradient(circle farthest-side at top left, #fff1eb 0%, #ff9a9e 60%, #f5576c 100%)' },
  { name: '右下角暖', group: '径向扩散', css: 'radial-gradient(ellipse farthest-corner at bottom right, #fffbd5 0%, #fcb69f 55%, #ff7e5f 100%)' },
  { name: '聚光灯', group: '径向扩散', css: 'radial-gradient(circle closest-side at 30% 25%, #ffffff 0%, #7f7fd5 45%, #141e30 100%)' },
  { name: '柔焦椭圆', group: '径向扩散', css: 'radial-gradient(ellipse closest-side at center, #d9f9ff 0%, #56ccf2 50%, #2f80ed 100%)' },
  { name: '霓虹环心', group: '径向扩散', css: 'radial-gradient(circle farthest-side at center, #00f5a0 0%, #00d9f5 45%, #141e30 100%)' },
  { name: '右下光斑', group: '径向扩散', css: 'radial-gradient(circle closest-corner at bottom right, #ffecd2 0%, #fcb69f 50%, #c79081 100%)' },

  // —— 多色标（3~5 个色标，做彩虹 / 层次过渡） ——
  { name: '彩虹光谱', group: '多色标', css: 'linear-gradient(90deg, #ff0000 0%, #ff8c00 17%, #ffd700 33%, #43e97b 50%, #00c6ff 67%, #667eea 83%, #8e2de2 100%)' },
  { name: '青蓝紫', group: '多色标', css: 'linear-gradient(135deg, #43e97b 0%, #38f9d7 33%, #4facfe 66%, #667eea 100%)' },
  { name: '日落四重奏', group: '多色标', css: 'linear-gradient(120deg, #ffd200 0%, #f7971e 33%, #ff512f 66%, #8e2de2 100%)' },
  { name: '糖果条', group: '多色标', css: 'linear-gradient(135deg, #ff9a9e 0%, #fecfef 25%, #a18cd1 50%, #fbc2eb 75%, #4facfe 100%)' },
  { name: '深空五点', group: '多色标', css: 'linear-gradient(135deg, #0f2027 0%, #203a43 25%, #2c5364 50%, #4b6cb7 75%, #8e2de2 100%)' },
  { name: '金属拉丝', group: '多色标', css: 'linear-gradient(90deg, #232526 0%, #414345 20%, #bdc3c7 40%, #414345 60%, #bdc3c7 80%, #232526 100%)' },
  { name: '柔和三层', group: '多色标', css: 'linear-gradient(135deg, #e0eafc 0%, #cfdef3 50%, #a1c4fd 100%)' }
];

export const GRADIENT_PRESET_GROUPS: GradientPreset['group'][] =
  ['暖色系', '冷色系', '自然系', '高级感', '径向扩散', '多色标'];

/** 文字渐变所需的配套属性（CSS 上用多个属性协作才能把渐变"填"进文字里） */
export const TEXT_GRADIENT_KEYS = ['backgroundImage', 'backgroundClip', 'WebkitBackgroundClip', 'WebkitTextFillColor'];

/** 一键生成"文字渐变"样式补丁 */
export function textGradientPatch(css: string): Record<string, string> {
  return {
    backgroundImage: css,
    backgroundClip: 'text',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent'
  };
}
