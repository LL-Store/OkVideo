/**
 * 音频响度测量业务编排：跑单次 loudnorm 探测，解析积分响度 / 真峰值 / 响度范围。
 *
 * 报告解析见 ./loudness（纯函数）；本模块负责工具链解析与实际调用 ffmpeg。
 * 实测电平表 / 响度面板 UI 由上层对接；探测失败返回 null，不抛错。
 */

import { runFfmpeg } from '../io/native';
import { resolveToolchain } from '../io/tools';
import { parseLoudnessReport, type LoudnessReading } from './loudness';

/** 构造 loudnorm 单次探测参数（不重编码，输出到 null 容器）。 */
export function buildLoudnessProbeArgs(input: string): string[] {
  return [
    '-i', input,
    '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json',
    '-f', 'null', '-',
  ];
}

/** 测量单个音频 / 视频素材的响度读数；无音轨或探测失败返回 null。 */
export async function measureLoudness(input: string): Promise<LoudnessReading | null> {
  const tool = await resolveToolchain();
  try {
    const result = await runFfmpeg(tool.ffmpeg, buildLoudnessProbeArgs(input));
    return parseLoudnessReport(result.log);
  } catch {
    return null;
  }
}
