// ============================================================================
// BlockCanvas · 整站备份里的「会话」读写（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 从 ipc/backup.ts 拆出来的：那个文件一度涨到 400 行以上（probe-arch 有红线）。
// 会话这块跟工程/配置/素材的导入导入是**两件事**：工程走 .bcproj 校验、素材走素材缓存、
// 而会话是"索引 + 按需草稿"，还有 filePath 重映射这种只属于会话的规则 —— 分开更好读。
//
// 用户报的原问题：「带会话的项目导出再导入后会话缺失」。
// ============================================================================
import { join } from 'node:path';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { dataRoot } from './userData';
import { readProject, writeProject } from './projectFile';
import { readSession } from './session';
import { zipReadEntry, type ZipEntry } from './zip';
import {
  D_SESSION, F_SESSION,
  type BackupSessionDraft, type BackupSessionEntry, type ImportMode
} from '../shared/backup';

export { };

/** 列出现有工程文件名（会话里 filePath 重映射要用） */
function existingProjectFiles(): string[] {
  const dir = join(dataRoot(), 'projects');
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.bcproj') && !f.includes('.tmp'));
  } catch { return []; }
}

/**
 * 收集会话（v0.4.7 第 13 批）。
 *
 * 用户报的问题：「带会话的项目导出再导入后会话缺失」—— 备份以前只装 projects/ 与 config/，
 * 于是"整站备份"恢复出来工程都在、当时开着的标签却一个都不剩。
 *
 * 会话的真实结构（见 main/session.ts）是**索引 + 按需草稿**：
 *   data/session.json          轻量索引（标签 id/name/filePath/isDirty/hasDraft）
 *   data/session/<tabId>.bcproj 只有"未保存 / 未落盘的标签"才有的草稿
 * 所以这里两条都收：有索引收索引，有草稿收草稿（已保存且不脏的标签不产生草稿，
 * 导入后靠 filePath 直接读工程文件，零冗余）。
 */
export function collectSession(): { entries: ZipEntry[]; manifest: BackupSessionEntry } {
  const dir = dataRoot();
  const entries: ZipEntry[] = [];
  const drafts: BackupSessionDraft[] = [];
  let tabs = 0;

  const idxPath = join(dir, 'session.json');
  let index: { path: string; bytes: number } | undefined;
  if (existsSync(idxPath)) {
    try {
      const buf = readFileSync(idxPath);
      const parsed = JSON.parse(new TextDecoder().decode(buf)) as { tabs?: unknown[] };
      tabs = Array.isArray(parsed?.tabs) ? parsed.tabs.length : 0;
      entries.push({ name: F_SESSION, data: buf });
      index = { path: F_SESSION, bytes: buf.length };
    } catch { /* 索引坏掉就当没有会话 */ }
  }

  const draftDir = join(dir, 'session');
  if (existsSync(draftDir)) {
    try {
      for (const f of readdirSync(draftDir).sort()) {
        if (!/\.bcproj$/i.test(f)) continue;
        const full = join(draftDir, f);
        try {
          const buf = readFileSync(full);
          const tabId = f.replace(/\.bcproj$/i, '');
          const path = `${D_SESSION}${f}`;
          entries.push({ name: path, data: buf });
          drafts.push({ tabId, path, bytes: buf.length });
        } catch { /* 单个草稿坏掉就跳过 */ }
      }
    } catch { /* 忽略 */ }
  }

  return { entries, manifest: { ...(index ? { index } : {}), drafts, tabs: Math.max(tabs, drafts.length) } };
}

/**
 * 桌面端的素材库**不进备份**。
 *
 * data/cache/assets 里的东西是"打开工程时从 .bcproj 容器里解出来的缓存"（按 sha1 命名），
 * 每次打开都会重新解一遍 —— 打包它只会让备份翻几倍，还没有额外收益。
 * 网页端不一样：那边没有工程内嵌素材，素材库是唯一一份，所以网页端会写 assets/。
 * 导入时两端都不挑：包里带了 assets/ 就落进素材库（见下面的导入逻辑）。
 */
/**
 * 把备份里的会话写回 `data/`（v0.4.7 第 13 批）。
 *
 * 三个必须想清楚的点：
 *
 * 1. **filePath 是"导出那台机器"的绝对路径**，直接写回去在本机是不存在的。
 *    所以按文件名重映射到本机 `projects/`：能找到就用本机路径，找不到且没有草稿
 *    就把这个标签丢掉（留着一个打不开的标签比没有更糟）。
 * 2. **草稿是标签的全部内容**（未保存的编辑），所以草稿必须原样写回
 *    `data/session/<tabId>.bcproj`；索引里的 `hasDraft` 以"备份里真的有这份草稿"为准，
 *    不信索引自己写的那位（两端版本可能不一致）。
 * 3. **导入什么时候生效**：会话索引只在启动时读一次（main/session.ts 的 readSession），
 *    所以这里写的是"下次启动时恢复成什么样"。本轮不热替换渲染层的标签表 ——
 *    那等于在用户眼前把正在编辑的标签换掉，风险远大于收益。
 *
 * 冲突策略：overwrite = 用备份里的会话整个替换；skip / keep = 合并，只补没开着的标签，
 * 绝不删掉用户当前开着的任何标签。
 */
