/**
 * 素材库分组文件夹：树形分组定义 + 素材路径归属映射，跨会话保留。
 *
 * 与收藏 / 备注同模式，用稳定文件路径归属，不改动素材会话内 id。分组支持父子嵌套
 * （`parentId`，null 为根级）；删除分组级联移除其子树；重挂父级时防环。记录损坏时静默回退为空。
 */

import { createId } from '../constants.ts';

export interface Group {
  id: string;
  name: string;
  createdAt: number;
  /** 父分组 id；null 表示根级。 */
  parentId: string | null;
}

const GROUP_KEY = 'okvideo:assetGroups';

interface GroupStore {
  groups: Group[];
  assignments: Record<string, string>;
}

function emptyStore(): GroupStore {
  return { groups: [], assignments: {} };
}

function isValidGroup(value: unknown): value is Group {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<Group>;
  return (
    typeof entry.id === 'string' &&
    entry.id.length > 0 &&
    typeof entry.name === 'string' &&
    entry.name.trim().length > 0
  );
}

function normalizeParentId(entry: Partial<Group>, validIds: Set<string>): string | null {
  if (typeof entry.parentId !== 'string' || entry.parentId.length === 0) return null;
  return validIds.has(entry.parentId) ? entry.parentId : null;
}

function readStore(): GroupStore {
  try {
    const raw = localStorage.getItem(GROUP_KEY);
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw) as Partial<GroupStore> | null;
    if (!parsed || typeof parsed !== 'object') return emptyStore();
    const rawGroups = Array.isArray(parsed.groups) ? parsed.groups.filter(isValidGroup) : [];
    const groupIds = new Set(rawGroups.map((group) => group.id));
    // 两遍归一：先建 id 集合，再把悬空 parentId 落回 null
    const groups: Group[] = rawGroups.map((entry) => ({
      id: entry.id,
      name: entry.name.trim(),
      createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : Date.now(),
      parentId: normalizeParentId(entry, groupIds),
    }));
    const assignments: Record<string, string> = {};
    if (parsed.assignments && typeof parsed.assignments === 'object') {
      for (const [path, groupId] of Object.entries(parsed.assignments as Record<string, unknown>)) {
        if (typeof path === 'string' && typeof groupId === 'string' && groupIds.has(groupId)) {
          assignments[path] = groupId;
        }
      }
    }
    return { groups, assignments };
  } catch {
    return emptyStore();
  }
}

function writeStore(store: GroupStore): void {
  try {
    localStorage.setItem(GROUP_KEY, JSON.stringify(store));
  } catch {
    // 存储空间不足等情况忽略，不影响正常编辑
  }
}

/* ------------------------------------------------------------------ */
/* 纯函数：树形关系计算（不依赖持久层，便于参数自测）                     */
/* ------------------------------------------------------------------ */

/** 收集某分组及其全部后代 id（含自身）。 */
export function collectDescendantIds(groups: Group[], rootId: string): Set<string> {
  const result = new Set<string>([rootId]);
  let frontier = [rootId];
  while (frontier.length > 0) {
    const children = groups.filter((group) => group.parentId !== null && frontier.includes(group.parentId));
    frontier = children.map((group) => group.id);
    for (const id of frontier) result.add(id);
  }
  return result;
}

/** `ancestorId` 是否为 `maybeDescendant` 的祖先（同一组返回 false）。 */
export function isDescendant(groups: Group[], ancestorId: string, maybeDescendant: string): boolean {
  let cursor = groups.find((group) => group.id === maybeDescendant)?.parentId ?? null;
  while (cursor) {
    if (cursor === ancestorId) return true;
    cursor = groups.find((group) => group.id === cursor)?.parentId ?? null;
  }
  return false;
}

/**
 * 校验能否把 `id` 挂到 `parentId` 下：父级必须存在、不是自身、不是自身后代（防环）。
 * `parentId` 为 null 表示移回根级，恒允许。
 */
export function canReparent(groups: Group[], id: string, parentId: string | null): boolean {
  if (parentId === null) return true;
  if (parentId === id) return false;
  const parentExists = groups.some((group) => group.id === parentId);
  if (!parentExists) return false;
  return !isDescendant(groups, id, parentId);
}

/** 取某父级的直接子分组。 */
export function childGroups(groups: Group[], parentId: string | null): Group[] {
  return groups.filter((group) => group.parentId === parentId);
}

/* ------------------------------------------------------------------ */
/* 持久层                                                               */
/* ------------------------------------------------------------------ */

/** 纯函数：从归属映射中移除某分组下的全部素材。 */
export function detachGroupFromMap(
  assignments: Record<string, string>,
  groupId: string,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [path, group] of Object.entries(assignments)) {
    if (group !== groupId) next[path] = group;
  }
  return next;
}

/** 读取全部分组，按创建时间排序。 */
export function readGroups(): Group[] {
  return [...readStore().groups].sort((a, b) => a.createdAt - b.createdAt);
}

/** 读取素材路径 → 分组 id 归属映射。 */
export function readAssignments(): Record<string, string> {
  return { ...readStore().assignments };
}

/** 新建分组；空名回退为「未命名分组」；parentId 非法时落根级。返回新建分组。 */
export function addGroup(name: string, parentId: string | null = null): Group {
  const store = readStore();
  const safeParent =
    parentId !== null && store.groups.some((group) => group.id === parentId) ? parentId : null;
  const group: Group = {
    id: createId('grp'),
    name: name.trim() || '未命名分组',
    createdAt: Date.now(),
    parentId: safeParent,
  };
  store.groups.push(group);
  writeStore(store);
  return group;
}

/** 重命名分组；空名忽略。 */
export function renameGroup(id: string, name: string): Group[] {
  const trimmed = name.trim();
  if (!trimmed) return readGroups();
  const store = readStore();
  store.groups = store.groups.map((group) => (group.id === id ? { ...group, name: trimmed } : group));
  writeStore(store);
  return readGroups();
}

/**
 * 调整分组父级（重挂 / 移回根级）；防环、父级不存在时忽略。返回最新分组列表。
 */
export function moveGroup(id: string, parentId: string | null): Group[] {
  const store = readStore();
  if (!store.groups.some((group) => group.id === id)) return readGroups();
  if (!canReparent(store.groups, id, parentId)) return readGroups();
  store.groups = store.groups.map((group) =>
    group.id === id ? { ...group, parentId } : group,
  );
  writeStore(store);
  return readGroups();
}

/** 删除分组；级联移除其子树，其下素材归属一并清除。 */
export function removeGroup(id: string): void {
  const store = readStore();
  const removed = collectDescendantIds(store.groups, id);
  store.groups = store.groups.filter((group) => !removed.has(group.id));
  for (const groupId of removed) {
    store.assignments = detachGroupFromMap(store.assignments, groupId);
  }
  writeStore(store);
}

/** 把素材归入某分组；groupId 为 null 时移出分组。 */
export function assignToGroup(path: string, groupId: string | null): Record<string, string> {
  if (!path) return readAssignments();
  const store = readStore();
  if (groupId) {
    const exists = store.groups.some((group) => group.id === groupId);
    if (!exists) return store.assignments;
    store.assignments[path] = groupId;
  } else {
    delete store.assignments[path];
  }
  writeStore(store);
  return { ...store.assignments };
}

/** 读取某素材所属分组 id，未分组返回 null。 */
export function groupOf(path: string): string | null {
  return readAssignments()[path] ?? null;
}

/** 清空全部分组与归属。 */
export function clearGroups(): void {
  try {
    localStorage.removeItem(GROUP_KEY);
  } catch {
    // 忽略
  }
}
