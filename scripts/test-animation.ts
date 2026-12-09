/** 片段入场 / 出场动画预设（animation）纯函数自测：淡入淡出、关键帧生成、去重排序、短片段钳位。 */

import assert from 'node:assert/strict';
import {
  applyAnimation,
  ANIMATION_PRESET_DURATION,
  ANIMATION_COMBOS,
  comboFor,
} from '../src/timeline/animation.ts';
import type { Clip } from '../src/types.ts';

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

const SIZE = { width: 1920, height: 1080 };

// 1. none/none：空关键帧、无淡入淡出
const none = applyAnimation(makeClip(), 'none', 'none', SIZE);
assert.deepEqual(none.keyframes, []);
assert.equal(none.fadeIn, 0);
assert.equal(none.fadeOut, 0);

// 2. 淡入 / 淡出：只置 fade 秒数，不生成运动关键帧
const fade = applyAnimation(makeClip(), 'fade', 'fade', SIZE);
assert.equal(fade.fadeIn, ANIMATION_PRESET_DURATION);
assert.equal(fade.fadeOut, ANIMATION_PRESET_DURATION);
assert.deepEqual(fade.keyframes, []);

// 3. zoomIn 入场：首帧缩小透明，第二帧回基准
const zoomIn = applyAnimation(makeClip(), 'zoomIn', 'none', SIZE);
assert.equal(zoomIn.keyframes.length, 2);
assert.equal(zoomIn.keyframes[0].time, 0);
assert.equal(zoomIn.keyframes[0].scale, 0.6);
assert.equal(zoomIn.keyframes[0].opacity, 0);
assert.equal(zoomIn.keyframes[1].time, ANIMATION_PRESET_DURATION);
assert.equal(zoomIn.keyframes[1].scale, 1);
assert.equal(zoomIn.keyframes[1].opacity, 1);

// 4. zoomOut 出场：基准点后接缩小透明末帧
const zoomOut = applyAnimation(makeClip(), 'none', 'zoomOut', SIZE);
assert.equal(zoomOut.keyframes.length, 2);
assert.equal(zoomOut.keyframes[0].time, 5 - ANIMATION_PRESET_DURATION);
assert.equal(zoomOut.keyframes[1].time, 5);
assert.equal(zoomOut.keyframes[1].scale, 0.6);
assert.equal(zoomOut.keyframes[1].opacity, 0);

// 5. slideLeft 入场：首帧左移 15% 舞台宽
const slide = applyAnimation(makeClip(), 'slideLeft', 'none', SIZE);
assert.equal(slide.keyframes[0].x, Math.round(-1920 * 0.15 * 1000) / 1000);
assert.equal(slide.keyframes[1].x, 0);

// 6. 短片段：d 钳位到 duration/2，不超过预设时长
const short = applyAnimation(makeClip({ duration: 0.2 }), 'zoomIn', 'none', SIZE);
const d = Math.min(ANIMATION_PRESET_DURATION, 0.1);
assert.equal(short.keyframes[1].time, d);

// 7. 关键帧按时间升序
const both = applyAnimation(makeClip(), 'zoomIn', 'zoomOut', SIZE);
const times = both.keyframes.map((k) => k.time);
assert.deepEqual(times, [...times].sort((a, b) => a - b));

// 8. springIn 回弹入场：三点，中间过冲到 112%
const springIn = applyAnimation(makeClip(), 'springIn', 'none', SIZE);
assert.equal(springIn.keyframes.length, 3);
assert.equal(springIn.keyframes[0].scale, 0.6);
assert.equal(springIn.keyframes[0].opacity, 0);
assert.equal(springIn.keyframes[1].time, Number((0.55 * ANIMATION_PRESET_DURATION).toFixed(3)));
assert.equal(springIn.keyframes[1].scale, 1.12);
assert.equal(springIn.keyframes[2].time, ANIMATION_PRESET_DURATION);
assert.equal(springIn.keyframes[2].scale, 1);
assert.equal(springIn.keyframes[2].opacity, 1);

// 9. springOut 回弹出场：基准 → 过冲放大 → 缩小透明末帧
const springOut = applyAnimation(makeClip(), 'none', 'springOut', SIZE);
assert.equal(springOut.keyframes.length, 3);
assert.equal(springOut.keyframes[0].time, 5 - ANIMATION_PRESET_DURATION);
assert.equal(springOut.keyframes[1].time, Number((5 - 0.45 * ANIMATION_PRESET_DURATION).toFixed(3)));
assert.equal(springOut.keyframes[1].scale, 1.12);
assert.equal(springOut.keyframes[2].time, 5);
assert.equal(springOut.keyframes[2].scale, 0.6);
assert.equal(springOut.keyframes[2].opacity, 0);

// 10. 组合预设：每套配对反查一致，应用后按配对生成入场 / 出场补丁
for (const combo of ANIMATION_COMBOS) {
  assert.equal(comboFor(combo.entrance, combo.exit), combo.value);
  const patch = applyAnimation(makeClip(), combo.entrance, combo.exit, SIZE);
  if (combo.entrance === 'fade') assert.ok(patch.fadeIn > 0, `${combo.label} 应有淡入`);
  if (combo.exit === 'fade') assert.ok(patch.fadeOut > 0, `${combo.label} 应有淡出`);
}

// 自由配对不匹配任何组合时反查回「无」
assert.equal(comboFor('zoomIn', 'slideLeft'), 'none');

console.log('animation tests passed: fade timing, motion keyframes, dedupe/sort, short-clip clamp, spring overshoot, combo presets');
