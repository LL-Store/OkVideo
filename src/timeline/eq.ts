/**
 * 三段均衡（equalizer）中心频率钳位。
 * 纯函数，便于自测；低频 20…500 Hz 默认 250，中频 200…5000 Hz 默认 1000，高频 1000…16000 Hz 默认 4000。
 */

export const EQ_LOW_FREQ_MIN = 20;
export const EQ_LOW_FREQ_MAX = 500;
export const EQ_LOW_FREQ_DEFAULT = 250;

export const EQ_MID_FREQ_MIN = 200;
export const EQ_MID_FREQ_MAX = 5000;
export const EQ_MID_FREQ_DEFAULT = 1000;

export const EQ_HIGH_FREQ_MIN = 1000;
export const EQ_HIGH_FREQ_MAX = 16000;
export const EQ_HIGH_FREQ_DEFAULT = 4000;

export const EQ_Q_MIN = 0.1;
export const EQ_Q_MAX = 5;
export const EQ_Q_DEFAULT = 1;

function clampFreq(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** 钳位低频中心频率 20…500 Hz；非法/非有限/undefined 回退默认 250 Hz */
export function clampEqLowFreq(value: number | undefined): number {
  return clampFreq(value, EQ_LOW_FREQ_MIN, EQ_LOW_FREQ_MAX, EQ_LOW_FREQ_DEFAULT);
}

/** 钳位中频中心频率 200…5000 Hz；非法/非有限/undefined 回退默认 1000 Hz */
export function clampEqMidFreq(value: number | undefined): number {
  return clampFreq(value, EQ_MID_FREQ_MIN, EQ_MID_FREQ_MAX, EQ_MID_FREQ_DEFAULT);
}

/** 钳位高频中心频率 1000…16000 Hz；非法/非有限/undefined 回退默认 4000 Hz */
export function clampEqHighFreq(value: number | undefined): number {
  return clampFreq(value, EQ_HIGH_FREQ_MIN, EQ_HIGH_FREQ_MAX, EQ_HIGH_FREQ_DEFAULT);
}

/** 钳位峰值带宽 Q 到 0.1…5；非法/非有限/undefined 回退默认 1，保留 1 位小数 */
export function clampEqQ(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return EQ_Q_DEFAULT;
  const clamped = Math.max(EQ_Q_MIN, Math.min(EQ_Q_MAX, value));
  return Math.round(clamped * 10) / 10;
}
