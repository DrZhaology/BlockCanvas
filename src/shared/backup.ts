// ============================================================================
// BlockCanvas · 整站备份 `.bcbak` 的共用逻辑（v0.4.7 第 7 批）
// ----------------------------------------------------------------------------
// 一个 `.bcbak` 就是 ZIP 容器，里面装的是"可迁移的用户数据"（不是整个运行目录）：
//
//   manifest.json            必须是第一个条目，只读它就能在导入前预览
//   projects/<工程名>.bcproj  桌面端原样拷贝（素材已经在容器里，sha1 命名去重）
//   projects/<工程名>.json    网页端没有 .bcproj：场景 + meta 直接存 JSON（无素材二进制）
//   snapshots/<工程>/<时间>.json  历史快照（可选；{ timestamp, scene }）
//   config/app.json          应用配置（两端各自的 app config）
//   config/preferences.json  界面偏好（localStorage 里全部 bc-* 键值）
//   assets/<文件名>           全局素材库（网页端 assets store；桌面端是 cache/assets）
//
// 为什么要"共用一份逻辑"：用户要求网页版导出的备份能拖进桌面版恢复，反之亦然。
// 所以清单形状、冲突策略、命名规则必须一模一样 —— 这些纯函数放在 shared，
// 两端的 IO（桌面写磁盘 / 网页下载 Blob）各自实现。
//
// 一条必须守住的约束：**未知条目原样保留、不静默丢弃**。老版本程序导入新备份时，
// 不认识的 section 只跳过（并在结果里报出来），不能因为"看不懂"就整包失败。
//
// 完整性：v1 不写逐条 sha1 —— ZIP 自带 CRC32，两端读侧都会校验（坏一条只跳过那条）；
// 工程本身再有 readProject 的 schema 校验兜底。manifest 里 checksums 字段留给将来。
// ============================================================================

export const BACKUP_FORMAT = 'BlockCanvas-Backup';
/** 只增不减：1 = 本批；将来加"主题包 / 扩展"再升，读侧做迁移 */
export const BACKUP_SCHEMA_VERSION = 1;
export const BACKUP_EXT = '.bcbak';

export const M_MANIFEST = 'manifest.json';
export const D_PROJECTS = 'projects/';
export const D_SNAPSHOTS = 'snapshots/';
export const D_CONFIG = 'config/';
export const D_ASSETS = 'assets/';
export const D_SESSION = 'session/';
export const F_APP_CONFIG = 'config/app.json';
export const F_PREFERENCES = 'config/preferences.json';
/**
 * 会话（打开着哪些标签、哪些是未保存草稿）。
 *
 * 为什么单独一条而不塞进 config/：它的形状与 `data/session.json` 完全一样，
 * 导入时原样写回就能让"整站备份"真的恢复成导出那一刻的样子 —— 用户报过
 * 「备份导回来，工程都在，但当时开着的标签一个都没了」。
 */
export const F_SESSION = 'session.json';

/** 界面偏好统一前缀（localStorage 里所有 bc-* 都进备份） */
export const PREF_PREFIX = 'bc-';

/** 备份来自哪种宿主 */
export type BackupHost = 'electron' | 'web';

/** 导入同名工程时的处理方式 */
export type ImportMode = 'overwrite' | 'skip' | 'keep';

export interface BackupProjectEntry {
  /** 备份内路径，如 projects/我的网站.bcproj */
  path: string;
  /** 工程显示名（不含扩展名） */
  name: string;
  /** 落盘文件名，如 我的网站.bcproj（导入后库里叫这个名字） */
  fileName: string;
  /** 是 .bcproj 容器（含素材）还是 .json（场景 + meta） */
  container: 'zip' | 'json';
  bytes: number;
  updatedAt?: string;
  pageCount?: number;
}

export interface BackupSnapshotEntry {
  /** 工程显示名（快照归属） */
  project: string;
  /** 快照时间（ISO） */
  timestamp: string;
  path: string;
  bytes: number;
}

export interface BackupAssetEntry {
  path: string;
  name: string;
  bytes: number;
}

/** 会话里的"未保存草稿"（每个标签最多一份，与 data/session/<tabId>.bcproj 一一对应） */
export interface BackupSessionDraft {
  tabId: string;
  path: string;
  bytes: number;
}

