/**
 * xfade 合流滤镜构造自测：标签、过渡名、时长、offset 拼装。
 * `npm run test:xfade-filter`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import { planXfade } from '../src/export/xfadePlan.ts';
import { buildXfadeFilter } from '../src/export/xfadeFilter.ts';

const plan = planXfade(10, 10, { kind: 'dissolve', duration: 0.6 });
assert.ok(plan);

const filter = buildXfadeFilter('vl', 'vr', plan, 'vx');
assert.equal(
  filter,
  '[vl][vr]xfade=transition=fade:duration=0.6:offset=9.7[vx]',
);

// 黑场映射 fadeblack，offset 为全局过渡起点
const black = planXfade(10, 10, { kind: 'black', duration: 0.5 });
assert.ok(black);
assert.equal(
  buildXfadeFilter('a', 'b', black, 'c'),
  '[a][b]xfade=transition=fadeblack:duration=0.5:offset=9.75[c]',
);

console.log('xfade filter tests passed: labels, transition, duration, offset');
