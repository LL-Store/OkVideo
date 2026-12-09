/**
 * 多帧缩略图条（frame strip）纯函数层：把一段时长等分为若干抽帧时间点。
 *
 * 不依赖 Tauri / DOM / 原生层，便于参数自测；实际逐帧 seek 抽图与素材库 /
 * 时间线片段条渲染由上层编排对接。
 */

export const FRAME_STRIP_MIN = 1;
export const FRAME_STRIP_MAX = 12;
export const FRAME_STRIP_DEFAULT = 6;

/** 帧数钳位到 [1, 12]，非有限值回退默认档，结果取整。 */
export function clampFrameCount(value: number): number {
  const n = Math.round(Number.isFinite(value) ? value : FRAME_STRIP_DEFAULT);
  return Math.min(FRAME_STRIP_MAX, Math.max(FRAME_STRIP_MIN, n));
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export interface FrameTimeOptions {
  /** 片段在原片中的起点（秒），默认 0 */
  start?: number;
  /** 片段在原片中的终点（秒）；缺省取 start + duration */
  end?: number;
}

/**
 * 把一段时长等分为 count 个帧位，返回各帧时间点（秒，含首尾）。
 *
 * - `duration <= 0` 或区间退化（起点 ≥ 终点）时返回空数组；
 * - `count` 钳位到 [1, 12]；
 * - 单帧取区间中点，多帧按 `i / (count - 1)` 等分首尾；
 * - 时间点统一保留三位小数，避免浮点尾差。
 */
export function frameTimes(
  duration: number,
  count: number,
  options: FrameTimeOptions = {},
): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];

  const start = Number.isFinite(options.start ?? 0) ? (options.start ?? 0) : 0;
  const rawEnd = options.end ?? start + duration;
  const end = Number.isFinite(rawEnd) ? rawEnd : start;
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  const span = Math.max(0, hi - lo);

  if (!Number.isFinite(span) || span <= 0) return [];

  const n = clampFrameCount(count);
  if (n === 1) return [round3(lo + span / 2)];

  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    out.push(round3(lo + (span * i) / (n - 1)));
  }
  return out;
}

/** 把鼠标在帧条上的水平比例（0..1）映射到区间内时间点，比例越界钳位。 */
export function stripRatioToTime(
  ratio: number,
  duration: number,
  options: FrameTimeOptions = {},
): number | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;

  const start = Number.isFinite(options.start ?? 0) ? (options.start ?? 0) : 0;
  const rawEnd = options.end ?? start + duration;
  const end = Number.isFinite(rawEnd) ? rawEnd : start;
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  const span = Math.max(0, hi - lo);
  if (!Number.isFinite(span) || span <= 0) return null;
  const r = Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0));
  return round3(lo + span * r);
}

/** 单帧缩略图默认宽度 px */
export const FRAME_STRIP_FRAME_W = 160;

export const STRIP_INTERVAL_DEFAULT_MS = 220;
export const STRIP_INTERVAL_MIN_MS = 80;
export const STRIP_INTERVAL_MAX_MS = 400;
/** 一轮循环建议时长（秒），片段短取下限、长取上限 */
const CYCLE_MIN_S = 1.5;
const CYCLE_MAX_S = 5;

/**
 * 悬停帧条轮播每帧停留毫秒数（纯函数）：一轮循环时长按片段时长钳位到
 * [1.5s, 5s]，再均分到各帧；间隔钳位 [80, 400]ms，帧数不足两帧或时长非法
 * 回退默认 220ms。
 */
export function stripIntervalMs(duration: number, frameCount: number): number {
  const count = Math.round(Number.isFinite(frameCount) ? frameCount : 0);
  if (count < 2 || !Number.isFinite(duration) || duration <= 0) {
    return STRIP_INTERVAL_DEFAULT_MS;
  }
  const cycle = Math.min(CYCLE_MAX_S, Math.max(CYCLE_MIN_S, duration));
  const raw = (cycle * 1000) / count;
  return Math.round(Math.min(STRIP_INTERVAL_MAX_MS, Math.max(STRIP_INTERVAL_MIN_MS, raw)));
}

/**
 * 构造单个抽帧点的 ffmpeg 参数（纯函数）：输入侧 `-ss` 快速 seek 到 `at`，
 * 抽一帧缩放到统一宽度、去掉音轨，输出单张 JPG。
 */
export function buildFrameStripArgs(
  input: string,
  output: string,
  at: number,
  width: number = FRAME_STRIP_FRAME_W,
): string[] {
  const w = Math.max(32, Math.min(640, Math.round(Number.isFinite(width) ? width : FRAME_STRIP_FRAME_W)));
  const t = Math.max(0, Number.isFinite(at) ? at : 0);
  return ['-y', '-ss', round3(t).toFixed(3), '-i', input, '-vf', `scale=${w}:-1`, '-frames:v', '1', '-an', output];
}
