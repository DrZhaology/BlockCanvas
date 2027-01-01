// ============================================================================
// BlockCanvas · 媒体编码探测 IPC（v0.4.7 第 13 批从 ipc/project.ts 拆出）
// ----------------------------------------------------------------------------
// 为什么单独一个域：`ipc/project.ts` 已经贴着 400 行红线（probe-arch 有硬约束），
// 而"探测视频编码"跟工程/会话/备份的读写**没有关系** —— 它是媒体能力查询，
// 顺手也能被别的地方复用（预览、导出前检查）。拆出去两边都干净。
//
// 语义没变（R6-18 定的三条）：
//   ① 读不出来 → 'unknown'，调用方**照常尝试播放**（绝不误杀正常视频）；
//   ② 只有明确不支持的编码（HEVC / 杜比视界 …）才返回 'unsupported' 并给转码建议；
//   ③ 返回的 codecs 是容器头里真实读到的四字码，供界面显示与排查。
// ============================================================================
import { app, ipcMain } from 'electron';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { dataRoot } from '../userData';
import { resolveCachedAsset } from '../assets';
import { isAbsolutePathAny } from '../paths';
import { probeCodec, codecAdvice } from '../codecProbe';

export function registerMediaIpc(): void {
  /**
   * 媒体编码探测 —— 挂载 `<video>` **之前**先问一句"这个编码现在能解吗"。
   *
   * 为什么需要：Chromium 遇到不带的编码（HEVC / 杜比视界 / 10bit H.264）会打
   * `ffmpeg_common.cc Unsupported pixel format: -1` 并白屏。那条日志来自**原生解码器**，
   * JS 侧屏蔽不了 —— 唯一能"根治"的办法就是别让它有机会尝试：先读容器头，
   * 确定解不了就根本不挂 <video>。
   *
   * 路径可以三种写法：绝对路径 / 工程相对路径（按 data/projects 与 data 依次试）/
   * `bc-img://file/...`（网页端素材引用）。找不到就返回 unknown。
   */
  ipcMain.handle('media:probe-codec', (_evt, filePath: string) => {
    try {
      const decoded = decodeURIComponent(String(filePath ?? ''));
      /**
       * v0.4.7 第 14 批：素材库插入的视频写的是 `bc-img://asset/<名字>`。
       * 以前只剥 `bc-img://file/`，asset 前缀原样留下 → 永远找不到文件 → 探测结果恒为
       * unknown（HEVC 素材于是真的白屏，而不是弹「编码不支持」）。这里两种前缀都认。
       */
      let raw = decoded.replace(/^bc-img:\/\/(file|asset)\//i, '');
      if (/^bc-img:\/\/asset\//i.test(decoded)) {
        const hit = resolveCachedAsset(raw);
        if (hit) raw = hit;
      }
      let p = raw;
      if (!isAbsolutePathAny(p)) {
        const clean = p.replace(/^\.?\/+/, '');
        const cands = [join(dataRoot(), 'projects', clean), join(dataRoot(), clean), join(app.getAppPath(), clean)];
        for (const c of cands) if (existsSync(c)) { p = c; break; }
      }
      const ext = (p.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
      const r = probeCodec(p, ext);
      return { ok: true, ...r, advice: r.result === 'unsupported' ? codecAdvice(r.codecs) : '' };
    } catch (e) {
      // 探测本身失败永远不该阻塞播放
      return { ok: false, result: 'unknown', codecs: [], advice: '', error: String(e) };
    }
  });
}