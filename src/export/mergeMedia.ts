/**
 * 多文件合并业务场景：把若干视频按给定顺序拼接成一个成片。
 *
 * 参数构造见 ./mergeArgs（归一化缩放 / 帧率 / 采样率 + 限长静音补全）；
 * 本模块负责工具链解析、逐段 probe 与实际调用 ffmpeg。拼接顺序与界面
 * 列表一致，不落工程、不进时间线。
 */

import { probeMedia, runFfmpeg } from '../io/native';
import { resolveToolchain } from '../io/tools';
import { buildMergeArgs, type MergeMeta } from './mergeArgs';

export interface MergeResult {
  ok: boolean;
  log: string;
  outputPath: string;
}

/**
 * 按顺序合并输入视频到 outputPath。
 * @param inputs 待合并的视频绝对路径，数组顺序即拼接顺序
 */
export async function mergeVideos(inputs: string[], outputPath: string): Promise<MergeResult> {
  if (inputs.length < 2) {
    return { ok: false, log: '至少需要选择两个视频文件', outputPath };
  }

  const tool = await resolveToolchain();

  // 逐段探测基准画幅、时长与是否含音轨；基准取第一段有效分辨率
  const metas: MergeMeta[] = [];
  for (const file of inputs) {
    try {
      const probe = await probeMedia(tool.ffprobe, file);
      metas.push({
        width: probe.width,
        height: probe.height,
        duration: probe.duration,
        hasAudio: probe.hasAudio,
      });
    } catch {
      metas.push({ width: 0, height: 0, duration: 0, hasAudio: true });
    }
  }

  const args = buildMergeArgs(inputs, metas, outputPath);
  const result = await runFfmpeg(tool.ffmpeg, args);
  if (result.code !== 0) {
    return {
      ok: false,
      log: `合并失败：\n${result.log.split('\n').slice(-8).join('\n')}`,
      outputPath,
    };
  }
  return { ok: true, log: '', outputPath };
}
