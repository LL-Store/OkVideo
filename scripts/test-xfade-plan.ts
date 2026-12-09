/**
 * 转场 xfade 参数规划自测：过渡名映射、时长钳位、offset/中点、起点裁切、非法与退化回退。
 * `npm run test:xfade-plan`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import { planXfade, MIN_XFADE_DURATION } from '../src/export/xfadePlan.ts';

// 1. 正常相邻拼接：过渡以拼接点为中点
const normal = planXfade(10, 10, { kind: 'dissolve', duration: 0.6 });
assert.ok(normal);
assert.equal(normal.transitionName, 'fade');
assert.equal(normal.duration, 0.6);
assert.equal(normal.offset, 9.7);
assert.equal(normal.midpoint, 10);

// 2. 黑场映射到 fadeblack
const black = planXfade(10, 10, { kind: 'black', duration: 0.5 });
assert.equal(black?.transitionName, 'fadeblack');

// 3. 时长上限钳位
const capped = planXfade(10, 10, { kind: 'white', duration: 2 }, 0.4);
assert.equal(capped?.duration, 0.4);

// 4. 非法时长回退到最小时长
const tiny = planXfade(10, 10, { kind: 'slideLeft', duration: -3 });
assert.ok(tiny);
assert.equal(tiny.duration, MIN_XFADE_DURATION);

// 5. 前后重叠（前片晚于后片起点）→ 拒绝
assert.equal(planXfade(10.5, 10, { kind: 'dissolve', duration: 0.6 }), null);

// 6. 过渡不早于时间轴起点：中点贴近 0 时压缩时长、offset 落 0
const nearStart = planXfade(0, 0.2, { kind: 'dissolve', duration: 0.6 });
assert.ok(nearStart);
assert.equal(nearStart.offset, 0);
assert.ok(nearStart.duration <= 0.4 + 1e-9);

// 7. 非法 transition 字段 → null
assert.equal(planXfade(10, 10, { kind: 'dissolve', duration: NaN }), null);

console.log('xfade plan tests passed: mapping, clamp, offset/midpoint, start trim, invalid fallback');
