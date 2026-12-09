/**
 * 相位调制（aphaser）扫频速度与延迟钳位。
 * 纯函数，便于自测；speed 范围 0.1…10 Hz，默认 0.5，保留 1 位小数；
 * delay 延迟 0…5 ms，默认 3，取整。
 */

export const PHASER_SPEED_MIN = 0.1;
export const PHASER_SPEED_MAX = 2;
export const PHASER_SPEED_DEFAULT = 0.5;

export const PHASER_DELAY_MIN = 0;
export const PHASER_DELAY_MAX = 5;
export const PHASER_DELAY_DEFAULT = 3;

export const PHASER_DECAY_MIN = 0;
export const PHASER_DECAY_MAX = 0.99;
export const PHASER_DECAY_DEFAULT = 0.4;

export const PHASER_TYPE_DEFAULT = 0;

/** 钳位扫频速度到 0.1…10 Hz；非法/非有限/undefined 回退默认 0.5，保留 1 位小数 */
export function clampPhaserSpeed(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return PHASER_SPEED_DEFAULT;
  const clamped = Math.max(PHASER_SPEED_MIN, Math.min(PHASER_SPEED_MAX, value));
  return Math.round(clamped * 10) / 10;
}

/** 钳位延迟到 0…5 ms；非法/非有限/undefined 回退默认 3，取整 */
export function clampPhaserDelay(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return PHASER_DELAY_DEFAULT;
  return Math.max(PHASER_DELAY_MIN, Math.min(PHASER_DELAY_MAX, Math.round(value)));
}

/** 钳位衰减到 0…0.99；非法/非有限/undefined 回退默认 0.4，保留 3 位小数 */
export function clampPhaserDecay(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return PHASER_DECAY_DEFAULT;
  const clamped = Math.max(PHASER_DECAY_MIN, Math.min(PHASER_DECAY_MAX, value));
  return Math.round(clamped * 1000) / 1000;
}

/** 钳位类型到枚举 0/1；非 1 一律回退默认 0 */
export function clampPhaserType(value: number | undefined): number {
  if (value === 1) return 1;
  return PHASER_TYPE_DEFAULT;
}
