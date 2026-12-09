/** 当前帧时间戳纯函数自测。 */

import assert from 'node:assert/strict';
import { frameStamp } from '../src/export/frameStamp.ts';

assert.equal(frameStamp(0), '00-00');
assert.equal(frameStamp(5.9), '00-05');
assert.equal(frameStamp(65), '01-05');
assert.equal(frameStamp(125.4), '02-05');
assert.equal(frameStamp(-3), '00-00');
assert.equal(frameStamp(NaN), '00-00');
assert.equal(frameStamp(Infinity), '00-00');

console.log('frameStamp tests passed: mm-ss pad, floor, negative/NaN fallback');
