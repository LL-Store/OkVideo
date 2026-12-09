/**
 * 音频 FFT 降噪（afftdn）噪声底钳位。
 * 纯函数，便于自测；nf 为噪声底 -80…-20 dB，默认 -25，取整。
 */

export const AUDIO_DENOISE_NF_MIN = -80;
export const AUDIO_DENOISE_NF_MAX = -20;
export const AUDIO_DENOISE_NF_DEFAULT = -25;

/** 钳位噪声底到 -80…-20 dB；非法/非有限/undefined 回退默认 -25，取整 */
export function clampAudioDenoiseNf(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return AUDIO_DENOISE_NF_DEFAULT;
  return Math.max(AUDIO_DENOISE_NF_MIN, Math.min(AUDIO_DENOISE_NF_MAX, Math.round(value)));
}
