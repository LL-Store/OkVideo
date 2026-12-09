/** 响度读数持久层回归：读写、覆盖、移除、清空、损坏回退、非法数值过滤。 */

import assert from 'node:assert/strict';
import {
  readLoudness,
  setLoudness,
  removeLoudness,
  clearLoudness,
} from '../src/io/loudness.ts';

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

const readingA = { integrated: -23.45, truePeak: -2.1, lra: 5.32 };
const readingB = { integrated: -18.2, truePeak: -1.0, lra: 3.4 };

// 1. 初始为空
assert.deepEqual(readLoudness(), {});

// 2. 写入并读回
setLoudness('/v/a.mp4', readingA);
assert.deepEqual(readLoudness()['/v/a.mp4'], readingA);

// 3. 覆盖更新
setLoudness('/v/a.mp4', readingB);
assert.deepEqual(readLoudness()['/v/a.mp4'], readingB);

// 4. 移除单条
setLoudness('/v/b.mp4', readingA);
removeLoudness('/v/b.mp4');
assert.equal(readLoudness()['/v/b.mp4'], undefined);

// 5. 清空
setLoudness('/v/c.mp4', readingA);
clearLoudness();
assert.deepEqual(readLoudness(), {});

// 6. 损坏 JSON 回退为空
store['okvideo:loudness'] = '{broken';
assert.deepEqual(readLoudness(), {});

// 7. 非法数值条目被过滤；有限值保留
store['okvideo:loudness'] = JSON.stringify({
  '/v/d.mp4': { integrated: 'NaN', truePeak: -1, lra: 2 },
  '/v/e.mp4': readingA,
  '/v/f.mp4': 'not-an-object',
});
assert.deepEqual(readLoudness(), { '/v/e.mp4': readingA });

// 8. 空路径 / 非法读数忽略，不写表
const before = readLoudness();
setLoudness('', readingA);
setLoudness('/v/g.mp4', { integrated: Infinity, truePeak: 0, lra: 1 } as never);
assert.deepEqual(readLoudness(), before);

console.log('loudness store tests passed: read/write, override, remove, clear, corrupt fallback');
