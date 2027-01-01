// ============================================================================
// BlockCanvas · 网页版数据管理（v0.4.7 第 5 批，第 7 批改备份形态）
// ----------------------------------------------------------------------------
// 用户原话：「说明一下网页版的技术栈，数据存在用户的哪里？会不会被误删，
//            以及你做一个 BlockCanvas 网页版独有的浏览器数据管理。」
//
// 这一节**只在网页版出现**（宿主判定见 App/adapter）。它要回答三个问题：
//   ① 你在什么上面跑、数据到底存在哪（不是"云端"，是**这个浏览器**）；
//   ② 什么操作会把数据弄丢（清缓存 / 无痕 / 换设备 / file:// 与 http 是两个存储域）；
//   ③ 那我怎么办 —— 一键备份、一键清空（双确认）。
//
// v0.4.7 第 7 批：备份从"一个 JSON"换成 **.bcbak**（ZIP 容器，带素材二进制），
// 与桌面端同一套格式、同一个面板（BackupPanel），所以这里不再自己拼 JSON。
// 为什么不用主进程的 storage 接口：网页版没有主进程，IndexedDB 在前端手里，
// 直接在这里查/删最省事，也不会把"浏览器数据"混进桌面版那套 data/ 目录逻辑。
// ============================================================================
import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { appConfirm } from '@lib/appConfirm';
import { BackupPanel } from './BackupPanel';

const DB_NAME = 'blockcanvas';

