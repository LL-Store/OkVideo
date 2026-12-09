/**
 * 限幅器（alimiter）启动 / 释放时间钳位。
 * 纯函数，便于自测；attack 1…200 ms 默认 5，release 10…1000 ms 默认 50。
 */

export const LIMITER_ATTACK_MIN = 1;
export const LIMITER_ATTACK_MAX = 200;
export const LIMITER_DEFAULT_ATTACK = 5;
export const LIMITER_RELEASE_MIN = 10;
export const LIMITER_RELEASE_MAX = 1000;
export const LIMITER_DEFAULT_RELEASE = 50;

function clampMs(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** 钳位启动时间 1…200 ms；非法/非有限/undefined 回退默认 5 ms */
export function clampLimiterAttack(value: number | undefined): number {
  return clampMs(value, LIMITER_ATTACK_MIN, LIMITER_ATTACK_MAX, LIMITER_DEFAULT_ATTACK);
}

/** 钳位释放时间 10…1000 ms；非法/非有限/undefined 回退默认 50 ms */
export function clampLimiterRelease(value: number | undefined): number {
  return clampMs(value, LIMITER_RELEASE_MIN, LIMITER_RELEASE_MAX, LIMITER_DEFAULT_RELEASE);
}
