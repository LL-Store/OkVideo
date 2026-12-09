/**
 * 定格帧（Hold Frame）：从视频片段指定的源时间截一张静帧图片，作为可入库的 image 素材。
 *
 * 时间线侧再复用 replaceClip 把原片段原地换成这张静帧——整段保留原时长、位置、
 * 变换与滤镜，只把动态画面固定成那一帧。
 */

import type { Clip, MediaAsset } from '@/types';
import { importMediaFiles } from './library';
import { resolveToolchain } from '@/io/tools';
import { sourceTimeAt } from '@/timeline/freeze';
import {
  ensureDir,
  isNative,
  joinPath,
  runFfmpeg,
  stripExtension,
  tempRoot,
} from '@/io/native';

export { sourceTimeAt };

export interface FreezeResult {
  asset: MediaAsset | null;
  failure: string | null;
}

/** 截取单个视频片段在 sourceTime 处的静帧 PNG，并探测成图片素材 */
export async function freezeFrameAt(clip: Clip, sourceTime: number): Promise<FreezeResult> {
  if (!isNative()) {
    return { asset: null, failure: '浏览器预览模式不支持定格帧，请使用桌面版' };
  }

  const tool = await resolveToolchain();
  const temp = await tempRoot();
  await ensureDir(temp);
  const safeName =
    stripExtension(clip.name).replace(/[^\w一-龥-]+/g, '_') || 'frame';
  const output = joinPath(temp, `freeze-${Date.now()}-${safeName}.png`);
  const seek = Math.max(0, sourceTime).toFixed(3);

  try {
    const result = await runFfmpeg(tool.ffmpeg, [
      '-y',
      '-ss',
      seek,
      '-i',
      clip.source,
      '-frames:v',
      '1',
      '-q:v',
      '2',
      output,
    ]);
    if (result.code !== 0) {
      return {
        asset: null,
        failure: `${clip.name}：${result.log.split('\n').slice(-1)[0] || '截取静帧失败'}`,
      };
    }

    const { assets, failures } = await importMediaFiles([output]);
    if (!assets.length) {
      return { asset: null, failure: `${clip.name}：${failures[0] ?? '静帧图片读取失败'}` };
    }
    const asset: MediaAsset = { ...assets[0], name: `${safeName} 定格`, hasAudio: false };
    return { asset, failure: null };
  } catch (error) {
    return { asset: null, failure: `${clip.name}：${(error as Error).message}` };
  }
}
