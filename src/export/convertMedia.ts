/**
 * 媒体转格式业务场景：把一个或多个媒体文件批量重编码到指定目录。
 *
 * 与工程导出解耦：不落时间线、不进素材库，仅做容器 / 编码器转换。
 * 参数构造见 ./convertArgs（纯函数）；本模块负责工具链解析、逐文件 probe
 * 与实际调用 ffmpeg。
 */

import {
  probeMedia,
  runFfmpeg,
  joinPath,
  baseName,
  stripExtension,
  type MediaProbe,
} from '../io/native';
import { resolveToolchain } from '../io/tools';
import {
  buildConvertArgs,
  CONVERT_FORMATS,
  type ConvertFormat,
} from './convertArgs';

export { CONVERT_FORMATS, type ConvertFormat };

export interface ConvertItemResult {
  input: string;
  output: string;
  ok: boolean;
  log: string;
}

export interface ConvertReport {
  items: ConvertItemResult[];
  okCount: number;
}

/**
 * 批量把 inputs 逐个转码到 outDir，输出文件名沿用源文件主名、扩展名按目标格式。
 */
export async function convertMedia(
  inputs: string[],
  outDir: string,
  format: ConvertFormat,
): Promise<ConvertReport> {
  const tool = await resolveToolchain();
  const meta = CONVERT_FORMATS.find((item) => item.id === format) ?? CONVERT_FORMATS[0];
  const items: ConvertItemResult[] = [];

  for (const input of inputs) {
    let probe: MediaProbe = { duration: 0, width: 0, height: 0, hasVideo: false, hasAudio: true };
    try {
      probe = await probeMedia(tool.ffprobe, input);
    } catch {
      // probe 失败不阻断，按默认元数据继续尝试转码
    }

    const base = stripExtension(baseName(input)) || 'converted';
    const output = joinPath(outDir, `${base}.${meta.ext}`);
    const args = buildConvertArgs(input, output, format, probe);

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
