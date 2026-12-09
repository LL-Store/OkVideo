/**
 * 批量缩略图网格的参数构造（纯函数，不依赖 Tauri 原生层，便于参数与真机测试）。
 *
 * 按视频时长均匀抽帧，缩放到统一宽度后用 tile 滤镜拼成 cols × rows 网格，输出单张 JPG。
 */

export interface ThumbOptions {
  /** 网格列数，默认 4 */
  cols: number;
  /** 抽取帧数，默认 8 */
  frames: number;
  /** 单帧缩略图宽度 px，默认 320 */
  thumbW: number;
  /** 视频时长（秒），用于均匀抽帧间隔 */
  duration: number;
}

export const THUMB_DEFAULTS: ThumbOptions = {
  cols: 4,
  frames: 8,
  thumbW: 320,
  duration: 0,
};

/** 构造单个视频缩略图网格的 ffmpeg 参数（纯函数） */
export function buildThumbArgs(
  input: string,
  output: string,
  options: Partial<ThumbOptions>,
): string[] {
  const cols = Math.max(1, Math.min(12, Math.round(options.cols ?? THUMB_DEFAULTS.cols)));
  const frames = Math.max(1, Math.min(64, Math.round(options.frames ?? THUMB_DEFAULTS.frames)));
  const thumbW = Math.max(32, Math.min(1280, Math.round(options.thumbW ?? THUMB_DEFAULTS.thumbW)));
  const duration = Math.max(0.001, options.duration ?? THUMB_DEFAULTS.duration);

  const rows = Math.ceil(frames / cols);
  const interval = duration / frames;
  const vf = [
    `fps=1/${round3(interval)}`,
    `scale=${thumbW}:-1`,
    `tile=${cols}x${rows}`,
  ].join(',');

  return ['-y', '-i', input, '-vf', vf, '-frames:v', '1', output];
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
