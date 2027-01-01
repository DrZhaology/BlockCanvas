// BlockCanvas · 保存工程时的素材打包（v0.4.7 第 23 批收尾，从 ipc/project.ts 拆出以守住 400 行红线）
//
// 两种模式：
//   · 旧 / 普通工程（内嵌模式）：沿用 collectSceneAssets，把引用到的素材字节写进 .bcproj；
//   · 方案 R（scene.assetMode==='ref'）：默认一个字节都不复制，只有用户显式「冻结到项目」
//     （projectAssets[].frozen=true）的素材才写进容器；其余仍只存源引用 + 指纹。
import { collectSceneAssets } from './assets';
import { readAssetBytesByName } from './assetRegistry';

export interface PackedAssets {
  scene: unknown;
  assets: { name: string; data: Buffer; mime?: string }[];
  missing: string[];
}

/** 方案 R：只收集显式冻结的素材（从源 / 导出找回 / 上次冻结的容器内按名读取） */
async function collectFrozenAssets(scene: any): Promise<PackedAssets> {
  const out: PackedAssets = { scene, assets: [], missing: [] };
  const seen = new Set<string>();
  const lists = [scene?.projectAssets, scene?.embeddedAssets];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const e of list) {
      if (!e || !e.frozen) continue;
      const name = String(e.name || '').trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const got = await readAssetBytesByName(name);
      if (got?.buf) out.assets.push({ name, data: got.buf, mime: got.mime || e.mime });
      else out.missing.push(name);
    }
  }
  return out;
}

export async function packProjectAssets(scene: any, projectDir: string): Promise<PackedAssets> {
  if (scene?.assetMode === 'ref') return await collectFrozenAssets(scene);

  let sceneToSave = scene;
  let collectedAssets: { name: string; data: Buffer; mime?: string }[] = [];
  let missingAssets: string[] = [];
  try {
    // projectDir 让"相对路径写法"能解析成本机绝对路径（权威路径 srcAbs 缺失时的兜底）
    const collected = collectSceneAssets(scene, { projectDir });
    sceneToSave = collected.scene;
    collectedAssets = collected.assets;
    missingAssets = collected.missing;
  } catch { /* 收集失败就按原样保存，至少不丢工程 */ }
  /**
   * v0.4.7 第 9 批：用户主动「嵌入项目文件」的素材也要进容器。
   * collectSceneAssets() 只收被引用的；嵌入 / 项目素材粘性名单（projectAssets）也按此补齐。
   */
  try {
    const sc = scene as { embeddedAssets?: { name?: string }[]; projectAssets?: { name?: string }[] };
    const embedded = [...(sc?.embeddedAssets ?? []), ...(sc?.projectAssets ?? [])];
    for (const e of embedded) {
      const nm = String(e?.name ?? '').trim();
      if (!nm || collectedAssets.some((a) => a.name === nm)) continue;
      const got = await readAssetBytesByName(nm);
      if (!got?.buf) { missingAssets.push(nm); continue; }
      collectedAssets.push({ name: nm, data: got.buf, mime: got.mime });
    }
  } catch { /* 补嵌失败不影响主存盘 */ }
  return { scene: sceneToSave, assets: collectedAssets, missing: missingAssets };
}
