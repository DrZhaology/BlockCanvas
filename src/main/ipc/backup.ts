// ============================================================================
// BlockCanvas · 整站备份 `.bcbak` 的桌面端 IO（v0.4.7 第 7 批）
// ----------------------------------------------------------------------------
// 逻辑分工：
//   src/shared/backup.ts  → 清单形状、命名、冲突 plan（纯函数，网页版共用同一份）
//   本文件                → 读写 data/、选文件与选保存位置、事务性导入
//
// 三条必须守住的语义：
//   1. **清单先行**：manifest.json 永远是第一个条目；只读它就能在导入前预览
//      （几个工程、多大、谁导的），不用解压全部内容。
//   2. **导入是事务性的**：先把每个工程写到临时目录并用 readProject 验一遍，
//      验过了才挪进 projects/；坏一个只跳过一个，不影响其它工程。
//   3. **不打包能再生的东西**：cache / logs / tmp / 缩略图一律不进包；
//      历史快照默认也不进（体积差 5~10 倍），由界面上的开关决定。
//
// 与「网页版数据」的关系：网页端导出的备份也长这样，所以桌面端能直接导入，
// 反之亦然。网页端的工程没有 .bcproj 容器（没有素材二进制），备份里是 .json。
import { app, ipcMain } from 'electron';
import { join, basename } from 'node:path';
import {
  existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync,
  unlinkSync, renameSync, rmSync
} from 'node:fs';
import { dataRoot, readAppConfig, writeAppConfig, sanitizeProjectFolder } from '../userData';
import { readProject, readManifestOnly, writeProject, isZipContainer } from '../projectFile';
import { readSession } from '../session';
import { zipCreate, zipReadEntry, zipNames, type ZipEntry } from '../zip';
import { assetCacheDir } from '../assets';
import { runtimeTempDir } from '../paths';
import { showOpenDialog, showSaveDialog } from './context';
import {
  BACKUP_EXT, M_MANIFEST, D_PROJECTS, D_SESSION, F_APP_CONFIG, F_PREFERENCES, F_SESSION,
  backupFileName, buildManifest, parseManifest, planImport, safeName, snapshotPath,
  timestampToFile, unknownSectionsOf, emptyImportResult, importFileName,
  type BackupManifest, type BackupProjectEntry, type BackupSessionEntry,
  type BackupSessionDraft, type BackupSnapshotEntry,
  type ImportMode, type BackupImportResult
} from '../../shared/backup';

interface ExportOptions {
  includeSnapshots?: boolean;
  includePreferences?: boolean;
  /** 界面偏好（localStorage 里的 bc-*，只有渲染层能读到） */
  preferences?: Record<string, string>;
}

/** 已选好但还没导入的备份（token → 内存里的字节）。导入后立即释放。 */
const pending = new Map<string, { buf: Buffer; path: string; entries: string[] }>();
let tokenSeq = 0;

function projectsDir(): string {
  return join(dataRoot(), 'projects');
}
function backupsRoot(): string {
  return join(dataRoot(), 'backups');
}
function appVersion(): string {
  try { return app.getVersion(); } catch { return '0.0.0'; }
}

/** 列出现有工程文件名（导入冲突判定用） */
function existingProjectFiles(): string[] {
  const dir = projectsDir();
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.bcproj') && !f.includes('.tmp'));
  } catch { return []; }
}

/** 收集工程条目：桌面端原样拷贝 .bcproj 字节（素材已经按 sha1 存在容器里） */
function collectProjects(): { entries: ZipEntry[]; manifest: BackupProjectEntry[] } {
  const dir = projectsDir();
  const entries: ZipEntry[] = [];
  const manifest: BackupProjectEntry[] = [];
  if (!existsSync(dir)) return { entries, manifest };
  for (const fileName of existingProjectFiles().sort()) {
    const full = join(dir, fileName);
    try {
      const buf = readFileSync(full);
      const m = readManifestOnly(full);
      const name = m.ok && m.manifest?.name ? m.manifest.name : fileName.replace(/\.bcproj$/i, '');
      const path = `${D_PROJECTS}${fileName}`;
      entries.push({ name: path, data: buf });
      manifest.push({
        path,
        name,
        fileName,
        container: 'zip',
        bytes: buf.length,
        updatedAt: m.ok ? m.manifest?.updatedAt : undefined,
        pageCount: typeof m.manifest?.meta?.pageCount === 'number' ? m.manifest.meta.pageCount as number : 1
      });
    } catch { /* 单个工程读不出来就跳过，不影响整包 */ }
  }
  return { entries, manifest };
}

