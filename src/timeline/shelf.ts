/**
 * 搁架（bass/treble）截止频率钳位。
 * 纯函数，便于自测；低频 20…500 Hz 默认 100，高频 1000…16000 Hz 默认 3000。
 */

export const SHELF_BASS_MIN = 20;
export const SHELF_BASS_MAX = 500;
export const SHELF_BASS_DEFAULT = 100;

export const SHELF_TREBLE_MIN = 1000;
export const SHELF_TREBLE_MAX = 16000;
export const SHELF_TREBLE_DEFAULT = 3000;

function clampFreq(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** 钳位低频搁架截止频率 20…500 Hz；非法/非有限/undefined 回退默认 100 Hz */
export function clampShelfBassFreq(value: number | undefined): number {
  return clampFreq(value, SHELF_BASS_MIN, SHELF_BASS_MAX, SHELF_BASS_DEFAULT);
}

/** 钳位高频搁架截止频率 1000…16000 Hz；非法/非有限/undefined 回退默认 3000 Hz */
export function clampShelfTrebleFreq(value: number | undefined): number {
  return clampFreq(value, SHELF_TREBLE_MIN, SHELF_TREBLE_MAX, SHELF_TREBLE_DEFAULT);
}