/** 会话在备份里的形状：轻量索引 + 若干草稿（已保存且不脏的标签不产生草稿） */
export interface BackupSessionEntry {
  /** 索引本身（导出时可能不存在：从没写过会话） */
  index?: { path: string; bytes: number };
  drafts: BackupSessionDraft[];
  /** 索引里记了几个标签（没索引时等于草稿数） */
  tabs: number;
}

export interface BackupManifest {
  format: string;
  schemaVersion: number;
  createdAt: string;
  createdBy: { app: string; version: string; host: BackupHost };
  options: {
    /** 是否含历史快照（默认不带：体积差 5~10 倍） */
    includeSnapshots: boolean;
    /** 是否含界面偏好 */
    includePreferences: boolean;
  };
  counts: { projects: number; snapshots: number; assets: number; preferences: number; sessionTabs: number };
  bytes: { total: number; projects: number; snapshots: number; assets: number };
  projects: BackupProjectEntry[];
  snapshots: BackupSnapshotEntry[];
  assets: BackupAssetEntry[];
  /** 会话（打开着的标签 + 未保存草稿）。老备份没有这一节 → 解析成空 */
  sessions?: BackupSessionEntry;
  /** 包里出现、但本版本不认识的顶层目录（导入时跳过并提示，绝不整包失败） */
  unknownSections?: string[];
  /** 预留：逐条 sha1（v1 不写） */
  checksums?: Record<string, string>;
  notes?: string;
}

// ---------------------------------------------------------------------------
// 命名
// ---------------------------------------------------------------------------

/** Windows / macOS / Linux 都不喜欢的字符，统一换成下划线（连续的下划线压成一个） */
export function safeName(name: string, fallback = '未命名工程'): string {
  const base = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return base || fallback;
}

