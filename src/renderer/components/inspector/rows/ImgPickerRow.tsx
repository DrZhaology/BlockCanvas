// BlockCanvas · 图片路径行（v0.4.7 第 20 批重做：两态 + 只读绝对路径 + 导出写法二选一）
//
// 用户这一轮的原话：
//   「你会看到这三个按钮有一个文字单独换行了，这是在最窄宽度下，请你修复。」
//   「然后你把这两个按钮精简成两个：本地路径、网络url。网络url不变，需要填写 https 或者
//     http 开头的链接，切换到网络 URL 的时候原来的路径清除（网络 URL 切换到本地路径的时候
//     也要清除）。」
//   「本地路径设置的时候，只保留一个核心的选择图片按钮，地址栏先不写。选择完成后，显示一个
//     信息（不可修改），就是图片在电脑的绝对路径，然后下方再出现两个按钮：导出时使用相对路径
//     （加上推荐两个字）、使用绝对路径。并且你要用小 ? 说明绝对路径的优点就是这个 html 无论
//     在本机怎么移动图片都能正常显示。相对路径则是网站项目的最好选择……并且你要说明情况本地的
//     file 协议图片等多媒体资源可能不显示。」
//
// 所以这里的交互是三步，别再退回"一堆输入框"的老样子：
//   ① 顶上只有两个状态：本地路径 / 网络 URL（切换即清空，避免两种写法混在一起）；
//   ② 本地态只给一颗「选择本地图片…」，选完把**电脑上的绝对路径**只读地摆出来；
//   ③ 下面两个按钮决定"导出时写成哪种"：相对路径（推荐）/ 绝对路径。
//
// ⚠ 数据模型没变（见 lib/mediaPath.ts）：
//     attrs.src      —— 写进 HTML 的那个字符串（给人看/给人改）
//     attrs.srcAbs   —— 权威路径，永远是本机绝对路径（画布预览、打包、导出找文件全认它）
//     attrs.srcMode  —— relative / absolute / url
//   导出时相对路径那一档仍会**按导出目录重算一遍**（main/siteWriter.ts），
//   所以"导出的 HTML 双击就能看到图"这条老承诺照旧。

import { useState } from 'react';
import { useScene, findNode } from '@store/sceneStore';
import { Icon } from '../../Icon';
import { HelpButton } from '../../HelpButton';
import { getProjectDir } from '@lib/projectDir';
import {
  isUrlLike, normalizeSlashes, resolveToAbsolute, toRelativeFrom
} from '@lib/mediaPath';

/** 本地态下"导出时写成哪种" */
type SubMode = 'rel' | 'abs';

const SUB_TIP =
  '【导出时写成哪种写法】\n\n' +
  '· 相对路径（推荐）：\n' +
  '  例如 ./assets/images/pic.png。图片跟着导出的文件夹一起走，' +
  '  整个网站目录搬到服务器、拷贝给同事、放到子目录里都能正常显示。\n' +
  '  这是网站项目的正确做法。\n\n' +
  '· 绝对路径：\n' +
  '  例如 D:/pics/pic.png。\n' +
  '  优点：这个 html 不管被你移到本机哪个目录，只要图片还在 D:/pics 就照样能显示。\n' +
  '  缺点：换台电脑、发给别人、上传到服务器就全断（那台机器上没有 D:/pics）。\n\n' +
  '⚠ file:// 提示：\n' +
  '  本地绝对路径（以及部分本地媒体）在浏览器里双击打开 html（file:// 协议）时，' +
  '  受同源安全限制可能不显示（尤其是跨盘符、或 Chrome/Edge 的严格模式）。' +
  '  编辑器内是走了自己的协议强行预览的，所以画布上看得到不代表导出后看得到。\n' +
  '  要"双击就能看"，请用相对路径。';

const URL_TIP =
  '【网络地址】\n\n' +
  '必须以 http:// 或 https:// 开头，例如 https://example.com/pic.jpg。\n' +
  '只要打开网页的电脑能上网，本地双击和部署上线都能显示。';

