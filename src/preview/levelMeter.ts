/**
 * 实时电平表归一化：把波形峰值（线性 0…1）或分贝值映射到 0…1 的表显高度。
 * 纯函数，便于自测；下限 -60 dB、上限 0 dB，超出区间钳位。
 */

const FLOOR_DB = -60;
const CEIL_DB = 0;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** 分贝值 → 表显 0…1；非法/非有限回退 0 */
export function dbToLevel(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return clamp((db - FLOOR_DB) / (CEIL_DB - FLOOR_DB), 0, 1);
}

/** 线性波形峰值 0…1 → 表显 0…1；峰值非法/非正回退 0 */
export function peakToLevel(peak: number): number {
  if (!Number.isFinite(peak) || peak <= 0) return 0;
  const clamped = Math.min(1, peak);
  const db = 20 * Math.log10(clamped);
  return dbToLevel(db);
}
