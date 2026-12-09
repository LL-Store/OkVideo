/**
 * 多帧缩略图条纯函数自测：帧位等分、帧数钳位、比例映射。
 * `npm run test:frame-strip`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import {
  clampFrameCount,
  frameTimes,
  stripRatioToTime,
  stripIntervalMs,
  buildFrameStripArgs,
  FRAME_STRIP_MAX,
  FRAME_STRIP_MIN,
  FRAME_STRIP_FRAME_W,
  STRIP_INTERVAL_DEFAULT_MS,
  STRIP_INTERVAL_MIN_MS,
  STRIP_INTERVAL_MAX_MS,
} from '../src/media/frameStrip.ts';

// 帧数钳位
assert.equal(clampFrameCount(0), FRAME_STRIP_MIN);
assert.equal(clampFrameCount(-4), FRAME_STRIP_MIN);
assert.equal(clampFrameCount(50), FRAME_STRIP_MAX);
assert.equal(clampFrameCount(6), 6);
assert.equal(clampFrameCount(4.6), 5);
assert.equal(clampFrameCount(NaN), 6);

// 正常等分：10s / 6 帧，含首尾
const times = frameTimes(10, 6);
assert.equal(times.length, 6);
assert.equal(times[0], 0);
assert.equal(times[5], 10);
assert.deepEqual(times, [0, 2, 4, 6, 8, 10]);

// 单帧取中点
assert.deepEqual(frameTimes(10, 1), [5]);

// 退化时长返回空
assert.deepEqual(frameTimes(0, 6), []);
assert.deepEqual(frameTimes(-3, 6), []);

// 越界帧数被钳位
assert.equal(frameTimes(10, 50).length, FRAME_STRIP_MAX);
assert.equal(frameTimes(10, 0).length, FRAME_STRIP_MIN);

// 起止区间：片段原片 12s，取 3s–8s
const ranged = frameTimes(5, 4, { start: 3, end: 8 });
assert.deepEqual(ranged, [3, 4.667, 6.333, 8]);

// 比例映射：起点 / 中点 / 终点 / 越界钳位
assert.equal(stripRatioToTime(0, 10), 0);
assert.equal(stripRatioToTime(0.5, 10), 5);
assert.equal(stripRatioToTime(1, 10), 10);
assert.equal(stripRatioToTime(-2, 10), 0);
assert.equal(stripRatioToTime(3, 10), 10);
assert.equal(stripRatioToTime(NaN, 10), 0);

// 带区间的比例映射
assert.equal(stripRatioToTime(0.5, 5, { start: 3, end: 8 }), 5.5);

// 退化区间返回 null
assert.equal(stripRatioToTime(0.5, 0), null);
assert.equal(stripRatioToTime(0.5, -2), null);

// 抽帧参数构造：输入侧 seek、缩放到宽度、去音轨、单帧
const args = buildFrameStripArgs('/v/clip.mp4', '/tmp/f3.jpg', 4.25, 200);
assert.deepEqual(args, [
  '-y', '-ss', '4.250', '-i', '/v/clip.mp4', '-vf', 'scale=200:-1',
  '-frames:v', '1', '-an', '/tmp/f3.jpg',
]);

// 宽度钳位与非法时间回退
assert.ok(buildFrameStripArgs('/v/a.mp4', '/tmp/x.jpg', -1, 10)[6].includes('32'));
assert.equal(buildFrameStripArgs('/v/a.mp4', '/tmp/x.jpg', NaN, 99999)[6], `scale=${640}:-1`);
assert.equal(buildFrameStripArgs('/v/a.mp4', '/tmp/x.jpg', 1)[6], `scale=${FRAME_STRIP_FRAME_W}:-1`);

// 轮播间隔：帧数不足 / 时长非法回退默认；按片段时长一轮钳位 [1.5s,5s]，间隔钳位 [80,400]
assert.equal(stripIntervalMs(10, 1), STRIP_INTERVAL_DEFAULT_MS);
assert.equal(stripIntervalMs(10, 0), STRIP_INTERVAL_DEFAULT_MS);
assert.equal(stripIntervalMs(NaN, 6), STRIP_INTERVAL_DEFAULT_MS);
assert.equal(stripIntervalMs(-3, 6), STRIP_INTERVAL_DEFAULT_MS);
assert.equal(stripIntervalMs(10, 6), STRIP_INTERVAL_MAX_MS); // 833ms 钳上限
assert.equal(stripIntervalMs(2, 6), 333);
assert.equal(stripIntervalMs(0.5, 6), 250);
assert.equal(stripIntervalMs(30, 12), STRIP_INTERVAL_MAX_MS);
assert.equal(stripIntervalMs(1.5, 20), STRIP_INTERVAL_MIN_MS); // 75ms 钳下限

console.log('帧位计算自测通过：等分首尾、单帧中点、帧数钳位、区间与比例映射、退化回退、抽帧参数');
