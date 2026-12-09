/**
 * 音频 acrossfade 规划自测：相邻判定、时长钳位、非法与退化回退。
 * `npm run test:acrossfade-plan`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import { planAcrossfade } from '../src/export/acrossfadePlan.ts';
import { MIN_XFADE_DURATION } from '../src/export/xfadePlan.ts';

// 1. 正常相邻拼接：时长原样保留
const normal = planAcrossfade(10, 10, { kind: 'dissolve', duration: 0.6 });
assert.ok(normal);
assert.equal(normal.duration, 0.6);

// 2. 时长上限钳位
const capped = planAcrossfade(10, 10, { kind: 'slideLeft', duration: 2 }, 0.4);
assert.equal(capped?.duration, 0.4);

// 3. 非法时长回退到最小时长
const tiny = planAcrossfade(10, 10, { kind: 'black', duration: -3 });
assert.ok(tiny);
assert.equal(tiny.duration, MIN_XFADE_DURATION);

// 4. 前后重叠（前片晚于后片起点）→ 拒绝
assert.equal(planAcrossfade(10.5, 10, { kind: 'dissolve', duration: 0.6 }), null);

// 5. 非法 transition 字段 → null
assert.equal(planAcrossfade(10, 10, { kind: 'dissolve', duration: NaN }), null);

console.log('acrossfade plan tests passed: adjacency, clamp, invalid fallback');
