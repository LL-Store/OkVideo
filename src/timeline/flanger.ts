/**
 * 镶边（flanger）调制速度、再生反馈与基础延迟钳位。
 * 纯函数，便于自测；speed 范围 0.1…10 Hz，默认 0.5，保留 1 位小数；
 * regen 反馈 -95…95，默认 0，取整；delay 基础延迟 0…30 ms，默认 0，取整。
 */

export const FLANGER_SPEED_MIN = 0.1;
export const FLANGER_SPEED_MAX = 10;
export const FLANGER_SPEED_DEFAULT = 0.5;

export const FLANGER_REGEN_MIN = -95;
export const FLANGER_REGEN_MAX = 95;
export const FLANGER_REGEN_DEFAULT = 0;

export const FLANGER_DELAY_MIN = 0;
export const FLANGER_DELAY_MAX = 30;
export const FLANGER_DELAY_DEFAULT = 0;

export const FLANGER_SHAPE_SINE = 0;
export const FLANGER_SHAPE_TRIANGLE = 1;
export const FLANGER_SHAPE_DEFAULT = FLANGER_SHAPE_SINE;

export const FLANGER_PHASE_MIN = 0;
export const FLANGER_PHASE_MAX = 360;
export const FLANGER_PHASE_DEFAULT = 25;

export const FLANGER_INTERP_LINEAR = 0;
export const FLANGER_INTERP_QUADRATIC = 1;
export const FLANGER_INTERP_DEFAULT = FLANGER_INTERP_LINEAR;

/** 钳位调制速度到 0.1…10 Hz；非法/非有限/undefined 回退默认 0.5，保留 1 位小数 */
export function clampFlangerSpeed(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return FLANGER_SPEED_DEFAULT;
  const clamped = Math.max(FLANGER_SPEED_MIN, Math.min(FLANGER_SPEED_MAX, value));
  return Math.round(clamped * 10) / 10;
}

/** 钳位再生反馈到 -95…95；非法/非有限/undefined 回退默认 0，取整 */
export function clampFlangerRegen(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return FLANGER_REGEN_DEFAULT;
  return Math.max(FLANGER_REGEN_MIN, Math.min(FLANGER_REGEN_MAX, Math.round(value)));
}

/** 钳位基础延迟到 0…30 ms；非法/非有限/undefined 回退默认 0，取整 */
export function clampFlangerDelay(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return FLANGER_DELAY_DEFAULT;
  return Math.max(FLANGER_DELAY_MIN, Math.min(FLANGER_DELAY_MAX, Math.round(value)));
}

/** 钳位波形类型为枚举：0 正弦 / 1 三角；非 1 一律回退默认 0 */
export function clampFlangerShape(value: number | undefined): number {
  return value === FLANGER_SHAPE_TRIANGLE ? FLANGER_SHAPE_TRIANGLE : FLANGER_SHAPE_SINE;
}

/** 钳位扫频相位到 0…360°；非法/非有限/undefined 回退默认 25，取整 */
export function clampFlangerPhase(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return FLANGER_PHASE_DEFAULT;
  return Math.max(FLANGER_PHASE_MIN, Math.min(FLANGER_PHASE_MAX, Math.round(value)));
}

/** 钳位插值方式为枚举：0 线性 / 1 二次；非 1 一律回退默认 0 */
export function clampFlangerInterp(value: number | undefined): number {
  return value === FLANGER_INTERP_QUADRATIC ? FLANGER_INTERP_QUADRATIC : FLANGER_INTERP_LINEAR;
}
