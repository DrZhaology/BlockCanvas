// ============================================================================
// BlockCanvas · 网站结构页底部的「代办」菜单（v0.4.7 第 20 批）
// ----------------------------------------------------------------------------
// 用户原话：
//   「然后左侧内容的文件编辑器的下方再做一个菜单，这个菜单也是能上下调整高度，
//     同时能完全折叠和展开。这个菜单我叫代办菜单。这个地方基本什么可能都会放，先放下面的
//     这些东西：
//     a. 设置全局 favicon……设置了全局的 favicon，HTML 页面也要对应的前面的图标改成 favicon。
//     b. 设置静态资源的统一放置位置：这个地方前三个不可以修改，后两个是选择框。
//        图片资源 assets/images；音频 assets/audio；视频 assets/video；
//        JavaScript / CSS 可以改（比如 src/js、src/css）。
//        如果想要更高的自由度，附近放一个"开启自由放置资源"的按钮，
//        之后默认程序把所有静态资源放到根目录下的 temp 文件夹，可以自由移动文件位置。」
//
// 为什么这块单独一个组件：它只跟 `scene.site` 打交道，和文件列表那套选择/撤销
// 一点关系都没有；混在 SiteExplorer 里会让那个文件更难看懂。
//
// ⚠ 「全局 favicon」不是浏览器的全局概念：HTML 没有全局图标，每页各自
//   `<link rel="icon">`，没写才回退请求 `/favicon.ico`。我们的"全局"= 给所有
//   **没单独设置图标**的页面都写同一条 link（优先级：单页 > 全局 > 回退），
//   导出时这张图会按素材机制拷进导出目录（见 siteExport 的 iconRef）。
// ============================================================================
import { useMemo, useState } from 'react';
import { useScene } from '@store/sceneStore';
import { siteOf, normalizeDirPath, type SiteDirs } from '@shared/siteMap';
import { showToast } from '@lib/toast';
import { bcImgRef } from '@lib/bcImgRef';

/** 可改的那两个目录的可选值（用户给的例子就是这两套） */
const JS_DIR_OPTIONS = ['assets/js', 'src/js'];
const CSS_DIR_OPTIONS = ['assets/css', 'src/css'];

const DIR_ROWS: { key: keyof SiteDirs; label: string; locked: boolean; options: string[] }[] = [
  { key: 'image', label: '图片资源', locked: true, options: [] },
  { key: 'audio', label: '音频资源', locked: true, options: [] },
  { key: 'video', label: '视频资源', locked: true, options: [] },
  { key: 'font', label: '字体资源', locked: true, options: [] },
  { key: 'file', label: '其他文件', locked: true, options: [] },
  { key: 'js', label: 'JavaScript', locked: false, options: JS_DIR_OPTIONS },
  { key: 'css', label: 'CSS', locked: false, options: CSS_DIR_OPTIONS }
];

