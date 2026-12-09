/**
 * 音频 FFT 降噪噪声底钳位自测。直接跑 `npm run test:audio-denoise`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  AUDIO_DENOISE_NF_DEFAULT,
  AUDIO_DENOISE_NF_MIN,
  AUDIO_DENOISE_NF_MAX,
  clampAudioDenoiseNf,
} from '../src/timeline/audioDenoise.ts';

// 端点钳位
assert.equal(clampAudioDenoiseNf(-90), AUDIO_DENOISE_NF_MIN, '噪声底低于下限钳到 -80');
assert.equal(clampAudioDenoiseNf(-10), AUDIO_DENOISE_NF_MAX, '噪声底高于上限钳到 -20');

// 非法/非有限/undefined 回退默认
assert.equal(clampAudioDenoiseNf(undefined), AUDIO_DENOISE_NF_DEFAULT, 'undefined 回退默认 -25');
assert.equal(clampAudioDenoiseNf(Number.NaN), AUDIO_DENOISE_NF_DEFAULT, 'NaN 回退默认 -25');
assert.equal(clampAudioDenoiseNf(Infinity), AUDIO_DENOISE_NF_DEFAULT, 'Infinity 回退默认 -25');

// 域内保留，取整
assert.equal(clampAudioDenoiseNf(-25), -25, '域内值原样');
assert.equal(clampAudioDenoiseNf(-33.6), -34, '四舍五入取整');

console.log('audio-denoise 自测通过');
