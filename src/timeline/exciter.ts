/**
 * 高频激励（aexciter）参数钳位。
 * 纯函数，便于自测；freq 范围 2000…12000 Hz，默认 7500，取整；
 * drive 为谐波量 0.1…10，默认 8.5，保留 1 位小数。
 */

export const EXCITER_FREQ_MIN = 2000;
export const EXCITER_FREQ_MAX = 12000;
export const EXCITER_FREQ_DEFAULT = 7500;
export const EXCITER_DRIVE_MIN = 0.1;
export const EXCITER_DRIVE_MAX = 10;
export const EXCITER_DRIVE_DEFAULT = 8.5;

/** 钳位起始频率到 2000…12000 Hz；非法/非有限/undefined 回退默认 7500，取整 */
export function clampExciterFreq(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return EXCITER_FREQ_DEFAULT;
  return Math.max(EXCITER_FREQ_MIN, Math.min(EXCITER_FREQ_MAX, Math.round(value)));
}

/** 钳位谐波量到 0.1…10；非法/非有限/undefined 回退默认 8.5，保留 1 位小数 */
export function clampExciterDrive(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return EXCITER_DRIVE_DEFAULT;
  const clamped = Math.max(EXCITER_DRIVE_MIN, Math.min(EXCITER_DRIVE_MAX, value));
  return Math.round(clamped * 10) / 10;
}
