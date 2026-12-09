/**
 * 调整图层自测：时段重叠判定 + 调色参数合并。直接跑 `npm run test:adjustment`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import { createClip, createProject } from '../src/constants.ts';
import {
  collectAdjustmentClips,
  mergeAdjustmentFilters,
  segmentsOverlap,
} from '../src/timeline/adjustment.ts';

function videoClip(start: number, duration: number) {
  return createClip({
    kind: 'video',
    name: 'V',
    source: 'v.mp4',
    sourceDuration: duration,
    duration,
    start,
  });
}

function adjustClip(start: number, duration: number, patch: Partial<ReturnType<typeof createClip>['filter']>) {
  const clip = createClip({ kind: 'adjust', name: '调整层', duration, start });
  Object.assign(clip.filter, patch);
  return clip;
}

// 1. 半开区间相交判定
assert.equal(segmentsOverlap(0, 5, 1, 3), true);
assert.equal(segmentsOverlap(0, 5, 5, 2), false);
assert.equal(segmentsOverlap(0, 5, -2, 2), false);
assert.equal(segmentsOverlap(0, 5, 6, 2), false);

// 2. 收集时段重叠的调整层；不重叠不收集
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = project.tracks.find((item) => item.type === 'video')!;
  const base = videoClip(0, 5);
  const adj = adjustClip(1, 3, { temperature: 60 });
  const far = adjustClip(6, 2, { temperature: -60 });
  track.clips.push(base, adj, far);

  const collected = collectAdjustmentClips(project, base);
  assert.equal(collected.length, 1);
  assert.equal(collected[0].id, adj.id);

  // 调整层自身不收集自己
  assert.equal(collectAdjustmentClips(project, adj).length, 0);
}

// 3. 合并：可叠加调色项累加并钳位，基础片段非调色项保留
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = project.tracks.find((item) => item.type === 'video')!;
  const base = videoClip(0, 5);
  base.filter.saturation = 0.2;
  base.filter.lut = '/tmp/a.cube';
  const adj = adjustClip(1, 3, {
    temperature: 60,
    saturation: 0.3,
    hue: 30,
    hslColor: 'r',
    hslSaturation: 40,
  });
  track.clips.push(base, adj);

  const merged = mergeAdjustmentFilters(base.filter, collectAdjustmentClips(project, base));
  assert.equal(merged.temperature, 60);
  assert.equal(merged.saturation, 0.5);
  assert.equal(merged.hue, 30);
  assert.equal(merged.hslColor, 'r');
  assert.equal(merged.hslSaturation, 40);
  assert.equal(merged.lut, '/tmp/a.cube', 'LUT 不合并，保留基础片段');
  // 原对象不被改写
  assert.notEqual(base.filter.temperature, 60);
}

// 4. 多个调整层叠加：数值累加并钳位，伽马乘性
{
  const base = videoClip(0, 5);
  const a = adjustClip(0, 5, { temperature: 40, brightness: 0.8, gamma: 1.2 });
  const b = adjustClip(0, 5, { temperature: 40, brightness: 0.8, gamma: 1.5 });
  const merged = mergeAdjustmentFilters(base.filter, [a, b]);
  assert.equal(merged.temperature, 80);
  assert.equal(merged.brightness, 1, 'brightness 钳位到 1');
  assert.equal(Math.round(merged.gamma! * 1000) / 1000, 1.8, 'gamma 乘性 1.2*1.5');
}

// 5. 无调整层时原样返回
{
  const base = videoClip(0, 5);
  const merged = mergeAdjustmentFilters(base.filter, []);
  assert.equal(merged, base.filter);
}

// 6. 特效强度叠加钳位、跨域钳位、开关 OR；LUT / 曲线仍不合并
{
  const base = videoClip(0, 5);
  base.filter.vignette = 20;
  base.filter.glitch = 60;
  base.filter.exposure = 1;
  base.filter.colorTemp = -80;
  base.filter.negative = false;
  base.filter.chromaDenoise = true;
  base.filter.lut = '/tmp/b.cube';
  base.filter.curves = { all: [], r: [], g: [], b: [] };

  const a = adjustClip(0, 5, {
    vignette: 30,
    glitch: 60,
    exposure: 2,
    colorTemp: -50,
    negative: true,
  });
  const b = adjustClip(0, 5, { denoiseStrong: true });

  const merged = mergeAdjustmentFilters(base.filter, [a, b]);
  assert.equal(merged.vignette, 50, '0–100 强度直接叠加');
  assert.equal(merged.glitch, 100, '强度求和钳到 100');
  assert.equal(merged.exposure, 3, '曝光钳到 +3 EV');
  assert.equal(merged.colorTemp, -100, '色温钳到 -100');
  assert.equal(merged.negative, true, '开关 OR：调整层开启即开');
  assert.equal(merged.chromaDenoise, true, '基础片段开关保留');
  assert.equal(merged.denoiseStrong, true, '降噪开关 OR');
  assert.equal(merged.lut, '/tmp/b.cube', 'LUT 不合并');
  assert.deepEqual(merged.curves, base.filter.curves, '曲线不合并');
  // 原对象不被改写
  assert.notEqual(base.filter.vignette, 50);
  assert.notEqual(base.filter.negative, true);
}

console.log('adjustment 自测通过');
