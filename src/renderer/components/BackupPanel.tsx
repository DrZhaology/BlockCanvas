// ============================================================================
// BlockCanvas · 整站备份面板（v0.4.7 第 7 批）
// ----------------------------------------------------------------------------
// 用户原话：「网页端直接导出 json 我觉得不太好，能不能新开发一种格式，
//            能导出整个 BlockCanvas 的配置，相当于导出整个 data，网页端和桌面端共用。」
//
// 这个组件就是那个入口，桌面端（设置 → 存储与自动备份）与网页端（设置 → 网页版数据）
// **共用同一个面板** —— 因为两端走的是同一套宿主方法、同一个 `.bcbak` 格式：
//   · 导出：工程 + 应用配置 + 界面偏好（历史快照默认不带，开关打开才完整写入）
//   · 导入：先只读清单给你看"几个工程、多大、谁导的"，选冲突策略后才真正落盘
//
// 两条实现约定：
//   1. 界面文案里不写 Markdown（程序不渲染），要强调就用 <b>；
//   2. 导入后界面偏好要**自己写回 localStorage**（主进程/网页适配层不碰它），
//      并逐个键派发 storage 事件，让监听者立刻按新值重读。
// ============================================================================
import { useState } from 'react';
import { Icon } from './Icon';
import { appConfirm } from '@lib/appConfirm';
import {
  collectPreferences, formatSize, countWrites, planImport,
  type BackupManifest, type BackupImportResult, type ImportMode
} from '@shared/backup';

const SNAPSHOT_KEY = 'bc-backup-include-snapshots';

type InspectOK = {
  ok: true;
  token: string;
  fileName: string;
  bytes: number;
  manifest: BackupManifest;
  unknownSections: string[];
  conflicts: string[];
};

const MODE_LABEL: Record<ImportMode, { label: string; hint: string }> = {
  overwrite: { label: '覆盖同名工程', hint: '库里已有的同名工程会被备份里的版本替换（恢复备份的常规做法）' },
  skip: { label: '只导入缺少的', hint: '已存在的工程原样保留，只补库里没有的' },
  keep: { label: '两个都留', hint: '同名工程自动改名为「原名 (1)」，两份都保留' }
};

