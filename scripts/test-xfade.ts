/**
 * 转场 xfade 映射自测：现有转场均能映射到合法 xfade 过渡名，候选清单可枚举。
 * `npm run test:transition-map`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import type { TransitionKind } from '../src/types.ts';
import { XFADE_BY_KIND, XFADE_EXTRA_CANDIDATES, xfadeTransitionName } from '../src/export/xfadeMap.ts';

const kinds: TransitionKind[] = [
  'dissolve', 'black', 'white',
  'slideLeft', 'slideRight', 'slideUp', 'slideDown',
  'wipeLeft', 'wipeRight', 'wipeUp', 'wipeDown',
  'circleCrop', 'circleOpen', 'circleClose',
  'zoomIn', 'pixelize', 'blurTransition',
  'diagTL', 'diagBR',
  'smoothLeft', 'smoothRight', 'smoothUp', 'smoothDown',
  'rectCrop', 'distance', 'radial',
  'vertOpen', 'vertClose', 'horzOpen', 'horzClose',
  'wipeTL', 'wipeTR', 'wipeBL', 'wipeBR',
  'diagTR', 'diagBL',
  'hlSlice', 'hrSlice', 'vuSlice', 'vdSlice',
  'squeezeH', 'squeezeV',
  'coverLeft', 'coverRight', 'coverUp', 'coverDown',
  'revealLeft', 'revealRight', 'revealUp', 'revealDown',
  'hlWind', 'hrWind', 'vuWind', 'vdWind',
  'fadeGrays', 'fadeFast', 'fadeSlow',
];

for (const kind of kinds) {
  const name = xfadeTransitionName(kind);
  assert.ok(name, `${kind} 应映射到非空 xfade 名`);
  assert.equal(name, XFADE_BY_KIND[kind]);
}

// 映射值与探测到的 xfade 过渡名一致
assert.equal(XFADE_BY_KIND.black, 'fadeblack');
assert.equal(XFADE_BY_KIND.white, 'fadewhite');
assert.equal(XFADE_BY_KIND.slideLeft, 'slideleft');

// 候选清单无重复 id，均为小写过渡名
const ids = XFADE_EXTRA_CANDIDATES.map((item) => item.id);
assert.equal(new Set(ids).size, ids.length);
for (const id of ids) assert.match(id, /^[a-z0-9]+$/);

console.log('转场映射自测通过：57 种转场映射合法，候选清单可枚举');
