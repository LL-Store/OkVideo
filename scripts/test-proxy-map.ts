/** 代理回链映射（proxyMap）持久层自测：读写、覆盖、移除、清空、损坏回退、回链解析。 */

import assert from 'node:assert/strict';
import {
  readProxyMap,
  setProxyEntry,
  removeProxyEntry,
  clearProxyMap,
  resolveProxyFromMap,
} from '../src/io/proxyMap.ts';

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
assert.deepEqual(readProxyMap(), {});

// 2. 写入并回读
setProxyEntry('/cache/a_proxy.mp4', '/v/a.mp4');
setProxyEntry('/cache/b_proxy.mp4', '/v/b.mp4');
const map = readProxyMap();
assert.equal(map['/cache/a_proxy.mp4'], '/v/a.mp4');
assert.equal(map['/cache/b_proxy.mp4'], '/v/b.mp4');

// 3. 覆盖同键
setProxyEntry('/cache/a_proxy.mp4', '/v/a2.mp4');
assert.equal(readProxyMap()['/cache/a_proxy.mp4'], '/v/a2.mp4');

// 4. 空路径忽略
const beforeBlank = Object.keys(readProxyMap()).length;
setProxyEntry('', '/v/x.mp4');
setProxyEntry('/cache/x_proxy.mp4', '');
assert.equal(Object.keys(readProxyMap()).length, beforeBlank);

// 5. 回链解析：命中回原片，未命中原样
assert.equal(resolveProxyFromMap('/cache/a_proxy.mp4'), '/v/a2.mp4');
assert.equal(resolveProxyFromMap('/cache/unknown.mp4'), '/cache/unknown.mp4');

// 6. 移除单条
removeProxyEntry('/cache/b_proxy.mp4');
assert.equal(readProxyMap()['/cache/b_proxy.mp4'], undefined);

// 7. 损坏 JSON / 非法值回退空表
store['okvideo:proxyMap'] = '{broken';
assert.deepEqual(readProxyMap(), {});
store['okvideo:proxyMap'] = JSON.stringify({ ok: 123 });
assert.deepEqual(readProxyMap(), {});

// 8. 清空
setProxyEntry('/cache/c_proxy.mp4', '/v/c.mp4');
clearProxyMap();
assert.deepEqual(readProxyMap(), {});

console.log('proxyMap tests passed: read/write, override, remove, clear, corrupt fallback, resolve');
