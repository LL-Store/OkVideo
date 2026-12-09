/**
 * 语音平稳（speechnorm）动态压缩 / 抬升系数钳位。
 * 纯函数，便于自测；expansion（压大）与 compression（抬小）范围 1…4，默认 2。
 */

export const SPEECH_RATIO_MIN = 1;
export const SPEECH_RATIO_MAX = 4;
export const SPEECH_RATIO_DEFAULT = 2;

function clampRatio(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(SPEECH_RATIO_MIN, Math.min(SPEECH_RATIO_MAX, Math.round(value)));
}

/** 钳位压大系数 1…4；非法/非有限/undefined 回退默认 2 */
export function clampSpeechExpansion(value: number | undefined): number {
  return clampRatio(value, SPEECH_RATIO_DEFAULT);
}

/** 钳位抬小系数 1…4；非法/非有限/undefined 回退默认 2 */
export function clampSpeechCompression(value: number | undefined): number {
  return clampRatio(value, SPEECH_RATIO_DEFAULT);
}
