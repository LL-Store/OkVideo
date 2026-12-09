/** 素材备注（notes）回归：读写、空备注移除、纯函数 upsert、移除、清空、损坏回退。 */

import assert from 'node:assert/strict';
import {
  readNotes,
  getNote,
  setNote,
  removeNote,
  clearNotes,
  upsertNote,
} from '../src/io/notes.ts';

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

// 1. 初始为空
assert.deepEqual(readNotes(), {});
assert.equal(getNote('/v/a.mp4'), '');

// 2. 写入并读回
setNote('/v/a.mp4', '开场空镜');
assert.equal(getNote('/v/a.mp4'), '开场空镜');
assert.equal(readNotes()['/v/a.mp4'], '开场空镜');

// 3. 空备注移除条目
setNote('/v/a.mp4', '   ');
assert.equal(getNote('/v/a.mp4'), '');
assert.deepEqual(readNotes(), {});

// 4. 纯函数 upsert：写入 / 移除 / 不影响其他
const base = { '/v/b.mp4': 'B 备注' };
assert.deepEqual(upsertNote(base, '/v/c.mp4', 'C 备注'), { '/v/b.mp4': 'B 备注', '/v/c.mp4': 'C 备注' });
assert.deepEqual(upsertNote(base, '/v/b.mp4', ''), {});
assert.deepEqual(upsertNote(base, '', '忽略空路径'), base);

// 5. 移除单条
setNote('/v/d.mp4', 'D');
removeNote('/v/d.mp4');
assert.equal(getNote('/v/d.mp4'), '');

// 6. 清空
setNote('/v/e.mp4', 'E');
clearNotes();
assert.deepEqual(readNotes(), {});

// 7. 损坏 JSON 回退为空
store['okvideo:assetNotes'] = '{broken';
assert.deepEqual(readNotes(), {});

// 8. 历史非法值被过滤：非字符串备注不保留
store['okvideo:assetNotes'] = JSON.stringify({ '/v/f.mp4': 123, '/v/g.mp4': '有效' });
assert.deepEqual(readNotes(), { '/v/g.mp4': '有效' });

console.log('notes tests passed: read/write, blank remove, upsert, remove, clear, corrupt fallback');
