/** 自动保存快照（autosave）持久层自测：写入回读、损坏/非法回退、字段归一、清空。 */

import assert from 'node:assert/strict';
import { writeAutosave, readAutosave, clearAutosave } from '../src/io/autosave.ts';
import { createProject } from '../src/constants.ts';
import type { AutosaveSnapshot, Project } from '../src/types.ts';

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
assert.equal(readAutosave(), null);

const project: Project = createProject('草稿', 1920, 1080, 30);

// 2. 写入并回读
const snapshot: AutosaveSnapshot = {
  savedAt: 1700000000000,
  filePath: '/v/draft.okvideo',
  packMedia: true,
  project,
};
assert.equal(writeAutosave(snapshot), true);
const restored = readAutosave();
assert.ok(restored);
assert.equal(restored.savedAt, 1700000000000);
assert.equal(restored.filePath, '/v/draft.okvideo');
assert.equal(restored.packMedia, true);
assert.equal(restored.project.name, '草稿');

// 3. 损坏 JSON 回退 null
store['okvideo:autosave'] = '{broken';
assert.equal(readAutosave(), null);

// 4. 工程非法（无轨道）回退 null
const bad: AutosaveSnapshot = { savedAt: 1, filePath: null, packMedia: false, project: { ...project, tracks: [] } };
writeAutosave(bad);
assert.equal(readAutosave(), null);

// 5. 字段类型归一：非字符串 filePath → null，非 true packMedia → false，非数字 savedAt → 0
store['okvideo:autosave'] = JSON.stringify({
  savedAt: 'x',
  filePath: 42,
  packMedia: 'yes',
  project,
});
const coerced = readAutosave();
assert.ok(coerced);
assert.equal(coerced.savedAt, 0);
assert.equal(coerced.filePath, null);
assert.equal(coerced.packMedia, false);

// 6. 清空
clearAutosave();
assert.equal(readAutosave(), null);

console.log('autosave tests passed: write/read, corrupt/invalid fallback, field coercion, clear');