export function SiteTodo() {
  const scene = useScene((s) => s.scene);
  const setSite = useScene((s) => s.setSite);
  const site = useMemo(() => siteOf(scene), [scene]);
  const [picking, setPicking] = useState(false);
  /** 手动切到"自定义"的那几个目录（值 = 正在编辑的草稿） */
  const [custom, setCustom] = useState<Partial<Record<keyof SiteDirs, string>>>({});

  const pickIcon = async () => {
    if (picking) return;
    setPicking(true);
    try {
      const r = await window.bc.pickImageSrc('abs');
      if (!r?.ok || !r.path) return;
      setSite({ globalIcon: String(r.path).replace(/\\/g, '/') });
      showToast('已设置全局图标（没单独设置图标的页面都会用它）');
    } finally {
      setPicking(false);
    }
  };

  const commitDir = (key: keyof SiteDirs, value: string) => {
    const dir = normalizeDirPath(value, site.dirs[key]);
    if (!dir || dir === site.dirs[key]) return;
    setSite({ dirs: { ...site.dirs, [key]: dir } });
    setCustom((c) => ({ ...c, [key]: undefined }));
  };

  return (
    <div className="sitex-todo">
      {/* ── 全局 favicon ── */}
      <div className="sitex-todo-col">
        <div className="sitex-todo-title">
          全局网站图标（favicon）
          <span className="sitex-q" title="单页设置的图标优先；这里只决定没单独设置的那些页面。">?</span>
        </div>
        <div className="sitex-todo-row">
          {site.globalIcon ? (
            <>
              <img
                className="sitex-fav"
                src={bcImgRef(site.globalIcon)}
                alt=""
              />
              <span className="sitex-fav-path" title={site.globalIcon}>{site.globalIcon}</span>
              <button className="sitex-op" onClick={pickIcon} disabled={picking}>换一张</button>
              <button className="sitex-op" onClick={() => setSite({ globalIcon: '' })}>清除</button>
            </>
          ) : (
            <>
              <button className="sitex-op is-primary" onClick={pickIcon} disabled={picking}>
                {picking ? '选择中…' : '选择图标文件…'}
              </button>
              <span className="sitex-todo-hint">支持 png / ico / svg；没单独设置图标的页面会用它</span>
            </>
          )}
        </div>
      </div>

      {/* ── 静态资源目录 ── */}
      <div className="sitex-todo-col is-wide">
        <div className="sitex-todo-title">
          静态资源统一放置位置
          <span className="sitex-q" title="前三个是导出目录的固定约定，不可修改；后两个可选。">?</span>
        </div>
        <div className="sitex-dirs">
          {DIR_ROWS.map((r) => {
            const editing = custom[r.key] !== undefined;
            const isCustomValue = !r.locked && !r.options.includes(site.dirs[r.key]);
            return (
              <div className="sitex-dir-row" key={r.key}>
                <span className="sitex-dir-label">{r.label}</span>
                {r.locked ? (
                  <span className="sitex-dir-locked" title="固定约定，不能改">{site.dirs[r.key]}</span>
                ) : editing || isCustomValue ? (
                  <input
                    className="sitex-dir-custom"
                    autoFocus
                    defaultValue={custom[r.key] ?? site.dirs[r.key]}
                    placeholder="例如 static/css"
                    onBlur={(e) => commitDir(r.key, e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                  />
                ) : (
                  <select
                    className="sitex-dir-select"
                    value={site.dirs[r.key]}
                    onChange={(e) => {
                      if (e.target.value === '__custom__') { setCustom((c) => ({ ...c, [r.key]: site.dirs[r.key] })); return; }
                      commitDir(r.key, e.target.value);
                    }}
                  >
                    {r.options.map((o) => <option key={o} value={o}>{o}</option>)}
                    <option value="__custom__">自定义…</option>
                  </select>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ── 自由放置 ── */}
      <div className="sitex-todo-col">
        <div className="sitex-todo-title">自由放置资源</div>
        <label className="sitex-switch">
          <input
            type="checkbox"
            checked={site.freePlace}
            onChange={(e) => {
              setSite({ freePlace: e.target.checked });
              showToast(e.target.checked
                ? '已开启：之后新导入的素材会放到根目录 temp/，可以自由挪'
                : '已关闭：素材按上面的目录自动归类');
            }}
          />
          <span>开启自由放置资源</span>
        </label>
        <div className="sitex-todo-hint">
          {site.freePlace
            ? '新素材一律落在 temp/，位置由你决定；文件在工程目录里搬来搬去，导出时会按它的实际位置写相对路径，引用失效时还会按文件名找回来。'
            : '关闭时素材按类型自动归到上面的目录。'}
        </div>
      </div>

      {/* ── 说明 ── */}
      <div className="sitex-todo-col is-muted">
        <div className="sitex-todo-title">说明</div>
        <div className="sitex-todo-hint">
          导出的网站会把素材拷到上面配置的目录里，而且不再询问"要不要导出素材"。
          图片 / 音频 / 视频这三个目录是导出约定，不允许修改。
        </div>
      </div>
    </div>
  );
}
