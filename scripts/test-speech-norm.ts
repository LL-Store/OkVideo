/**
 * 语音平稳动态比钳位自测。直接跑 `npm run test:speech-norm`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  clampSpeechExpansion,
  clampSpeechCompression,
  SPEECH_RATIO_DEFAULT,
} from '../src/timeline/speechNorm.ts';

// 压大系数端点与非法回退
assert.equal(clampSpeechExpansion(0), 1, '压大低于下限钳到 1');
assert.equal(clampSpeechExpansion(5), 4, '压大高于上限钳到 4');
assert.equal(clampSpeechExpansion(undefined), SPEECH_RATIO_DEFAULT, 'undefined 回退 2');
assert.equal(clampSpeechExpansion(Number.NaN), SPEECH_RATIO_DEFAULT, 'NaN 回退 2');
assert.equal(clampSpeechExpansion(2.6), 3, '压大四舍五入取整');

// 抬小系数端点与非法回退
assert.equal(clampSpeechCompression(0), 1, '抬小低于下限钳到 1');
assert.equal(clampSpeechCompression(5), 4, '抬小高于上限钳到 4');
assert.equal(clampSpeechCompression(undefined), SPEECH_RATIO_DEFAULT, 'undefined 回退 2');
assert.equal(clampSpeechCompression(Infinity), SPEECH_RATIO_DEFAULT, 'Infinity 回退 2');

console.log('speech-norm 自测通过');
