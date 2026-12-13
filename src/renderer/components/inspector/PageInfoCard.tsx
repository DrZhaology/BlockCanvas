// BlockCanvas · 属性面板「页面 → 页面信息」卡片（v0.4.7 第 20 批）
//
// 用户原话：
//   「右侧菜单——属性——页面：这里新增功能：加入可以修改 title，页面描述，文件名称（导出后
//    .html 前面的前缀），favicon 的修改项，favicon 的修改是直接链接一个图片即可。有 favicon
//    的网页项目，标题栏的前面本来修改项目名称的铅笔图标就变成设置的 favicon。」
//
// 所以这张卡片管的是"**导出的那个网页**长什么样"，四样东西一一对应 HTML 的 <head>：
//   标题   → <title>
//   描述   → <meta name="description">
//   文件名 → 导出时的相对路径（页面标题栏"导出为 xxx.html"用的就是它）
//   favicon→ <link rel="icon">（本机图片绝对路径，或一个 http(s) 地址）
//
// ⚠ 为什么四项都不写进 quickCss：
//   quickCss 是"body 的 CSS 属性"，导出时会变成一条 body 规则。
//   这四项是 <head> 里的**元信息**，跟 CSS 是两条完全不同的管线（语义、位置、去重方式都不同），
//   混进去会导出成 body { title: xxx } 这种垃圾。
//   数据落在 `ScenePage.title/desc/icon`（见 src/shared/scenePages.ts），导出侧读同一套字段。
//
// ⚠ 为什么这里用 collectPages 而不是直接读 scene.pages：
//   单页工程（老工程）根本没有 pages 字段，页面元信息是第一次设置时由 collectPages 凭空
//   造出那唯一一页再写进去的 —— 直接读 scene.pages 会让"刚设的标题"下一帧就看不见。

import { useState } from 'react';
import { useScene } from '@store/sceneStore';
import type { SceneGraph } from '@lib/types';
import { activePageIdOf, collectPages } from '@shared/scenePages';
import { normalizeRelPath } from '@shared/siteMap';
import { normalizeSlashes } from '@lib/mediaPath';
import { bcImgRef } from '@lib/bcImgRef';
import { HelpButton } from '../HelpButton';
import { Icon } from '../Icon';

const CARD_HELP =
  '这四项决定**导出的网页**在浏览器里怎么显示（都在 HTML 的 <head> 里），' +
  '不影响编辑器里的页名。\n\n' +
  '· 标题：浏览器标签页上显示的那句话。留空 = 用页名。\n' +
  '· 描述：搜索引擎结果里标题下面那段摘要。留空 = 不输出这一行。\n' +
  '· 文件名：导出后这个页面的路径（就是 .html 前面的前缀）。\n' +
  '· favicon：浏览器标签页最左边那个小图标。可以选本机图片，也可以填一个网络地址；' +
  '留空 = 用全局 favicon。';

const TITLE_HELP =
  '【页面标题（<title>）】\n\n' +
  '就是浏览器标签页上显示的文字，也是搜索引擎结果里那一行蓝色的标题。\n' +
  '留空 = 用页栏上的页名。\n\n' +
  '标题和页名分开是有意的：页名是给"你在编辑器里认页"用的，可以说「首页」；' +
  '标题是给访客看的，一般写成「某某公司 · 官网首页」。';

const DESC_HELP =
  '【页面描述（<meta name="description">）】\n\n' +
  '搜索引擎（Google / Bing / 百度）抓取这一页时，会把这段文字当作搜索结果里' +
  '标题下面那段摘要显示。\n\n' +
  '· 建议 60~160 个字，写清"这一页是做什么的"；\n' +
  '· 留空 = 不输出这一行（搜索引擎会自己从正文里摘一段，通常不如你写的好）。';

const PATH_HELP =
  '【文件名 / 导出路径】\n\n' +
  '这是这一页在导出的网站目录里的位置，也就是网址最后的 .html 部分。\n' +
  '· `index.html` = 网站首页（打开目录默认就显示它）；\n' +
  '· `about.html` = 关于我们；\n' +
  '· 可以带子目录：`pages/about.html`（导出时会自动建好 pages 文件夹）。\n\n' +
  '留空 / 写非法字符都不怕：保存时会自动整理成合法路径并补上 .html。';

