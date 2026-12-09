/**
 * 多帧缩略图条业务编排：按帧位纯函数层算出的抽帧点，逐点 seek 抽单帧 JPG。
 *
 * 帧位计算与参数构造见 ./frameStrip（纯函数）；本模块负责工具链解析、probe 校正
 * 时长、逐任务调用 ffmpeg 与结果汇总。帧条渲染 / 悬停预览由上层 UI 对接。
 */

import { probeMedia, runFfmpeg, joinPath, baseName, stripExtension } from '../io/native';
import { resolveToolchain } from '../io/tools';
import {
  frameTimes,
  buildFrameStripArgs,
  FRAME_STRIP_FRAME_W,
  type FrameTimeOptions,
} from './frameStrip';

export interface StripFrameResult {
  time: number;
  output: string;
  ok: boolean;
  log: string;
}

export interface StripReport {
  frames: StripFrameResult[];
  okCount: number;
}

export interface StripOptions extends FrameTimeOptions {
  /** 素材时长（秒）；缺省或退化时 probe 校正 */
  duration?: number;
  /** 抽帧点数，钳位 [1,12] */
  count?: number;
  /** 单帧宽度 px */
  width?: number;
}

/**
 * 为单个视频素材生成帧条缩略图序列到 outDir，返回各帧时间点与产物路径。
 * 单帧失败不中断后续；时长缺失时先 probe 校正，退化时长返回空帧列表。
 */
export async function renderFrameStrip(
  source: string,
  outDir: string,
  options: StripOptions = {},
): Promise<StripReport> {
  const tool = await resolveToolchain();

  let duration = Number.isFinite(options.end) && Number.isFinite(options.start)
    ? Math.max(0, (options.end ?? 0) - (options.start ?? 0))
    : Number(options.duration ?? 0);

  if (!Number.isFinite(duration) || duration <= 0) {
    try {
      const probe = await probeMedia(tool.ffprobe, source);
      duration = probe.duration;
    } catch {
      duration = 0;
    }
  }

  const times = frameTimes(duration, options.count ?? 6, options);
  if (times.length === 0) return { frames: [], okCount: 0 };

  const stem = stripExtension(baseName(source)) || 'strip';
  const width = options.width ?? FRAME_STRIP_FRAME_W;
  const frames: StripFrameResult[] = [];

  for (let i = 0; i < times.length; i += 1) {
    const at = times[i];
    const output = joinPath(outDir, `${stem}_f${i}.jpg`);
    const args = buildFrameStripArgs(source, output, at, width);

    try {
      const result = await runFfmpeg(tool.ffmpeg, args);
      if (result.code === 0) {
        frames.push({ time: at, output, ok: true, log: '' });
      } else {
        frames.push({ time: at, output, ok: false, log: result.log.split('\n').slice(-6).join('\n') });
      }
    } catch (error) {
      frames.push({ time: at, output, ok: false, log: (error as Error).message });
    }
  }

  return { frames, okCount: frames.filter((frame) => frame.ok).length };
}
