/** 音量关键帧（volumeKeyframes）纯函数自测：归一化钳位去重、采样插值、ffmpeg 表达式。 */

import assert from 'node:assert/strict';
import {
  normalizeVolumeKeyframes,
  sampleVolumeKeyframes,
  volumeKeyframeExpression,
} from '../src/timeline/volumeKeyframes.ts';
import type { Clip, ClipVolumeKeyframe } from '../src/types.ts';

function makeClip(over: Partial<Clip> = {}): Clip {
  return {
    id: 'c1',
    kind: 'video',
    name: 'a',
    source: '/v/a.mp4',
    sourceDuration: 10,
    inPoint: 0,
    outPoint: 5,
    start: 0,
    duration: 5,
    speed: 1,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    transform: { x: 0, y: 0, scale: 1, opacity: 1 },
    filter: { brightness: 0, contrast: 0, saturation: 0 },
    hasAudio: true,
    ...over,
  };
}

// 1. normalize：空 / undefined 回退空
assert.deepEqual(normalizeVolumeKeyframes(undefined, 5), []);
assert.deepEqual(normalizeVolumeKeyframes([], 5), []);

// 2. normalize：时间钳位到时长、音量钳位 0–2、同点后者覆盖、按时间排序
const norm = normalizeVolumeKeyframes(
  [
    { time: 8, volume: 3 },
    { time: 2, volume: 0.5 },
    { time: 2, volume: 0.8 },
    { time: -1, volume: -0.4 },
  ],
  5,
);
assert.deepEqual(norm, [
  { time: 0, volume: 0 },
  { time: 2, volume: 0.8 },
  { time: 5, volume: 2 },
]);

// 3. sample：无关键帧回退 clip.volume
assert.equal(sampleVolumeKeyframes(makeClip({ volume: 0.7 }), 0), 0.7);

// 4. sample：首帧之前 / 末帧之后保持首尾
const points: ClipVolumeKeyframe[] = [
  { time: 0, volume: 0.5 },
  { time: 4, volume: 1.5 },
];
const clip = makeClip({ volume: 1, volumeKeyframes: points });
assert.equal(sampleVolumeKeyframes(clip, -1), 0.5);
assert.equal(sampleVolumeKeyframes(clip, 10), 1.5);

// 5. sample：中间线性插值（0→4，0.5→1.5；t=2 得 1.0）
assert.equal(sampleVolumeKeyframes(clip, 2), 1.0);

// 6. expression：空返回 null；单帧常量
assert.equal(volumeKeyframeExpression(undefined, 't'), null);
assert.equal(volumeKeyframeExpression([{ time: 1, volume: 0.8 }], 't'), '0.8');

// 7. expression：多帧含 lt 嵌套与线性段
const expr = volumeKeyframeExpression(points, 't');
assert.ok(expr);
assert.ok(expr.includes('lt(t,'));
assert.ok(expr.includes('0.5'));
assert.ok(expr.includes('1.5'));

console.log('volumeKeyframes tests passed: normalize clamp/dedupe/sort, sample hold/lerp, expression');
