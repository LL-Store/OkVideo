/**
 * 调色 CSS 映射自测：曝光/亮度/对比/饱和/色相/黑白/反色映射，空滤镜与退化回退。
 * `npm run test:css-filter`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import { buildCssColorFilter } from '../src/media/cssFilter.ts';
import type { ClipFilter } from '../src/types.ts';

function base(over: Partial<ClipFilter> = {}): ClipFilter {
  return { brightness: 0, contrast: 0, saturation: 0, ...over };
}

// 1. 无可映射项 → 空串
assert.equal(buildCssColorFilter(base()).filter, '');

// 2. 亮度 / 对比 / 饱和
const bc = buildCssColorFilter(base({ brightness: 0.2, contrast: 0.1, saturation: -0.2 }));
assert.ok(bc.parts.includes('brightness(1.2)'));
assert.ok(bc.parts.includes('contrast(1.1)'));
assert.ok(bc.parts.includes('saturate(0.8)'));

// 3. 曝光 EV：1 EV ≈ ×2
const exp = buildCssColorFilter(base({ exposure: 1 }));
assert.ok(exp.filter.includes('brightness(2)'));

// 4. 色相旋转
const hue = buildCssColorFilter(base({ hue: 90 }));
assert.ok(hue.filter.includes('hue-rotate(90deg)'));

// 5. 黑白 / 反色
const bw = buildCssColorFilter(base({ blackWhite: true }));
assert.ok(bw.filter.includes('grayscale(1)'));
const neg = buildCssColorFilter(base({ negative: true }));
assert.ok(neg.filter.includes('invert(1)'));

// 6. 自然饱和度叠加温和增量
const vib = buildCssColorFilter(base({ vibrance: 100 }));
assert.ok(vib.filter.includes('saturate(1.5)'));

// 7. 非法数值回退中性，不抛错
const bad = buildCssColorFilter(base({ brightness: NaN, exposure: NaN }));
assert.equal(bad.filter, '');

console.log('css filter tests passed: exposure, brightness/contrast/saturate, hue, grayscale, invert, vibrance, fallback');