export function BackupPanel() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [includeSnapshots, setIncludeSnapshots] = useState<boolean>(() => {
    try { return localStorage.getItem(SNAPSHOT_KEY) === '1'; } catch { return false; }
  });
  const [inspected, setInspected] = useState<InspectOK | null>(null);
  const [mode, setMode] = useState<ImportMode>('overwrite');
  const [result, setResult] = useState<BackupImportResult | null>(null);

  const toggleSnapshots = (v: boolean) => {
    setIncludeSnapshots(v);
    try { localStorage.setItem(SNAPSHOT_KEY, v ? '1' : '0'); } catch { /* 忽略 */ }
  };

  const exportAll = async () => {
    setBusy(true);
    setMsg('');
    setResult(null);
    try {
      const res = await window.bc.backupExportAll({
        includeSnapshots,
        includePreferences: true,
        preferences: collectPreferences(localStorage)
      });
      if (res.canceled) { setMsg('已取消'); return; }
      if (!res.ok) { setMsg('导出失败：' + (res.error || '未知原因')); return; }
      const c = res.counts;
      const parts = [`已导出 ${res.fileName || '备份文件'}`];
      if (c) {
        parts.push(`${c.projects} 个工程`);
        if (c.snapshots > 0) parts.push(`${c.snapshots} 份快照`);
        if (c.assets > 0) parts.push(`${c.assets} 个素材`);
        parts.push(`${c.preferences} 项偏好`);
      }
      if (res.bytes) parts.push(`共 ${formatSize(res.bytes)}`);
      setMsg(parts.join(' · '));
    } catch (e) {
      setMsg('导出失败：' + (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const inspect = async () => {
    setBusy(true);
    setMsg('');
    setResult(null);
    try {
      const res = await window.bc.backupInspect();
      if (res.canceled) { setMsg('已取消'); return; }
      if (!res.ok || !res.token || !res.manifest) {
        setMsg('读取失败：' + (res.error || '无法识别这个备份'));
        setInspected(null);
        return;
      }
      setInspected({
        ok: true,
        token: res.token,
        fileName: res.fileName || '备份文件',
        bytes: res.bytes || 0,
        manifest: res.manifest,
        unknownSections: res.unknownSections || [],
        conflicts: res.conflicts || []
      });
      setMode(res.conflicts && res.conflicts.length ? 'overwrite' : 'skip');
    } catch (e) {
      setMsg('读取失败：' + (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** 把备份里的界面偏好写回 localStorage，并逐个键通知监听者 */
  const applyPreferences = (prefs: Record<string, string>) => {
    let n = 0;
    for (const [k, v] of Object.entries(prefs)) {
      try {
        localStorage.setItem(k, v);
        window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: v }));
        n += 1;
      } catch { /* 个别键写不进去不影响其它 */ }
    }
    return n;
  };

  const runImport = async () => {
    if (!inspected) return;
    const plan = planImport(inspected.conflicts, inspected.manifest.projects, mode);
    const writes = countWrites(plan);
    const ok = await appConfirm({
      title: '开始导入整站备份',
      body:
        `备份里有 ${inspected.manifest.counts.projects} 个工程，这次会写入 ${writes} 个。\n` +
        `${MODE_LABEL[mode].label}：${MODE_LABEL[mode].hint}\n\n` +
        '导入前会逐个校验工程文件，坏掉的会被跳过并列出来，不会因此让整次导入失败。',
      okText: '开始导入',
      cancelText: '取消'
    });
    if (!ok) return;

    setBusy(true);
    setMsg('');
    try {
      const res = await window.bc.backupImport({ token: inspected.token, mode });
      if (!res.ok && res.error) { setMsg('导入失败：' + res.error); setResult(res); return; }
      const applied = Object.keys(res.preferences || {}).length ? applyPreferences(res.preferences) : 0;
      setResult({ ...res, preferences: res.preferences || {} });
      const parts: string[] = [];
      parts.push(`已导入 ${res.imported.length} 个工程`);
      if (res.renamed.length) parts.push(`改名并存 ${res.renamed.length} 个`);
      if (res.skipped.length) parts.push(`跳过 ${res.skipped.length} 个`);
      if (res.snapshots) parts.push(`恢复 ${res.snapshots} 份快照`);
      if (res.assets) parts.push(`恢复 ${res.assets} 个素材`);
      if (res.appConfig) parts.push('应用配置已合并');
      if (applied) parts.push(`${applied} 项界面偏好已写回`);
      if (res.failed.length) parts.push(`${res.failed.length} 个工程校验失败`);
      setMsg(parts.join(' · '));
      setInspected(null);
      if (applied) setMsg((p) => p + '（部分界面设置需要刷新页面后完全生效）');
    } catch (e) {
      setMsg('导入失败：' + (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const m = inspected?.manifest;

  return (
    <>
      <div className="fluent-card backup-card">
        <div className="fluent-card-icon"><Icon name="download" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">导出整站备份（.bcbak）</div>
          <div className="fluent-card-desc">
            把全部工程、应用配置与界面偏好打成一个 .bcbak 文件。桌面版与网页版用的是同一种格式，
            互相都能导入。缓存、日志与临时文件不会被打包。
          </div>
          <div className="fluent-card-desc">
            默认不带历史快照；打开右侧开关后，每个工程的全部快照都会写进去（体积通常大几倍）。
          </div>
        </div>
        <div className="fluent-card-ctrl backup-ctrl">
          <label
            className="fluent-switch"
            title="开启后每个工程的全部历史快照都会写进备份（体积通常大几倍）"
          >
            <input
              type="checkbox"
              className="backup-snapshot-toggle"
              checked={includeSnapshots}
              disabled={busy}
              onChange={(e) => toggleSnapshots(e.target.checked)}
            />
            <span className="fluent-slider" />
          </label>
          <button type="button" className="fluent-action-btn backup-export-btn" disabled={busy} onClick={() => void exportAll()}>
            {busy ? '处理中…' : '导出备份'}
          </button>
        </div>
      </div>

      <div className="fluent-card backup-card">
        <div className="fluent-card-icon"><Icon name="importFolder" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">导入整站备份（.bcbak）</div>
          <div className="fluent-card-desc">
            先读备份清单让你确认内容与冲突处理方式，再真正写入。导入的工程会逐个校验，
            坏掉的只跳过它自己。
          </div>
        </div>
        <div className="fluent-card-ctrl">
          <button type="button" className="fluent-action-btn backup-inspect-btn" disabled={busy} onClick={() => void inspect()}>
            选择备份文件
          </button>
        </div>
      </div>

      {inspected && m && (
        <div className="backup-plan">
          <div className="backup-plan-head">
            <b>{inspected.fileName}</b>
            <span className="backup-plan-meta">
              {m.counts.projects} 个工程 · {m.counts.snapshots} 份快照 · {formatSize(inspected.bytes)}
              {m.createdBy?.host === 'web' ? ' · 来自网页版' : ' · 来自桌面版'}
            </span>
          </div>
          {inspected.conflicts.length > 0 && (
            <div className="backup-plan-warn">
              有 {inspected.conflicts.length} 个工程与本地同名：{inspected.conflicts.join('、')}
            </div>
          )}
          {inspected.unknownSections.length > 0 && (
            <div className="backup-plan-warn">
              备份里有本程序不认识的目录（会原样跳过）：{inspected.unknownSections.join('、')}
            </div>
          )}
          <div className="backup-plan-modes">
            {(Object.keys(MODE_LABEL) as ImportMode[]).map((k) => (
              <button
                key={k}
                type="button"
                className={'backup-mode-btn' + (mode === k ? ' is-active' : '')}
                data-mode={k}
                title={MODE_LABEL[k].hint}
                onClick={() => setMode(k)}
              >
                {MODE_LABEL[k].label}
              </button>
            ))}
          </div>
          <div className="backup-plan-hint">{MODE_LABEL[mode].hint}</div>
          <div className="backup-plan-actions">
            <button type="button" className="btn-primary btn-mini backup-import-btn" disabled={busy} onClick={() => void runImport()}>
              {busy ? '导入中…' : '开始导入'}
            </button>
            <button type="button" className="btn-secondary btn-mini" disabled={busy} onClick={() => { setInspected(null); setMsg('已取消'); }}>
              取消
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="backup-result">
          <div className="backup-result-title">本次导入结果</div>
          {result.imported.length > 0 && (
            <div className="backup-result-row">已导入：{result.imported.join('、')}</div>
          )}
          {result.renamed.length > 0 && (
            <div className="backup-result-row">
              改名并存：{result.renamed.map((r) => `${r.from} → ${r.to}`).join('、')}
            </div>
          )}
          {result.skipped.length > 0 && (
            <div className="backup-result-row">跳过（已存在）：{result.skipped.join('、')}</div>
          )}
          {result.failed.length > 0 && (
            <div className="backup-result-row backup-result-bad">
              校验失败：{result.failed.map((f) => `${f.name}（${f.error}）`).join('、')}
            </div>
          )}
          {result.unknownSections.length > 0 && (
            <div className="backup-result-row">未识别目录（已跳过）：{result.unknownSections.join('、')}</div>
          )}
        </div>
      )}

      {msg && <div className="backup-msg">{msg}</div>}
    </>
  );
}