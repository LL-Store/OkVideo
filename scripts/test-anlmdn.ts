/**
 * 音频非局部均值降噪研究窗时长钳位自测。直接跑 `npm run test:anlmdn`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  ANLMDN_RESEARCH_DEFAULT,
  ANLMDN_RESEARCH_MIN,
  ANLMDN_RESEARCH_MAX,
  clampAnlmdnResearch,
} from '../src/timeline/anlmdn.ts';

// 端点钳位
assert.equal(clampAnlmdnResearch(0), ANLMDN_RESEARCH_MIN, 'research 低于下限钳到 0.002');
assert.equal(clampAnlmdnResearch(1), ANLMDN_RESEARCH_MAX, 'research 高于上限钳到 0.02');

// 非法/非有限/undefined 回退默认
assert.equal(clampAnlmdnResearch(undefined), ANLMDN_RESEARCH_DEFAULT, 'undefined 回退默认 0.006');
assert.equal(clampAnlmdnResearch(Number.NaN), ANLMDN_RESEARCH_DEFAULT, 'NaN 回退默认 0.006');
assert.equal(clampAnlmdnResearch(Infinity), ANLMDN_RESEARCH_DEFAULT, 'Infinity 回退默认 0.006');

// 域内保留，保留 3 位小数
assert.equal(clampAnlmdnResearch(0.006), 0.006, '域内值原样');
assert.equal(clampAnlmdnResearch(0.0087), 0.009, '保留 3 位小数');

console.log('anlmdn 自测通过');