function fmtBytes(n: number): string {
  if (!n || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/** 从 localStorage 里挑出属于本程序的键（导出时把它们一起带走） */
function ownLocalKeys(): string[] {
  const out: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (k && /^bc-|^BlockCanvas/i.test(k)) out.push(k);
  }
  return out;
}

interface Stats {
  usage: number;
  quota: number;
  projects: number;
  assets: number;
  localKeys: number;
  supported: boolean;
}

export function WebDataSection() {
  const [stats, setStats] = useState<Stats>({ usage: 0, quota: 0, projects: 0, assets: 0, localKeys: 0, supported: false });
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    let usage = 0; let quota = 0; let supported = false;
    try {
      if (navigator.storage?.estimate) {
        const e = await navigator.storage.estimate();
        usage = e.usage ?? 0; quota = e.quota ?? 0; supported = true;
      }
    } catch { /* 隐私模式下可能不给 */ }
    let projects = 0; let assets = 0;
    try { projects = (await window.bc.listProjects()).length; } catch { /* ignore */ }
    try { assets = (await window.bc.listAssets()).length; } catch { /* ignore */ }
    setStats({ usage, quota, projects, assets, localKeys: ownLocalKeys().length, supported });
  };

  useEffect(() => { void refresh(); }, []);

  /** 清空前的"先备份"入口：不再自己拼 JSON，走同一个 .bcbak 面板（见 BackupPanel） */
  const goBackup = () => {
    const el = document.querySelector('.backup-export-btn');
    if (el instanceof HTMLElement) { el.scrollIntoView({ block: 'center' }); el.focus(); }
  };

  const clearAll = async () => {
    const ok = await appConfirm({
      title: '清空网页版数据',
      body:
        '会把「这个浏览器里」BlockCanvas 的全部数据删掉：\n' +
        `· ${stats.projects} 个工程（IndexedDB「${DB_NAME}」）\n` +
        `· 素材库里的图片 / 视频\n` +
        `· 编辑器偏好（${stats.localKeys} 项 localStorage）\n\n` +
        '这个操作不可恢复。建议先点上面的「导出备份」。',
      okText: '先备份再说',
      cancelText: '取消'
    });
    if (ok) { goBackup(); return; }

    const sure = await appConfirm({
      title: '确定要清空吗？',
      body: '删除后无法找回，也不会进回收站（浏览器存储没有回收站）。',
      okText: '确定清空',
      cancelText: '算了',
      danger: true
    });
    if (!sure) return;

    setBusy(true);
    try {
      for (const k of ownLocalKeys()) localStorage.removeItem(k);
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(DB_NAME);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
      // 刷新最干净：内存里还握着旧场景/旧会话，不刷新会出现"清了但还看得见"
      window.location.reload();
    } catch (e) {
      await appConfirm({ title: '清空失败', body: (e as Error).message, okText: '知道了' });
      setBusy(false);
    }
  };

  return (
    <>
      <div className="fluent-group-title">它是什么</div>
      <div className="fluent-hint">
        <b>纯前端单文件应用</b>：整份程序是一个 <code>BlockCanvas-&lt;版本&gt;.html</code>（React 18 + zustand + Vite 打包），
        <b>没有服务器、没有账号、不上传任何数据</b>。打开它 = 在你这台机器的浏览器里跑一个离线网页编辑器。
      </div>

      <div className="fluent-card">
        <div className="fluent-card-icon"><Icon name="database" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">数据存在哪里</div>
          <div className="fluent-card-desc">
            工程与素材存在「当前浏览器」的 IndexedDB 数据库 <code>{DB_NAME}</code>
            （三张表：projects / kv / assets）；界面偏好存在 localStorage（<code>bc-*</code> 开头的键）。
            路径大约是「浏览器配置目录 → 站点数据」，它跟着浏览器走，不跟着 HTML 文件走。
          </div>
        </div>
      </div>

      <div className="fluent-card">
        <div className="fluent-card-icon"><Icon name="info" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">会不会被误删</div>
          <div className="fluent-card-desc">
            会。以下四种情况都会丢：① 浏览器「清除浏览数据」勾选了网站数据 / 缓存；
            ② 用无痕（隐私）窗口打开（关窗即清空）；③ 换浏览器 / 换电脑 / 换用户；
            ④ <code>file://</code> 直接打开与用本地服务器打开是两个不同的存储域，互相看不见。
            所以重要工程请用「文件 → 导出」下载成 .bcproj，或定期用下面的整站备份。
          </div>
        </div>
      </div>

      <div className="fluent-group-title">当前占用</div>
      <div className="webdata-grid">
        <div className="webdata-stat"><b>{stats.projects}</b><span>工程</span></div>
        <div className="webdata-stat"><b>{stats.assets}</b><span>素材</span></div>
        <div className="webdata-stat"><b>{stats.supported ? fmtBytes(stats.usage) : '—'}</b><span>已用存储</span></div>
        <div className="webdata-stat">
          <b>{stats.supported && stats.quota ? fmtBytes(stats.quota) : '—'}</b>
          <span>浏览器给的配额</span>
        </div>
      </div>
      {!stats.supported && (
        <div className="fluent-hint">
          这个浏览器不提供配额信息（常见于隐私模式），用量统计不可用 —— 但工程仍然能正常保存。
        </div>
      )}

      <div className="fluent-group-title">备份与清理</div>
      {/* v0.4.7 第 7 批：备份换成 .bcbak（与桌面版同一套格式、同一个面板）
          第 13 批：导入改成全局弹窗，这里只留导出 + 一个入口（与桌面端一致） */}
      <BackupPanel variant="export" />
      <div className="fluent-card backup-card backup-import-entry">
        <div className="fluent-card-icon"><Icon name="importFolder" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">导入整站备份（.bcbak）</div>
          <div className="fluent-card-desc">
            在弹窗里先看清单、再选冲突处理方式，最后才真正写入。
          </div>
        </div>
        <div className="fluent-card-ctrl">
          <button
            type="button"
            className="fluent-action-btn"
            onClick={() => window.dispatchEvent(new CustomEvent('bc:open-backup-import'))}
          >打开导入弹窗…</button>
        </div>
      </div>

      <div className="fluent-card">
        <div className="fluent-card-icon"><Icon name="trash" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">清空本浏览器里的全部 BlockCanvas 数据</div>
          <div className="fluent-card-desc">两段确认，第一次会先问你"要不要先备份"。清完会自动刷新页面。</div>
        </div>
        <div className="fluent-card-ctrl">
          <button type="button" className="fluent-action-btn webdata-danger" disabled={busy} onClick={() => void clearAll()}>
            清空数据
          </button>
        </div>
      </div>
    </>
  );
}
