/** 调色预设（filterPresets）回归：读取、新增、同名覆盖、上限裁剪、移除、空名忽略、损坏回退、快照拷贝。 */

import assert from 'node:assert/strict';
import {
  readPresets,
  upsertPreset,
  removePreset,
} from '../src/io/filterPresets.ts';
import type { ClipFilter } from '../src/types.ts';

const store: Record<string, string> = {};
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (key: string) => (key in store ? store[key] : null),
  setItem: (key: string, value: string) => {
    store[key] = value;
  },
  removeItem: (key: string) => {
    delete store[key];
  },
};

const baseFilter: ClipFilter = { brightness: 0.5, contrast: 0.2, saturation: 0.8 };

// 1. 初始为空
assert.deepEqual(readPresets(), []);

// 2. 新增两条，按保存顺序（新的在前）
upsertPreset('暖调', baseFilter);
upsertPreset('清冷', { ...baseFilter, brightness: 0.1 });
const first = readPresets();
assert.equal(first.length, 2);
assert.equal(first[0].name, '清冷');
assert.equal(first[1].name, '暖调');

// 3. 同名覆盖：不产生重复条目，滤镜快照更新
upsertPreset('暖调', { ...baseFilter, contrast: 0.9 });
const afterOverride = readPresets();
assert.equal(afterOverride.length, 2);
const warm = afterOverride.find((p) => p.name === '暖调');
assert.ok(warm);
assert.equal(warm.filter.contrast, 0.9);

// 4. 上限 12：写入 14 条，最旧的被丢弃
for (let i = 0; i < 12; i += 1) {
  upsertPreset(`预设 ${i}`, { ...baseFilter, brightness: i / 100 });
}
assert.equal(readPresets().length, 12);

// 5. 空名 / 纯空白不写入
const beforeBlank = readPresets().length;
upsertPreset('   ', baseFilter);
assert.equal(readPresets().length, beforeBlank);

// 6. 移除单条
const target = readPresets()[0];
const afterRemove = removePreset(target.id);
assert.equal(afterRemove.length, beforeBlank - 1);
assert.ok(!afterRemove.some((p) => p.id === target.id));

// 7. 损坏 JSON 回退为空
store['okvideo:filterPresets'] = '{broken';
assert.deepEqual(readPresets(), []);

// 8. 快照拷贝：修改入参滤镜不影响已存预设
const source: ClipFilter = { ...baseFilter };
upsertPreset('拷贝检查', source);
source.brightness = 0.99;
const copied = readPresets().find((p) => p.name === '拷贝检查');
assert.ok(copied);
assert.notEqual(copied.filter.brightness, 0.99);

console.log('filterPresets tests passed: read, upsert, override, limit, remove, blank skip, corrupt fallback, snapshot copy');