/** 本地日期（不要 UTC：用户看到的应该是自己那天） */
export function localDateStamp(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 本地时刻 `HHMM`（同一天要存多份备份，文件名必须带时间，否则只能靠 "(1)" 区分） */
export function localClockStamp(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}${p(d.getMinutes())}`;
}

/** 默认文件名：BlockCanvas-备份-2026-12-05-1432.bcbak（第 13 批起带时刻） */
export function backupFileName(d: Date = new Date()): string {
  return `BlockCanvas-备份-${localDateStamp(d)}-${localClockStamp(d)}${BACKUP_EXT}`;
}

/** 快照时间戳 → 文件名安全形式（冒号在 Windows 上是非法字符） */
export function timestampToFile(iso: string): string {
  return String(iso ?? '').replace(/[:.]/g, '-').replace(/[\\/:*?"<>|]/g, '-');
}

/**
 * 同目录重名时找个不冲突的名字：`我的网站 (1)` → `我的网站 (2)`。
 * taken 里存的是**已占用的小写名字**（Windows 大小写不敏感）。
 */
export function uniqueName(base: string, taken: Set<string>, ext = ''): string {
  const root = safeName(base);
  let cand = root + ext;
  let i = 1;
  while (taken.has(cand.toLowerCase())) {
    cand = `${root} (${i})${ext}`;
    i += 1;
  }
  return cand;
}

/** 快照在备份内的路径 */
export function snapshotPath(project: string, iso: string): string {
  return `${D_SNAPSHOTS}${safeName(project)}/${timestampToFile(iso)}.json`;
}

/**
 * 导入时的目标文件名：**统一落到 .bcproj**。
 *
 * 备份里网页端的工程是 `.json`（没有素材容器），但两端工程库都只认 `.bcproj`
 * （桌面端按扩展名扫描目录，网页端保存时也是 `名字.bcproj`）。
 * 若照搬 `.json` 写进去，导入"成功"了却在列表里看不见 —— 所以在这里一次转好。
 */
export function importFileName(entry: BackupProjectEntry): string {
  const raw = safeName(entry.fileName || entry.name);
  return raw.replace(/\.(json|bcproj)$/i, '') + '.bcproj';
}

// ---------------------------------------------------------------------------
// 偏好收集（localStorage 里全部 bc-*）
// ---------------------------------------------------------------------------

/** 只依赖 localStorage 的三个成员，方便单测注入假实现 */
export interface PrefStorage {
  readonly length: number;
  key(i: number): string | null;
  getItem(k: string): string | null;
}

/** 收集全部 bc-* 偏好（顺序稳定，便于单测比较） */
export function collectPreferences(store: PrefStorage | null | undefined, prefix = PREF_PREFIX): Record<string, string> {
  const out: Record<string, string> = {};
  if (!store) return out;
  const keys: string[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const k = store.key(i);
    if (k && k.startsWith(prefix)) keys.push(k);
  }
  keys.sort();
  for (const k of keys) {
    const v = store.getItem(k);
    if (v !== null) out[k] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 清单
// ---------------------------------------------------------------------------

export interface BuildManifestInput {
  version: string;
  host: BackupHost;
  includeSnapshots: boolean;
  includePreferences: boolean;
  projects: BackupProjectEntry[];
  snapshots: BackupSnapshotEntry[];
  assets: BackupAssetEntry[];
  preferences: Record<string, string>;
  appConfigIncluded: boolean;
  /** 会话（可选；网页版暂不导出会话 → 传 undefined 即可） */
  sessions?: BackupSessionEntry;
  now?: Date;
}

export function buildManifest(input: BuildManifestInput): BackupManifest {
  const projects = [...input.projects].sort((a, b) => a.path.localeCompare(b.path));
  const snapshots = [...input.snapshots].sort((a, b) => a.path.localeCompare(b.path));
  const assets = [...input.assets].sort((a, b) => a.path.localeCompare(b.path));
  const sessions: BackupSessionEntry | undefined = input.sessions && (input.sessions.index || input.sessions.drafts.length)
    ? { ...input.sessions, drafts: [...input.sessions.drafts].sort((a, b) => a.path.localeCompare(b.path)) }
    : undefined;
  const sum = (list: { bytes: number }[]) => list.reduce((n, x) => n + (Number.isFinite(x.bytes) ? x.bytes : 0), 0);
  const projBytes = sum(projects);
  const snapBytes = sum(snapshots);
  const assetBytes = sum(assets);
  const prefBytes = Object.keys(input.preferences).length
    ? new TextEncoder().encode(JSON.stringify(input.preferences)).length
    : 0;
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    createdAt: (input.now ?? new Date()).toISOString(),
    createdBy: { app: 'BlockCanvas', version: input.version, host: input.host },
    options: {
      includeSnapshots: Boolean(input.includeSnapshots),
      includePreferences: Boolean(input.includePreferences)
    },
    counts: {
      projects: projects.length,
      snapshots: snapshots.length,
      assets: assets.length,
      preferences: Object.keys(input.preferences).length,
      sessionTabs: sessions ? Math.max(sessions.tabs || 0, sessions.drafts.length) : 0
    },
    bytes: {
      total: projBytes + snapBytes + assetBytes + prefBytes,
      projects: projBytes,
      snapshots: snapBytes,
      assets: assetBytes
    },
    projects,
    snapshots,
    assets,
    ...(sessions ? { sessions } : {}),
    notes: buildNotes(input.includeSnapshots, input.appConfigIncluded)
  };
}

function buildNotes(includeSnapshots: boolean, appConfigIncluded: boolean): string {
  const parts = ['不含缓存、日志与临时文件'];
  parts.push(includeSnapshots ? '含历史快照' : '不含历史快照（导出时可勾选全量）');
  if (!appConfigIncluded) parts.push('不含应用配置');
  return parts.join('；');
}

export type ParseManifestResult =
  | { ok: true; manifest: BackupManifest }
  | { ok: false; error: string };

/** 解析并校验备份清单。schemaVersion 比本程序新 → 明确拒绝（不要"读一半"） */
export function parseManifest(raw: string | Uint8Array | null | undefined): ParseManifestResult {
  if (raw === null || raw === undefined) return { ok: false, error: '备份里没有 manifest.json，无法识别' };
  let text: string;
  if (typeof raw === 'string') text = raw;
  else {
    try { text = new TextDecoder().decode(raw); } catch { return { ok: false, error: '清单不是有效的 UTF-8 文本' }; }
  }
  if (!text.trim()) return { ok: false, error: '清单是空的' };
  let data: unknown;
  try { data = JSON.parse(text); } catch { return { ok: false, error: '清单不是有效的 JSON' }; }
  if (!data || typeof data !== 'object') return { ok: false, error: '清单格式不对' };
  const m = data as Partial<BackupManifest>;
  if (m.format !== BACKUP_FORMAT) {
    return { ok: false, error: `这不是 BlockCanvas 备份（format = ${String(m.format ?? '空')}）` };
  }
  const v = Number(m.schemaVersion);
  if (!Number.isFinite(v) || v < 1) return { ok: false, error: '备份清单缺少 schemaVersion' };
  if (v > BACKUP_SCHEMA_VERSION) {
    return { ok: false, error: `这个备份来自更新版本的 BlockCanvas（清单 v${v}，本程序支持到 v${BACKUP_SCHEMA_VERSION}）` };
  }
  if (!Array.isArray(m.projects)) return { ok: false, error: '清单里缺少工程列表' };
  const projects = m.projects.filter((p) => p && typeof p.path === 'string').map((p) => ({
    path: p.path,
    name: String(p.name ?? p.fileName ?? p.path),
    fileName: String(p.fileName ?? p.path.replace(/^.*[\\/]/, '')),
    container: (p.container === 'json' ? 'json' : 'zip') as 'zip' | 'json',
    bytes: Number(p.bytes) || 0,
    updatedAt: p.updatedAt,
    pageCount: p.pageCount
  }));
  const snapshots = Array.isArray(m.snapshots)
    ? m.snapshots.filter((s) => s && typeof s.path === 'string').map((s) => ({
      project: String(s.project ?? ''),
      timestamp: String(s.timestamp ?? ''),
      path: s.path,
      bytes: Number(s.bytes) || 0
    }))
    : [];
  const assets = Array.isArray(m.assets)
    ? m.assets.filter((a) => a && typeof a.path === 'string').map((a) => ({
      path: a.path,
      name: String(a.name ?? a.path.replace(/^.*[\\/]/, '')),
      bytes: Number(a.bytes) || 0
    }))
    : [];
  /**
   * 会话：老备份没有这一节 → 解析成"没有会话"。有这一节就按形状归一化，
   * 坏条目（缺 path / tabId）直接丢掉，不让它把整次导入带崩。
   */
  const rawSessions = m.sessions as Partial<BackupSessionEntry> | undefined;
  const sessions: BackupSessionEntry | undefined = rawSessions && (rawSessions.index || Array.isArray(rawSessions.drafts))
    ? {
      ...(rawSessions.index && typeof rawSessions.index.path === 'string'
        ? { index: { path: rawSessions.index.path, bytes: Number(rawSessions.index.bytes) || 0 } }
        : {}),
      drafts: (Array.isArray(rawSessions.drafts) ? rawSessions.drafts : [])
        .filter((d) => d && typeof d.path === 'string' && typeof d.tabId === 'string')
        .map((d) => ({ tabId: String(d.tabId), path: d.path, bytes: Number(d.bytes) || 0 })),
      tabs: Number(rawSessions.tabs) || 0
    }
    : undefined;
  return {
    ok: true,
    manifest: {
      format: BACKUP_FORMAT,
      schemaVersion: v,
      createdAt: String(m.createdAt ?? ''),
      createdBy: {
        app: String(m.createdBy?.app ?? 'BlockCanvas'),
        version: String(m.createdBy?.version ?? '未知'),
        host: (m.createdBy?.host === 'web' ? 'web' : 'electron')
      },
      options: {
        includeSnapshots: Boolean(m.options?.includeSnapshots),
        includePreferences: m.options?.includePreferences !== false
      },
      counts: {
        projects: projects.length,
        snapshots: snapshots.length,
        assets: assets.length,
        preferences: Number(m.counts?.preferences) || 0,
        sessionTabs: sessions ? (Number(rawSessions?.tabs) || sessions.drafts.length) : 0
      },
      bytes: {
        total: Number(m.bytes?.total) || 0,
        projects: Number(m.bytes?.projects) || 0,
        snapshots: Number(m.bytes?.snapshots) || 0,
        assets: Number(m.bytes?.assets) || 0
      },
      projects,
      snapshots,
      assets,
      ...(sessions ? { sessions } : {}),
      unknownSections: Array.isArray(m.unknownSections) ? m.unknownSections.map((x) => String(x)) : undefined,
      checksums: m.checksums,
      notes: m.notes
    }
  };
}

// ---------------------------------------------------------------------------
// 导入冲突策略
// ---------------------------------------------------------------------------

export interface ImportAction {
  entry: BackupProjectEntry;
  /** write = 直接写入 / skip = 跳过 / rename = 并存改名后写入 */
  action: 'write' | 'skip' | 'rename';
  /** rename 时的目标文件名 */
  targetFileName?: string;
}

/**
 * 生成导入计划（**不落盘**）。
 *
 * existing 是本地已有的工程文件名（含 .bcproj / .json 后缀，大小写不敏感比较）。
 * 三种策略：
 *   overwrite → 同名直接覆盖（"恢复备份"的直觉；默认）
 *   skip      → 只补库里没有的
 *   keep      → 并存放一份改名副本（我的网站 (1).bcproj）
 */
export function planImport(
  existing: string[],
  entries: BackupProjectEntry[],
  mode: ImportMode
): ImportAction[] {
  const taken = new Set(existing.map((x) => String(x).toLowerCase()));
  const out: ImportAction[] = [];
  for (const entry of entries) {
    const fileName = importFileName(entry);
    const exists = taken.has(fileName.toLowerCase());
    if (!exists) {
      taken.add(fileName.toLowerCase());
      out.push({ entry, action: 'write' });
      continue;
    }
    if (mode === 'overwrite') {
      out.push({ entry, action: 'write' });
    } else if (mode === 'skip') {
      out.push({ entry, action: 'skip' });
    } else {
      const ext = fileName.slice(fileName.lastIndexOf('.'));
      const root = fileName.slice(0, fileName.lastIndexOf('.') > 0 ? fileName.lastIndexOf('.') : fileName.length);
      const target = uniqueName(root, taken, ext);
      taken.add(target.toLowerCase());
      out.push({ entry, action: 'rename', targetFileName: target });
    }
  }
  return out;
}

/** 导入计划里"真的要写"的条数（UI 提示用） */
export function countWrites(plan: ImportAction[]): number {
  return plan.filter((p) => p.action !== 'skip').length;
}

/** 体积文案（1024 进制，UI 与清单共用一套口径） */
export function formatSize(bytes: number): string {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** 导入结果的一面镜子（两端返回同一个形状，UI 只写一次） */
export interface BackupImportResult {
  ok: boolean;
  imported: string[];
  renamed: { from: string; to: string }[];
  skipped: string[];
  failed: { name: string; error: string }[];
  /** 恢复的快照数 */
  snapshots: number;
  /** 恢复的素材数 */
  assets: number;
  /** 应用配置是否已合并 */
  appConfig: boolean;
  /** 恢复的偏好条数（渲染层负责写回 localStorage） */
  preferences: Record<string, string>;
  /** 恢复的会话标签数（0 = 这份备份里没有会话，或按策略没动会话） */
  sessionTabs: number;
  /** 包里看不懂的顶层目录（跳过，但如实报出） */
  unknownSections: string[];
  error?: string;
}

export function emptyImportResult(): BackupImportResult {
  return {
    ok: true,
    imported: [],
    renamed: [],
    skipped: [],
    failed: [],
    snapshots: 0,
    assets: 0,
    appConfig: false,
    preferences: {},
    sessionTabs: 0,
    unknownSections: []
  };
}

/** 备份里出现过的顶层目录；不认识的会被列进 unknownSections */
export const KNOWN_SECTIONS = [
  M_MANIFEST,
  D_PROJECTS.replace(/\/$/, ''),
  D_SNAPSHOTS.replace(/\/$/, ''),
  D_CONFIG.replace(/\/$/, ''),
  D_ASSETS.replace(/\/$/, ''),
  // v0.4.7 第 13 批：会话（session.json + session/ 草稿）
  // ⚠ 两个都要登记：unknownSectionsOf 是按 `name.split('/')[0]` 比对的，
  //   顶层那个文件（session.json）和目录（session）是两种字符串。
  F_SESSION,
  D_SESSION.replace(/\/$/, '')
];

export function unknownSectionsOf(entryNames: string[]): string[] {
  const known = new Set(KNOWN_SECTIONS);
  const out = new Set<string>();
  for (const name of entryNames) {
    if (name === M_MANIFEST) continue;
    const top = name.split('/')[0];
    if (top && !known.has(top)) out.add(top);
  }
  return [...out].sort();
}