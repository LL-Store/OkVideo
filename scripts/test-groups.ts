/** 素材分组（groups）回归：CRUD、归属映射、删除解绑、悬空过滤、清空、损坏回退、树形嵌套与防环。 */

import assert from 'node:assert/strict';
import {
  readGroups,
  readAssignments,
  addGroup,
  renameGroup,
  removeGroup,
  moveGroup,
  assignToGroup,
  groupOf,
  detachGroupFromMap,
  clearGroups,
  childGroups,
  collectDescendantIds,
  canReparent,
  isDescendant,
} from '../src/io/groups.ts';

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
assert.deepEqual(readGroups(), []);
assert.deepEqual(readAssignments(), {});

// 2. 新建两条分组（根级）
const gA = addGroup('开场');
const gB = addGroup('旁白');
assert.equal(gA.parentId, null);
assert.equal(gB.parentId, null);
assert.equal(readGroups().length, 2);
assert.equal(groupOf('/v/a.mp4'), null);

// 3. 归属映射
assignToGroup('/v/a.mp4', gA.id);
assignToGroup('/v/b.mp4', gB.id);
assert.equal(groupOf('/v/a.mp4'), gA.id);
assert.equal(groupOf('/v/b.mp4'), gB.id);

// 归到不存在分组不改
assignToGroup('/v/a.mp4', 'ghost');
assert.equal(groupOf('/v/a.mp4'), gA.id);
// 空路径不改
assert.deepEqual(assignToGroup('', gA.id), readAssignments());

// 移出分组
assignToGroup('/v/b.mp4', null);
assert.equal(groupOf('/v/b.mp4'), null);

// 4. 重命名
renameGroup(gA.id, '开场空镜');
assert.equal(readGroups().find((g) => g.id === gA.id)?.name, '开场空镜');
renameGroup(gA.id, '   ');
assert.equal(readGroups().find((g) => g.id === gA.id)?.name, '开场空镜');

// 5. 纯函数解绑
assert.deepEqual(
  detachGroupFromMap({ p1: gA.id, p2: gB.id }, gA.id),
  { p2: gB.id },
);

// 6. 树形嵌套：在 A 下建子分组 C、C 下建 D
const gC = addGroup('空镜特写', gA.id);
const gD = addGroup('日落', gC.id);
assert.equal(gC.parentId, gA.id);
assert.equal(gD.parentId, gC.id);
assert.deepEqual(childGroups(readGroups(), gA.id).map((g) => g.id), [gC.id]);
assert.deepEqual(childGroups(readGroups(), gC.id).map((g) => g.id), [gD.id]);
assert.equal(isDescendant(readGroups(), gA.id, gD.id), true);
assert.equal(isDescendant(readGroups(), gB.id, gD.id), false);
assert.deepEqual([...collectDescendantIds(readGroups(), gA.id)].sort(), [gA.id, gC.id, gD.id].sort());

// 防环：挂到自己 / 后代 / 不存在父级均拒绝
assert.equal(canReparent(readGroups(), gA.id, gA.id), false);
assert.equal(canReparent(readGroups(), gA.id, gD.id), false);
assert.equal(canReparent(readGroups(), gD.id, 'ghost'), false);
assert.equal(canReparent(readGroups(), gD.id, gB.id), true);

// 合法重挂：D 从 C 移到 B 下
moveGroup(gD.id, gB.id);
assert.equal(readGroups().find((g) => g.id === gD.id)?.parentId, gB.id);
// 拒绝的重挂不改
moveGroup(gB.id, gD.id);
assert.equal(readGroups().find((g) => g.id === gB.id)?.parentId, null);

// 7. 级联删除：删 A 连同 C（及 A 的子树）；D 已在 B 下不被连带
assignToGroup('/v/c.mp4', gC.id);
removeGroup(gA.id);
assert.equal(groupOf('/v/c.mp4'), null);
const remaining = readGroups().map((g) => g.id);
assert.ok(!remaining.includes(gA.id));
assert.ok(!remaining.includes(gC.id));
assert.ok(remaining.includes(gB.id));
assert.ok(remaining.includes(gD.id));

// 8. 悬空归属读取时被过滤：手工写入坏 store
store['okvideo:assetGroups'] = JSON.stringify({
  groups: [{ id: 'x', name: 'X', createdAt: 1, parentId: 'ghost' }],
  assignments: { '/v/z.mp4': 'ghost', '/v/y.mp4': 'x' },
});
const after = readAssignments();
assert.equal(after['/v/z.mp4'], undefined);
assert.equal(after['/v/y.mp4'], 'x');
// 悬空 parentId 归一为根级
assert.equal(readGroups().find((g) => g.id === 'x')?.parentId, null);

// 9. 清空
clearGroups();
assert.deepEqual(readGroups(), []);
assert.deepEqual(readAssignments(), {});

// 10. 损坏 JSON 回退为空
store['okvideo:assetGroups'] = '{broken';
assert.deepEqual(readGroups(), []);
assert.deepEqual(readAssignments(), {});

console.log('groups tests passed: CRUD, assignment, detach, dangling filter, nested tree, cycle guard, cascade delete, clear, corrupt fallback');