export function restoreSession(
  buf: Buffer,
  sess: BackupSessionEntry,
  mode: ImportMode
): number {
  /**
   * 备份里的标签。`scene` / `history` 只在**网页端导出的会话**里出现 ——
   * 网页端没有"草稿文件"这一层，会话就是把整棵场景塞进 IndexedDB（第 21 批）。
   * 桌面端读到时把它们落成普通草稿 `data/session/<tabId>.bcproj`。
   */
  interface IndexTab {
    id: string; name: string; filePath: string | null; isDirty: boolean; hasDraft: boolean;
    scene?: unknown; history?: unknown;
  }
  interface Index { schemaVersion?: number; activeTabId: string | null; tabs: IndexTab[]; updatedAt?: string }

  const idxRaw = sess.index ? zipReadEntry(buf, sess.index.path) : null;
  let incoming: Index | null = null;
  if (idxRaw) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(idxRaw)) as Partial<Index>;
      if (parsed && Array.isArray(parsed.tabs)) {
        incoming = {
          schemaVersion: 2,
          activeTabId: parsed.activeTabId ?? null,
          tabs: parsed.tabs
            .filter((t) => t && typeof t.id === 'string')
            .map((t) => ({
              id: String(t.id),
              name: String(t.name ?? '未命名网页'),
              filePath: typeof t.filePath === 'string' && t.filePath ? t.filePath : null,
              isDirty: Boolean(t.isDirty),
              hasDraft: false,
              ...(t.scene && typeof t.scene === 'object' ? { scene: t.scene } : {}),
              ...(t.history && typeof t.history === 'object' ? { history: t.history } : {})
            })),
          updatedAt: parsed.updatedAt
        };
      }
    } catch { incoming = null; }
  }
  // 没有索引但有草稿：也能恢复成"每个草稿一个未命名标签"
  if (!incoming) {
    incoming = {
      schemaVersion: 2,
      activeTabId: null,
      tabs: sess.drafts.map((d) => ({ id: d.tabId, name: '未命名网页', filePath: null, isDirty: true, hasDraft: false }))
    };
  }

  const draftDir = join(dataRoot(), 'session');
  const safeTabId = (id: string) => String(id || 'tab').replace(/[^a-zA-Z0-9_-]/g, '_');
  const draftByTab = new Map(sess.drafts.map((d) => [d.tabId, d]));

  // 1) 草稿先落盘并校验（写坏 / 读不回来就把文件删掉，当这个标签没有草稿）
  const withDraft = new Set<string>();
  for (const tab of incoming.tabs) {
    const d = draftByTab.get(tab.id);
    const target = join(draftDir, `${safeTabId(tab.id)}.bcproj`);
    try {
      mkdirSync(draftDir, { recursive: true });
      if (d) {
        const raw = zipReadEntry(buf, d.path);
        if (!raw || raw.length === 0) continue;
        writeFileSync(target, raw);
      } else if (tab.scene && typeof tab.scene === 'object') {
        // 网页端会话：直接拿场景造一份草稿（与桌面端草稿同格式，之后读写完全一致）
        const w = writeProject(target, {
          name: tab.name,
          scene: tab.scene,
          ...(tab.history && typeof tab.history === 'object' ? { sections: { history: tab.history } } : {})
        });
        if (!w.ok) continue;
      } else {
        continue;
      }
      const check = readProject(target);
      if (!check.ok) { try { unlinkSync(target); } catch { /* 忽略 */ } continue; }
      withDraft.add(tab.id);
      tab.hasDraft = true;
      tab.isDirty = true;
    } catch {
      try { unlinkSync(target); } catch { /* 忽略 */ }
    }
  }

  // 2) filePath 重映射；两者都没有的标签直接丢
  const localProjects = new Set(existingProjectFiles());
  const kept: IndexTab[] = [];
  for (const tab of incoming.tabs) {
    if (tab.filePath) {
      const base = tab.filePath.replace(/^.*[\\/]/, '');
      if (localProjects.has(base)) tab.filePath = join(dataRoot(), 'projects', base);
      else tab.filePath = null;
    }
    if (!tab.filePath && !withDraft.has(tab.id)) continue;
    kept.push(tab);
  }

  // 3) 合并 / 替换
  let nextTabs = kept;
  let activeId: string | null = incoming.activeTabId;
  if (mode !== 'overwrite') {
    const cur = readSession();
    const curTabs = Array.isArray(cur?.tabs) ? cur.tabs : [];
    const seen = new Set(
      curTabs.map((t) => (t.filePath ? String(t.filePath).replace(/^.*[\\/]/, '').toLowerCase() : `name:${t.name}`))
    );
    const merged = curTabs.map((t) => ({
      id: t.id,
      name: t.name,
      filePath: t.filePath ?? null,
      isDirty: Boolean(t.isDirty),
      hasDraft: Boolean((t.scene && !t.filePath) || t.isDirty)
    }));
    const usedIds = new Set(merged.map((t) => t.id));
    for (const tab of kept) {
      const key = tab.filePath ? String(tab.filePath).replace(/^.*[\\/]/, '').toLowerCase() : `name:${tab.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let id = tab.id;
      if (usedIds.has(id)) id = `${id}-b`;
      usedIds.add(id);
      merged.push({ ...tab, id });
    }
    nextTabs = merged;
    if (!activeId) activeId = cur?.activeTabId ?? null;
  }

  const payload = {
    schemaVersion: 2,
    activeTabId: nextTabs.some((t) => t.id === activeId) ? activeId : (nextTabs[0]?.id ?? null),
    tabs: nextTabs,
    updatedAt: new Date().toISOString()
  };
  mkdirSync(dataRoot(), { recursive: true });
  writeFileSync(join(dataRoot(), 'session.json'), JSON.stringify(payload), 'utf-8');
  return nextTabs.length;
}