const ICON_HELP =
  '【favicon（标签页小图标）】\n\n' +
  '两种写法都行：\n' +
  '· 选本机图片：导出时程序会把这张图拷进素材目录，网页里用相对路径引用' +
  '（推荐 —— 整个网站目录搬到哪都能显示）；\n' +
  '· 填网络地址：以 http:// 或 https:// 开头的图片链接，只要访客能上网就能显示。\n\n' +
  '页面自己设了就用这一页的；没设就用"网站结构 → 代办"里的全局 favicon；' +
  '两处都没有就不输出图标（浏览器会显示它自己的默认图标）。';

/** 当前页（走 shared 的同一套规则：单页工程 = 那一页；多页 = activePageId 那页） */
function currentPage(scene: SceneGraph) {
  const pages = collectPages(scene);
  const id = activePageIdOf(scene);
  return pages.find((p) => p.id === id) ?? pages[0];
}

export function PageInfoCard() {
  // ⚠ 所有 hook 都必须写在任何 early return 之前 ——
  //   本项目踩过 React #310（"Rendered more hooks than during the previous render"）：
  //   条件 return 插在 hook 中间会让两次渲染的 hook 数量不同，整个 App 直接白屏。
  const pageId = useScene((s) => activePageIdOf(s.scene));
  const pageName = useScene((s) => currentPage(s.scene)?.name ?? '');
  const pagePath = useScene((s) => currentPage(s.scene)?.path ?? '');
  const pageTitle = useScene((s) => currentPage(s.scene)?.title ?? '');
  const pageDesc = useScene((s) => currentPage(s.scene)?.desc ?? '');
  const pageIcon = useScene((s) => currentPage(s.scene)?.icon ?? '');
  const setPageMeta = useScene((s) => s.setPageMeta);
  const renamePage = useScene((s) => s.renamePage);
  const beginStyleEdit = useScene((s) => s.beginStyleEdit);
  const endStyleEdit = useScene((s) => s.endStyleEdit);
  // 文件名与 favicon 地址都是"输完再提交"的：键入过程只进本地草稿，
  // 失焦 / 回车才写进工程（否则每敲一个字就改一次导出路径，多页工程的页间链接会跟着抖）。
  const [pathDraft, setPathDraft] = useState<string | null>(null);
  const [iconUrl, setIconUrl] = useState('');
  const [picking, setPicking] = useState(false);

  const shownPath = pathDraft ?? pagePath;
  const urlDraft = iconUrl.trim();
  const urlBad = urlDraft !== '' && !/^https?:\/\//i.test(urlDraft);

  /** 文件名提交：整成合法相对路径（补 .html、去非法字符、允许子目录）后写回页表 */
  const commitPath = () => {
    if (pathDraft === null) return;
    const raw = pathDraft;
    setPathDraft(null);
    const next = normalizeRelPath(raw, { ensureHtml: true, fallback: pagePath || 'index.html' });
    if (next === pagePath) return;
    renamePage(pageId, { path: next });
  };

  /** 选本机图标：记**绝对路径**（正斜杠），导出时由主进程按它拷进素材目录 */
  const pickIcon = async () => {
    if (picking) return;
    setPicking(true);
    try {
      const res = await window.bc.pickImageSrc('abs');
      if (!res?.ok || !res.path) return;
      setPageMeta(pageId, { icon: normalizeSlashes(res.path) });
    } finally {
      setPicking(false);
    }
  };

  /** 网络地址提交：只认 http(s)，其它写法写进去导出后也加载不出来，先在界面上拦住 */
  const commitIconUrl = () => {
    if (urlDraft === '' || urlBad) return;
    setPageMeta(pageId, { icon: urlDraft });
    setIconUrl('');
  };

  return (
    <>
      <div className="bc-pinfo-head">
        <span>页面信息</span>
        <HelpButton title="页面信息" content={CARD_HELP} />
      </div>
      <div className="bc-pinfo-hint">
        这四项写进导出网页的 head：标签页标题、搜索结果摘要、网址里的文件名、标签页小图标。
      </div>

      {/* ① 标题（<title>）—— placeholder = 页名，让"留空会用什么"一眼可见 */}
      <div className="prop-row page-prop-row">
        <div className="prop-row-header">
          <span>
            标题
            <HelpButton title="页面标题（title）" content={TITLE_HELP} />
          </span>
        </div>
        <div className="prop-row-body bc-pinfo-body">
          <input
            type="text"
            className="bc-pinfo-input"
            value={pageTitle}
            placeholder={`默认用页名：${pageName || '首页'}`}
            spellCheck={false}
            // 会话式提交：focus/blur 之间只压一个撤销检查点（见 sceneStore.setPageMeta）
            onFocus={beginStyleEdit}
            onChange={(e) => setPageMeta(pageId, { title: e.target.value })}
            onBlur={endStyleEdit}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          />
        </div>
      </div>

      {/* ② 页面描述（<meta name="description">） */}
      <div className="prop-row page-prop-row">
        <div className="prop-row-header">
          <span>
            页面描述
            <HelpButton title="页面描述（description）" content={DESC_HELP} />
          </span>
        </div>
        <div className="prop-row-body bc-pinfo-body">
          <textarea
            className="bc-pinfo-desc"
            rows={2}
            value={pageDesc}
            placeholder="搜索引擎结果里显示的摘要（60~160 字，留空 = 不输出）"
            spellCheck={false}
            onFocus={beginStyleEdit}
            onChange={(e) => setPageMeta(pageId, { desc: e.target.value })}
            onBlur={endStyleEdit}
          />
        </div>
      </div>

      {/* ③ 文件名（导出路径）：失焦 / 回车才提交，避免边打字边改页表把页间链接搞乱 */}
      <div className="prop-row page-prop-row">
        <div className="prop-row-header">
          <span>
            文件名
            <HelpButton title="文件名 / 导出路径" content={PATH_HELP} />
          </span>
        </div>
        <div className="prop-row-body bc-pinfo-body">
          <input
            type="text"
            className="bc-pinfo-input"
            value={shownPath}
            placeholder="index.html"
            spellCheck={false}
            onChange={(e) => setPathDraft(e.target.value)}
            onBlur={commitPath}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              // Esc = 放弃这次改动（回到工程里真正的路径）
              else if (e.key === 'Escape') { setPathDraft(null); e.currentTarget.blur(); }
            }}
          />
          <div className="bc-pinfo-sub">
            导出为 <b>{pagePath || 'index.html'}</b>
            {pagePath.includes('/') ? '（含子目录，导出时自动建文件夹）' : ''}
          </div>
        </div>
      </div>

      {/* ④ favicon：选择按钮 + 只读路径 + 网络地址输入 + 清除 */}
      <div className="prop-row page-prop-row">
        <div className="prop-row-header">
          <span>
            favicon
            <HelpButton title="favicon（标签页小图标）" content={ICON_HELP} />
          </span>
        </div>
        <div className="prop-row-body bc-pinfo-body">
          <div className="bc-pinfo-icon-line">
            <button
              className="btn-mini"
              onClick={pickIcon}
              disabled={picking}
              title="选一张本机图片当这一页的标签页图标（导出时会拷进素材目录）"
            >
              {picking ? '选择中…' : '选择图标…'}
            </button>
            {/* 只读显示：本机绝对路径或 http(s) 地址 —— 导出侧认的就是这个字符串 */}
            {pageIcon && <img className="bc-pinfo-icon-shot" src={bcImgRef(pageIcon)} alt="" title={pageIcon} />}
            <span className={'bc-pinfo-icon-path' + (pageIcon ? '' : ' is-empty')} title={pageIcon || '未设置'}>
              {pageIcon || '未设置（用全局 favicon）'}
            </span>
            {pageIcon !== '' && (
              <button
                className="btn-mini bc-pinfo-clear"
                onClick={() => setPageMeta(pageId, { icon: '' })}
                title="清除这一页的图标（改回用全局 favicon）"
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </div>
          <div className="bc-pinfo-icon-url">
            <input
              type="text"
              className="bc-pinfo-input"
              value={iconUrl}
              placeholder="或用网络地址：https://example.com/favicon.ico"
              spellCheck={false}
              onChange={(e) => setIconUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') commitIconUrl(); }}
              title="填 http(s) 开头的图片链接，回车生效"
            />
            <button
              className="btn-mini"
              onClick={commitIconUrl}
              disabled={urlDraft === '' || urlBad}
              title="把这个网络地址设为这一页的 favicon"
            >
              用网络地址
            </button>
          </div>
          {urlBad && (
            <div className="bc-pinfo-warn">
              <Icon name="warning" size={12} /> 要 http:// 或 https:// 开头的地址，否则导出后加载不出来。
            </div>
          )}
          <div className="bc-pinfo-tip">
            导出的网页会把图标拷进素材目录；没设置就用全局 favicon（在网站结构页的「代办」里设）。
          </div>
        </div>
      </div>
    </>
  );
}
