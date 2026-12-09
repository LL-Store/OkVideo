/**
 * 数字输入归一纯函数自测：钳位、非法值回退、空串与小数过渡。
 * `npm run test:number-field`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import { normalizeFieldNumber } from '../src/components/numberField.ts';

// 合法数透传
assert.equal(normalizeFieldNumber('3.5', 0, 10, 0), 3.5);
assert.equal(normalizeFieldNumber('-2', -10, 10, 0), -2);

// 超出上下限钳位
assert.equal(normalizeFieldNumber('99', 0, 10, 0), 10);
assert.equal(normalizeFieldNumber('-99', 0, 10, 5), 0);

// 空串 / 非法串回退 fallback
assert.equal(normalizeFieldNumber('', 0, 10, 4), 4);
assert.equal(normalizeFieldNumber('-', 0, 10, 4), 4);
assert.equal(normalizeFieldNumber('.', 0, 10, 4), 4);
assert.equal(normalizeFieldNumber('abc', 0, 10, 4), 4);

// 无上下限时有限数直接采用
assert.equal(normalizeFieldNumber('7', undefined, undefined, 0), 7);

console.log('数字框归一自测通过：合法透传、上下限钳位、空串/非法回退 fallback、无边界直采');