export function ImgPickerRow(props: { elementId: string }) {
  const updateAttr = useScene((s) => s.updateAttr);
  const scene = useScene((s) => s.scene);
  const element = findNode(scene.root, props.elementId);
  const currentSrc = String(element?.attrs?.src ?? '');
  const currentAbs = String(element?.attrs?.srcAbs ?? '');
  const projDir = getProjectDir();

  // 顶上的两态：从现有值推断（URL 就是 URL，其余都算本地）
  const [mode, setMode] = useState<'local' | 'url'>(() => (isUrlLike(currentSrc) ? 'url' : 'local'));
  const [picking, setPicking] = useState(false);

  const absShown = currentAbs || (currentSrc && !isUrlLike(currentSrc) ? resolveToAbsolute(currentSrc, projDir) : '');
  // 本地写法现在是什么档：模型里记了 srcMode 就信它，否则看写出来像不像绝对路径
  const sub: SubMode = element?.attrs?.srcMode === 'relative'
    ? 'rel'
    : element?.attrs?.srcMode === 'absolute'
      ? 'abs'
      : (/^[a-zA-Z]:[\\/]/.test(currentSrc) || currentSrc.startsWith('\\\\') || currentSrc.startsWith('file://') ? 'abs' : 'rel');

  /** 按"要写的档"把权威绝对路径翻译成 HTML 里那个字符串 */
  const writeAbs = (abs: string, want: SubMode) => {
    updateAttr(props.elementId, 'srcAbs', abs);
    if (want === 'abs' || !projDir) {
      updateAttr(props.elementId, 'src', abs);
      updateAttr(props.elementId, 'srcMode', 'absolute');
      return;
    }
    const r = toRelativeFrom(abs, projDir);
    if (r.crossDrive) {
      // 跨盘符没法相对：只能留绝对，界面上的黄色提示会说明原因
      updateAttr(props.elementId, 'src', abs);
      updateAttr(props.elementId, 'srcMode', 'absolute');
      return;
    }
    updateAttr(props.elementId, 'src', r.rel);
    updateAttr(props.elementId, 'srcMode', 'relative');
  };

  /** 清空（两态互切时用：按用户要求，切换就清掉原来的写法） */
  const clearSrc = () => {
    updateAttr(props.elementId, 'src', '');
    updateAttr(props.elementId, 'srcAbs', '');
    updateAttr(props.elementId, 'srcMode', '');
  };

  const switchMode = (next: 'local' | 'url') => {
    if (next === mode) return;
    clearSrc();
    setMode(next);
  };

  const pickImage = async () => {
    if (picking) return;
    setPicking(true);
    try {
      // 一律要绝对路径：显示用它、导出重算也用它
      const res = await window.bc.pickImageSrc('abs');
      if (!res?.ok || !res.path) return;
      writeAbs(normalizeSlashes(res.path), sub);
    } finally {
      setPicking(false);
    }
  };

  const switchSub = (next: SubMode) => {
    if (next === sub) return;
    if (!absShown) return;
    writeAbs(absShown, next);
  };

  const urlBad = mode === 'url' && !!currentSrc && !/^https?:\/\//i.test(currentSrc);

  return (
    <div className="prop-row">
      <div className="prop-row-header">
        <span>
          图片路径 (src)
          <HelpButton title="图片路径说明" content={SUB_TIP} />
        </span>
      </div>

      {/* ① 两态切换：单独一行，按钮等分宽度 —— 最窄宽度下也不会把文字挤成两行 */}
      <div className="img-mode-seg">
        <button
          className={'img-mode-btn' + (mode === 'local' ? ' active' : '')}
          onClick={() => switchMode('local')}
        >
          本地路径
        </button>
        <button
          className={'img-mode-btn' + (mode === 'url' ? ' active' : '')}
          onClick={() => switchMode('url')}
        >
          网络 URL
        </button>
        <HelpButton title="网络地址" content={URL_TIP} />
      </div>

      {mode === 'url' ? (
        <>
          <div className="prop-row-body">
            <input
              type="text"
              value={currentSrc}
              placeholder="https://example.com/image.png"
              onChange={(e) => {
                const v = e.target.value;
                updateAttr(props.elementId, 'src', v);
                updateAttr(props.elementId, 'srcMode', v ? 'url' : '');
                updateAttr(props.elementId, 'srcAbs', v);
              }}
            />
          </div>
          {urlBad && (
            <div className="img-hint is-warn">
              <Icon name="warning" size={12} /> 这个地址不是 http(s) 开头，导出后在浏览器里不会被当成网络图片。
            </div>
          )}
        </>
      ) : absShown ? (
        <>
          {/* ② 只读地摆出"电脑上的绝对路径" */}
          <div className="img-abs-line" title={absShown}>
            <span className="img-abs-tag">本机绝对路径</span>
            <span className="img-abs-path">{absShown}</span>
          </div>
          {/* ③ 导出时写成哪种 */}
          <div className="img-mode-seg is-sub">
            <button
              className={'img-mode-btn' + (sub === 'rel' ? ' active' : '')}
              onClick={() => switchSub('rel')}
              title="图片跟着导出的网站目录一起走：搬到哪、发给谁都能显示"
            >
              相对路径
              <span className="img-rec">推荐</span>
            </button>
            <button
              className={'img-mode-btn' + (sub === 'abs' ? ' active' : '')}
              onClick={() => switchSub('abs')}
              title="写死本机路径：本机怎么移动这个 html 都能显示，但换电脑就断"
            >
              绝对路径
            </button>
            <HelpButton title="相对路径 / 绝对路径怎么选" content={SUB_TIP} />
          </div>
          <button className="img-pick-again" onClick={pickImage} disabled={picking}>
            换一张图片…
          </button>
          {sub === 'abs' && (
            <div className="img-hint is-warn">
              <Icon name="warning" size={12} /> 绝对路径换电脑/发给别人会看不到图；本地 media 资源在 file:// 协议下也可能不显示。
            </div>
          )}
        </>
      ) : (
        <>
          {/* 还没选图：只留一颗核心按钮，不摆地址栏 */}
          <button className="img-pick-main" onClick={pickImage} disabled={picking}>
            {picking ? '选择中…' : '选择本地图片…'}
          </button>
        </>
      )}
    </div>
  );
}