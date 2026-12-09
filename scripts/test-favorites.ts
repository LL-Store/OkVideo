/** 素材库收藏（favorites）回归：切换、判断、设置、移除、去重、清空、损坏回退。 */

import assert from 'node:assert/strict';
import {
  readFavorites,
  isFavorite,
  toggleFavorite,
  setFavorite,
  removeFavorite,
  clearFavorites,
  toggleInList,
} from '../src/io/favorites.ts';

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
assert.deepEqual(readFavorites(), []);

// 2. 纯函数切换：加入 / 移除
assert.deepEqual(toggleInList(['a'], 'a'), { next: [], on: false });
assert.deepEqual(toggleInList([], 'b'), { next: ['b'], on: true });
assert.deepEqual(toggleInList(['a', 'c'], 'b'), { next: ['a', 'c', 'b'], on: true });

// 3. 首次切换为收藏，再次切换取消
assert.equal(toggleFavorite('/v/a.mp4'), true);
assert.equal(isFavorite('/v/a.mp4'), true);
assert.equal(toggleFavorite('/v/a.mp4'), false);
assert.equal(isFavorite('/v/a.mp4'), false);

// 4. setFavorite 显式设置
setFavorite('/v/b.mp4', true);
assert.equal(isFavorite('/v/b.mp4'), true);
setFavorite('/v/b.mp4', false);
assert.equal(isFavorite('/v/b.mp4'), false);

// 5. 去重：重复加入不产生重复条目
setFavorite('/v/c.mp4', true);
setFavorite('/v/c.mp4', true);
assert.equal(readFavorites().filter((p) => p === '/v/c.mp4').length, 1);

// 6. 移除单条
removeFavorite('/v/c.mp4');
assert.equal(isFavorite('/v/c.mp4'), false);

// 7. 清空
setFavorite('/v/d.mp4', true);
clearFavorites();
assert.deepEqual(readFavorites(), []);

// 8. 损坏 JSON 回退为空
store['okvideo:favorites'] = '{broken';
assert.deepEqual(readFavorites(), []);

// 9. 空路径不写入
assert.equal(toggleFavorite(''), false);
assert.deepEqual(readFavorites(), []);

console.log('favorites tests passed: toggle, has, set, remove, dedupe, clear, corrupt fallback');
