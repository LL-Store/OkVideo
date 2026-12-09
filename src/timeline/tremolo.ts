/**
 * 震音（tremolo）频率与深度钳位。
 * 纯函数，便于自测；频率范围 0.1…20 Hz 默认 5，深度 0…1 默认 0.5。
 */

export const TREMOLO_RATE_MIN = 0.1;
export const TREMOLO_RATE_MAX = 20;
export const TREMOLO_RATE_DEFAULT = 5;

export const TREMOLO_DEPTH_MIN = 0;
export const TREMOLO_DEPTH_MAX = 1;
export const TREMOLO_DEPTH_DEFAULT = 0.5;

/** 钳位震音频率到 0.1…20 Hz；非法/非有限/undefined 回退默认 5，保留 1 位小数 */
export function clampTremoloRate(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return TREMOLO_RATE_DEFAULT;
  const clamped = Math.max(TREMOLO_RATE_MIN, Math.min(TREMOLO_RATE_MAX, value));
  return Math.round(clamped * 10) / 10;
}

/** 钳位震音深度到 0…1；非法/非有限/undefined 回退默认 0.5，保留 3 位小数 */
export function clampTremoloDepth(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return TREMOLO_DEPTH_DEFAULT;
  const clamped = Math.max(TREMOLO_DEPTH_MIN, Math.min(TREMOLO_DEPTH_MAX, value));
  return Math.round(clamped * 1000) / 1000;
}
