/**
 * 去咔哒/去削波窗口与重叠钳位自测。直接跑 `npm run test:click`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  CLICK_W_DEFAULT,
  CLICK_W_MIN,
  CLICK_W_MAX,
  CLICK_O_DEFAULT,
  CLICK_O_MIN,
  CLICK_O_MAX,
  CLICK_T_CLICK_DEFAULT,
  CLICK_T_MIN,
  CLICK_T_MAX,
  CLICK_BURST_DEFAULT,
  CLICK_BURST_MIN,
  CLICK_BURST_MAX,
  CLICK_METHOD_ADD,
  CLICK_METHOD_SAVE,
  CLICK_HSIZE_DEFAULT,
  CLICK_HSIZE_MIN,
  CLICK_HSIZE_MAX,
  clampClickWindow,
  clampClickOverlap,
  clampClickThreshold,
  clampClickBurst,
  clampClickMethod,
  clampClickHistSize,
} from '../src/timeline/click.ts';

// 窗口端点钳位
assert.equal(clampClickWindow(0), CLICK_W_MIN, '窗口低于下限钳到 10');
assert.equal(clampClickWindow(200), CLICK_W_MAX, '窗口高于上限钳到 100');

// 窗口非法/非有限/undefined 回退默认
assert.equal(clampClickWindow(undefined), CLICK_W_DEFAULT, '窗口 undefined 回退 55');
assert.equal(clampClickWindow(Number.NaN), CLICK_W_DEFAULT, '窗口 NaN 回退 55');
assert.equal(clampClickWindow(Number.POSITIVE_INFINITY), CLICK_W_DEFAULT, '窗口非有限回退 55');
assert.equal(clampClickWindow(55.6), 56, '窗口四舍五入取整');

// 重叠端点钳位
assert.equal(clampClickOverlap(0), CLICK_O_MIN, '重叠低于下限钳到 50');
assert.equal(clampClickOverlap(120), CLICK_O_MAX, '重叠高于上限钳到 95');

// 重叠非法/非有限/undefined 回退默认
assert.equal(clampClickOverlap(undefined), CLICK_O_DEFAULT, '重叠 undefined 回退 75');
assert.equal(clampClickOverlap(Number.NaN), CLICK_O_DEFAULT, '重叠 NaN 回退 75');
assert.equal(clampClickOverlap(75.4), 75, '重叠四舍五入取整');

// 检测阈值端点钳位与回退（默认参数化）
assert.equal(clampClickThreshold(0, CLICK_T_CLICK_DEFAULT), CLICK_T_MIN, '阈值低于下限钳到 1');
assert.equal(clampClickThreshold(200, CLICK_T_CLICK_DEFAULT), CLICK_T_MAX, '阈值高于上限钳到 100');
assert.equal(clampClickThreshold(undefined, CLICK_T_CLICK_DEFAULT), CLICK_T_CLICK_DEFAULT, '阈值 undefined 回退传入默认');
assert.equal(clampClickThreshold(Number.NaN, CLICK_T_CLICK_DEFAULT), CLICK_T_CLICK_DEFAULT, '阈值 NaN 回退传入默认');
assert.equal(clampClickThreshold(3.6, CLICK_T_CLICK_DEFAULT), 4, '阈值四舍五入取整');

// burst 融合端点钳位与回退
assert.equal(clampClickBurst(-1), CLICK_BURST_MIN, '融合低于下限钳到 0');
assert.equal(clampClickBurst(20), CLICK_BURST_MAX, '融合高于上限钳到 10');
assert.equal(clampClickBurst(undefined), CLICK_BURST_DEFAULT, '融合 undefined 回退 2');
assert.equal(clampClickBurst(Number.NaN), CLICK_BURST_DEFAULT, '融合 NaN 回退 2');
assert.equal(clampClickBurst(2.6), 3, '融合四舍五入取整');

// 叠加方法枚举：仅 1 重叠保存，其余回退叠加
assert.equal(clampClickMethod(CLICK_METHOD_SAVE), CLICK_METHOD_SAVE, '重叠保存保留');
assert.equal(clampClickMethod(CLICK_METHOD_ADD), CLICK_METHOD_ADD, '叠加保留');
assert.equal(clampClickMethod(undefined), CLICK_METHOD_ADD, 'undefined 回退叠加');
assert.equal(clampClickMethod(Number.NaN), CLICK_METHOD_ADD, 'NaN 回退叠加');
assert.equal(clampClickMethod(5), CLICK_METHOD_ADD, '非法枚举回退叠加');

// 直方图尺寸端点钳位与回退
assert.equal(clampClickHistSize(50), CLICK_HSIZE_MIN, '尺寸低于下限钳到 100');
assert.equal(clampClickHistSize(12000), CLICK_HSIZE_MAX, '尺寸高于上限钳到 9999');
assert.equal(clampClickHistSize(undefined), CLICK_HSIZE_DEFAULT, '尺寸 undefined 回退 1000');
assert.equal(clampClickHistSize(Number.NaN), CLICK_HSIZE_DEFAULT, '尺寸 NaN 回退 1000');
assert.equal(clampClickHistSize(1500.6), 1501, '尺寸四舍五入取整');

console.log('click 自测通过');