/**
 * 收集历史快照（可选）。
 *
 * 每个工程的快照放在 data/backups/<sanitizeProjectFolder>/ 下：`snapshot-<时间>.bcproj`
 * 与崩溃恢复用的 `autosave.bcproj`。备份里统一转成 JSON（{ timestamp, scene }），
 * 这样网页端也能吃下来（网页端没有 .bcproj 读写能力，也不需要）。
 * autosave 不再以 autosave 身份恢复 —— 导入后它只是一份普通快照，
 * 不会在下次启动时突然弹出"发现崩溃草稿"。
 */
function collectSnapshots(): { entries: ZipEntry[]; manifest: BackupSnapshotEntry[] } {
  const root = backupsRoot();
  const entries: ZipEntry[] = [];
  const manifest: BackupSnapshotEntry[] = [];
  if (!existsSync(root)) return { entries, manifest };
  for (const folder of readdirSync(root, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const dir = join(root, folder.name);
    let files: string[] = [];
    try { files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.bcproj')); } catch { continue; }
    for (const f of files.sort()) {
      const full = join(dir, f);
      try {
        const r = readProject(full);
        if (!r.ok || !r.payload) continue;
        const project = r.payload.name || folder.name;
        const timestamp = r.payload.updatedAt || new Date(statSync(full).mtimeMs).toISOString();
        /**
         * 去重：`saveProjectSnapshotFile()` 一次写两份（autosave.bcproj + snapshot-xxx.bcproj），
         * 两份的 manifest.updatedAt 与场景字节完全一样。按「工程 + 时间戳」去重后
         * 一个快照只进包一次 —— 否则用户看到的快照数会莫名翻倍。
         */
        if (manifest.some((s) => s.project === project && s.timestamp === timestamp)) continue;
        const path = snapshotPath(project, timestamp);
        const data = Buffer.from(JSON.stringify({ timestamp, project, scene: r.payload.scene }), 'utf8');
        entries.push({ name: path, data });
        manifest.push({ project, timestamp, path, bytes: data.length });
      } catch { /* 单个快照读不出来就跳过 */ }
    }
  }
  return { entries, manifest };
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
function collectSession(): { entries: ZipEntry[]; manifest: BackupSessionEntry } {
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
function restoreSession(
  buf: Buffer,
  sess: BackupSessionEntry,
  mode: ImportMode
): number {
  interface IndexTab { id: string; name: string; filePath: string | null; isDirty: boolean; hasDraft: boolean }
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
              hasDraft: false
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
    if (!d) continue;
    const raw = zipReadEntry(buf, d.path);
    if (!raw || raw.length === 0) continue;
    const target = join(draftDir, `${safeTabId(tab.id)}.bcproj`);
    try {
      mkdirSync(draftDir, { recursive: true });
      writeFileSync(target, raw);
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
      if (localProjects.has(base)) tab.filePath = join(projectsDir(), base);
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

/** 备份相关的 IPC 注册（导出 / 读清单 / 导入） */
export function registerBackupArchiveIpc(): void {
  /**
   * 导出整站备份。
   *
   * includePreferences 默认 true（偏好很小，且"整站备份"少了它恢复出来手感就不对）；
   * includeSnapshots 默认 **false**（用户拍板：默认不带历史快照，勾选后才完整写入）。
   */
  ipcMain.handle('backup:export-all', async (_e, opts: ExportOptions = {}) => {
    try {
      const includeSnapshots = Boolean(opts.includeSnapshots);
      const includePreferences = opts.includePreferences !== false;
      const prefs = includePreferences ? (opts.preferences ?? {}) : {};

      const pj = collectProjects();
      const sn = includeSnapshots ? collectSnapshots() : { entries: [], manifest: [] };
      const se = collectSession();
      // 素材库在桌面端是"工程容器解出来的缓存"，可再生 → 不打包（网页端才需要，见 adapter）
      const manifest: BackupManifest = buildManifest({
        version: appVersion(),
        host: 'electron',
        includeSnapshots,
        includePreferences,
        projects: pj.manifest,
        snapshots: sn.manifest,
        assets: [],
        preferences: prefs,
        appConfigIncluded: true,
        sessions: se.manifest
      });

      const configEntry: ZipEntry = {
        name: F_APP_CONFIG,
        data: Buffer.from(JSON.stringify(readAppConfig(), null, 2), 'utf8')
      };
      const prefEntry: ZipEntry | null = includePreferences ? {
        name: F_PREFERENCES,
        data: Buffer.from(JSON.stringify(prefs, null, 2), 'utf8')
      } : null;

      // 清单必须第一个写（只读它就能预览）
      const zipEntries: ZipEntry[] = [
        { name: M_MANIFEST, data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
        configEntry,
        ...(prefEntry ? [prefEntry] : []),
        ...pj.entries,
        ...se.entries,
        ...sn.entries
      ];
      const buf = zipCreate(zipEntries);

      /**
       * 自动化出口（与 export.ts 的 BC_AUTO_EXPORT_PATH 同一套约定）：
       * 探针没法点原生保存框，给一个固定路径直接写。
       */
      const autoPath = process.env['BC_AUTO_BACKUP_PATH'];
      if (autoPath) {
        writeFileSync(autoPath, buf);
        return {
          ok: true,
          path: autoPath,
          fileName: basename(autoPath),
          bytes: buf.length,
          counts: manifest.counts
        };
      }

      const defaultPath = join(app.getPath('documents'), backupFileName());
      const { canceled, filePath } = await showSaveDialog({
        title: '导出整站备份',
        defaultPath,
        filters: [{ name: 'BlockCanvas 整站备份', extensions: ['bcbak'] }]
      });
      if (canceled || !filePath) return { ok: false, canceled: true };

      const out = filePath.toLowerCase().endsWith(BACKUP_EXT) ? filePath : filePath + BACKUP_EXT;
      writeFileSync(out, buf);
      return {
        ok: true,
        path: out,
        fileName: basename(out),
        bytes: buf.length,
        counts: manifest.counts
      };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }
  });

  /** 选一个 .bcbak 并只解析清单（不落盘）。token 留在主进程内存里，导入时用。 */
  ipcMain.handle('backup:inspect', async (_e, filePathArg?: string) => {
    try {
      /**
       * 三个入口按优先级：
       *   ① 调用方直接给了路径（双击 .bcbak 文件关联 / 第二个实例）；
       *   ② 自动化入口（探针没法点原生打开框，同 BC_AUTO_BACKUP_PATH 的约定）；
       *   ③ 弹原生打开框。
       */
      const autoOpen = filePathArg && String(filePathArg).trim() ? String(filePathArg) : process.env['BC_AUTO_BACKUP_OPEN'];
      let filePath = autoOpen ?? '';
      if (!filePath) {
        const { canceled, filePaths } = await showOpenDialog({
          title: '选择整站备份',
          filters: [{ name: 'BlockCanvas 整站备份', extensions: ['bcbak', 'zip'] }],
          properties: ['openFile']
        });
        if (canceled || !filePaths?.length) return { ok: false, canceled: true };
        filePath = filePaths[0];
      }
      const buf = readFileSync(filePath);
      if (!isZipContainer(buf)) return { ok: false, error: '这不是 BlockCanvas 备份（不是 ZIP 容器）' };
      const raw = zipReadEntry(buf, M_MANIFEST);
      const parsed = parseManifest(raw);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      const entries = zipNames(buf);
      tokenSeq += 1;
      const token = `bcbak-${Date.now()}-${tokenSeq}`;
      pending.clear(); // 只保留最近一次选择，避免内存里堆一堆整包
      pending.set(token, { buf, path: filePath, entries });

      const existing = existingProjectFiles().map((f) => f.toLowerCase());
      return {
        ok: true,
        token,
        fileName: basename(filePath),
        bytes: buf.length,
        manifest: parsed.manifest,
        unknownSections: unknownSectionsOf(entries),
        conflicts: parsed.manifest.projects.filter((p) => existing.includes(p.fileName.toLowerCase())).map((p) => p.fileName)
      };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }
  });

  /**
   * 执行导入。mode: overwrite 覆盖 / skip 跳过 / keep 并存改名。
   * 工程先写到临时目录并做 readProject 校验，验过才挪进 projects/。
   */
  ipcMain.handle('backup:import', async (_e, payload: { token: string; mode: ImportMode }) => {
    const res: BackupImportResult = emptyImportResult();
    try {
      const rec = pending.get(payload?.token);
      if (!rec) return { ...res, ok: false, error: '备份已过期，请重新选择文件' };
      const parsed = parseManifest(zipReadEntry(rec.buf, M_MANIFEST));
      if (!parsed.ok) return { ...res, ok: false, error: parsed.error };
      const manifest = parsed.manifest;
      res.unknownSections = unknownSectionsOf(rec.entries);
      const mode: ImportMode = payload.mode === 'skip' || payload.mode === 'keep' ? payload.mode : 'overwrite';

      const stage = join(runtimeTempDir(), `bcbak-${Date.now()}`);
      mkdirSync(stage, { recursive: true });
      try {
        const plan = planImport(existingProjectFiles(), manifest.projects, mode);
        for (const item of plan) {
          const entry = item.entry;
          const wantName = importFileName(entry);
          if (item.action === 'skip') { res.skipped.push(wantName); continue; }
          const targetName = item.action === 'rename' && item.targetFileName ? item.targetFileName : wantName;
          try {
            const raw = zipReadEntry(rec.buf, entry.path);
            if (!raw) throw new Error('备份里缺少这个工程的数据');
            const staged = join(stage, safeName(targetName));
            if (entry.container === 'json') {
              // 网页端导出的场景 JSON → 现造一个 .bcproj（桌面端之后一律按容器读写）
              const scene = JSON.parse(new TextDecoder().decode(raw)) as {
                name?: string; scene?: unknown; meta?: Record<string, unknown>; createdAt?: string;
              };
              const w = writeProject(staged, {
                name: scene.name || entry.name,
                scene: scene.scene ?? scene,
                meta: (scene.meta as never) ?? {},
                createdAt: scene.createdAt
              });
              if (!w.ok) throw new Error(w.error || '写入临时工程失败');
            } else {
              writeFileSync(staged, raw);
            }
            // 校验：坏工程不进库
            const check = readProject(staged);
            if (!check.ok) throw new Error(check.error || '工程校验失败');

            const finalPath = join(projectsDir(), safeName(targetName));
            if (existsSync(finalPath)) { try { unlinkSync(finalPath); } catch { /* 覆盖失败会在 rename 抛错 */ } }
            mkdirSync(projectsDir(), { recursive: true });
            renameSync(staged, finalPath);
            res.imported.push(basename(finalPath));
            if (item.action === 'rename' && item.targetFileName) {
              res.renamed.push({ from: entry.fileName, to: item.targetFileName });
            }
          } catch (e) {
            res.failed.push({ name: entry.fileName, error: String((e as Error)?.message ?? e) });
          }
        }

        // 历史快照：同名文件已存在就跳过（快照按时间命名，重复即同一条）
        for (const snap of manifest.snapshots) {
          try {
            const raw = zipReadEntry(rec.buf, snap.path);
            if (!raw) continue;
            const data = JSON.parse(new TextDecoder().decode(raw)) as { timestamp?: string; scene?: unknown };
            if (!data.scene) continue;
            const dir = join(backupsRoot(), sanitizeProjectFolder(snap.project || '_general'));
            mkdirSync(dir, { recursive: true });
            const stamp = timestampToFile(snap.timestamp || new Date().toISOString());
            const file = join(dir, `snapshot-${stamp}.bcproj`);
            if (existsSync(file)) continue;
            const w = writeProject(file, { name: snap.project || '历史快照', scene: data.scene });
            if (w.ok) res.snapshots += 1;
          } catch { /* 单条快照坏掉只跳过 */ }
        }

        // 素材：网页端带来的全局素材库 → 落到桌面端素材缓存目录（同名跳过）
        for (const asset of manifest.assets) {
          try {
            const raw = zipReadEntry(rec.buf, asset.path);
            if (!raw) continue;
            const dir = assetCacheDir();
            const file = join(dir, safeName(asset.name));
            if (existsSync(file)) continue;
            writeFileSync(file, raw);
            res.assets += 1;
          } catch { /* 忽略 */ }
        }

        // 会话：索引 + 草稿写回 data/（下次启动时生效，见 restoreSession 的注释）
        if (manifest.sessions) {
          try {
            res.sessionTabs = restoreSession(rec.buf, manifest.sessions, mode);
          } catch { /* 会话坏掉不影响工程导入 */ }
        }

        // 应用配置：合并写入（不改动备份里没有的键）
        const cfgRaw = zipReadEntry(rec.buf, F_APP_CONFIG);
        if (cfgRaw) {
          try {
            const cfg = JSON.parse(new TextDecoder().decode(cfgRaw)) as Record<string, unknown>;
            if (cfg && typeof cfg === 'object') { writeAppConfig(cfg as never); res.appConfig = true; }
          } catch { /* 配置坏掉不影响工程 */ }
        }

        // 界面偏好：主进程不碰 localStorage —— 原样交回渲染层写回
        const prefRaw = zipReadEntry(rec.buf, F_PREFERENCES);
        if (prefRaw) {
          try {
            const prefs = JSON.parse(new TextDecoder().decode(prefRaw)) as Record<string, string>;
            if (prefs && typeof prefs === 'object') res.preferences = prefs;
          } catch { /* 忽略 */ }
        }
      } finally {
        try { rmSync(stage, { recursive: true, force: true }); } catch { /* 忽略 */ }
      }

      pending.delete(payload.token);
      res.ok = res.failed.length === 0;
      return res;
    } catch (e) {
      return { ...res, ok: false, error: String((e as Error)?.message ?? e) };
    }
  });
}