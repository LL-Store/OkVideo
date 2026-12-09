/**
 * 批量缩略图网格业务场景：把一个或多个视频均匀抽帧拼成网格 JPG。
 *
 * 与工程导出解耦：不落时间线、不进素材库，仅做预览图导出。
 * 参数构造见 ./thumbArgs（纯函数）；本模块负责工具链解析、逐文件 probe
 * 与实际调用 ffmpeg。
 */

import {
  probeMedia,
  runFfmpeg,
  joinPath,
  baseName,
  stripExtension,
} from '../io/native';
import { resolveToolchain } from '../io/tools';
import { buildThumbArgs, type ThumbOptions } from './thumbArgs';

export interface ThumbItemResult {
  input: string;
  output: string;
  ok: boolean;
  log: string;
}

export interface ThumbReport {
  items: ThumbItemResult[];
  okCount: number;
}

/**
 * 批量把 inputs 逐个生成缩略图网格到 outDir，输出文件名沿用源文件主名、追加 `_strip`。
 */
export async function thumbMedia(
  inputs: string[],
  outDir: string,
  options: Partial<ThumbOptions>,
): Promise<ThumbReport> {
  const tool = await resolveToolchain();
  const items: ThumbItemResult[] = [];

  for (const input of inputs) {
    let duration = 0;
    try {
      const probe = await probeMedia(tool.ffprobe, input);
      duration = probe.duration;
    } catch {
      // probe 失败不阻断，按默认间隔继续尝试
    }

    const base = stripExtension(baseName(input)) || 'thumb';
    const output = joinPath(outDir, `${base}_strip.jpg`);
    const args = buildThumbArgs(input, output, { ...options, duration });

    try {
      const result = await runFfmpeg(tool.ffmpeg, args);
      if (result.code === 0) {
        items.push({ input, output, ok: true, log: '' });
      } else {
        items.push({ input, output, ok: false, log: result.log.split('\n').slice(-6).join('\n') });
      }
    } catch (error) {
      items.push({ input, output, ok: false, log: (error as Error).message });
    }
  }

  return { items, okCount: items.filter((item) => item.ok).length };
}
