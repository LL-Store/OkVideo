/** 最近工程列表（recent）回归测试：去重、置顶、上限、损坏数据回退。 */

import { readRecent, upsertRecent, removeRecent } from '../src/io/recent.ts';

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

// 1. 空列表
if (readRecent().length !== 0) throw new Error('初始应为空列表');

// 2. 按登记顺序倒序排列
upsertRecent('/a.okvideo', '工程 A');
upsertRecent('/b.okvideo', '工程 B');
let list = readRecent();
if (list.length !== 2) throw new Error(`应记录 2 条，实际 ${list.length}`);
if (list[0].path !== '/b.okvideo') throw new Error('最新登记应排在最前');

// 3. 同路径去重置顶
upsertRecent('/a.okvideo', '工程 A 改名');
list = readRecent();
if (list.length !== 2) throw new Error(`去重后应为 2 条，实际 ${list.length}`);
if (list[0].path !== '/a.okvideo') throw new Error('重复登记应置顶');
if (list[0].name !== '工程 A 改名') throw new Error('置顶条目应更新名称');

// 4. 超出上限丢弃最旧
for (let index = 0; index < 10; index += 1) {
  upsertRecent(`/proj-${index}.okvideo`, `工程 ${index}`);
}
list = readRecent();
if (list.length !== 8) throw new Error(`上限应为 8 条，实际 ${list.length}`);

// 5. 移除单条
removeRecent('/proj-9.okvideo');
list = readRecent();
if (list.some((entry) => entry.path === '/proj-9.okvideo')) throw new Error('移除后不应再出现');

// 6. 损坏 JSON 回退为空
store['okvideo:recentProjects'] = '{broken';
if (readRecent().length !== 0) throw new Error('损坏数据应回退为空列表');

console.log('recent tests passed: order, dedupe, limit, remove, corrupt fallback');
