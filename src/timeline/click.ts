/**
 * 去咔哒（adeclick）/ 去削波（adeclip）窗口与重叠钳位。
 * 纯函数，便于自测；两者参数同构：
 * 窗口 w 10…100，默认 55；重叠 o 50…95，默认 75；均取整。
 */

export const CLICK_W_MIN = 10;
export const CLICK_W_MAX = 100;
export const CLICK_W_DEFAULT = 55;

export const CLICK_O_MIN = 50;
export const CLICK_O_MAX = 95;
export const CLICK_O_DEFAULT = 75;

export const CLICK_T_MIN = 1;
export const CLICK_T_MAX = 100;
export const CLICK_T_CLICK_DEFAULT = 2;
export const CLICK_T_CLIP_DEFAULT = 10;

export const CLICK_BURST_MIN = 0;
export const CLICK_BURST_MAX = 10;
export const CLICK_BURST_DEFAULT = 2;

export const CLICK_METHOD_ADD = 0;
export const CLICK_METHOD_SAVE = 1;
export const CLICK_METHOD_DEFAULT = CLICK_METHOD_ADD;

export const CLICK_HSIZE_MIN = 100;
export const CLICK_HSIZE_MAX = 9999;
export const CLICK_HSIZE_DEFAULT = 1000;

/** 钳位窗口大小到 10…100；非法/非有限/undefined 回退默认 55，取整 */
export function clampClickWindow(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return CLICK_W_DEFAULT;
  return Math.max(CLICK_W_MIN, Math.min(CLICK_W_MAX, Math.round(value)));
}

/** 钳位窗口重叠到 50…95；非法/非有限/undefined 回退默认 75，取整 */
export function clampClickOverlap(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return CLICK_O_DEFAULT;
  return Math.max(CLICK_O_MIN, Math.min(CLICK_O_MAX, Math.round(value)));
}

/** 钳位检测阈值到 1…100；非法/非有限/undefined 回退传入默认，取整 */
export function clampClickThreshold(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(CLICK_T_MIN, Math.min(CLICK_T_MAX, Math.round(value)));
}

/** 钳位 burst 融合到 0…10；非法/非有限/undefined 回退默认 2，取整 */
export function clampClickBurst(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return CLICK_BURST_DEFAULT;
  return Math.max(CLICK_BURST_MIN, Math.min(CLICK_BURST_MAX, Math.round(value)));
}

/** 钳位叠加方法为枚举：0 叠加 / 1 重叠保存；非 1 一律回退默认 0 */
export function clampClickMethod(value: number | undefined): number {
  return value === CLICK_METHOD_SAVE ? CLICK_METHOD_SAVE : CLICK_METHOD_ADD;
}

/** 钳位直方图尺寸到 100…9999；非法/非有限/undefined 回退默认 1000，取整 */
export function clampClickHistSize(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return CLICK_HSIZE_DEFAULT;
  return Math.max(CLICK_HSIZE_MIN, Math.min(CLICK_HSIZE_MAX, Math.round(value)));
}
