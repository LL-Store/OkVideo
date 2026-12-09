/**
 * 音高颤音（vibrato）频率钳位。
 * 纯函数，便于自测；频率范围 0.1…20 Hz，默认 5，保留 1 位小数。
 */

export const VIBRATO_RATE_MIN = 0.1;
export const VIBRATO_RATE_MAX = 20;
export const VIBRATO_RATE_DEFAULT = 5;

export const VIBRATO_DEPTH_MIN = 0;
export const VIBRATO_DEPTH_MAX = 1;
export const VIBRATO_DEPTH_DEFAULT = 0.5;

/** 钳位颤音频率到 0.1…20 Hz；非法/非有限/undefined 回退默认 5，保留 1 位小数 */
export function clampVibratoRate(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return VIBRATO_RATE_DEFAULT;
  const clamped = Math.max(VIBRATO_RATE_MIN, Math.min(VIBRATO_RATE_MAX, value));
  return Math.round(clamped * 10) / 10;
}

/** 钳位颤音深度到 0…1；非法/非有限/undefined 回退默认 0.5，保留 3 位小数 */
export function clampVibratoDepth(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return VIBRATO_DEPTH_DEFAULT;
  const clamped = Math.max(VIBRATO_DEPTH_MIN, Math.min(VIBRATO_DEPTH_MAX, value));
  return Math.round(clamped * 1000) / 1000;
}
