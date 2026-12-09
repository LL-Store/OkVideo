/** 工程版本历史（versionHistory）回归：倒序、摘要、上限裁剪、移除、清空、路径隔离、损坏回退。 */

import {
  readVersions,
  recordVersion,
  removeVersion,
  clearVersions,
  MAX_VERSIONS,
} from '../src/io/versionHistory.ts';
import type { Project } from '../src/types.ts';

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

function makeProject(name: string): Project {
  return {
    format: 'okvideo',
    version: 1,
    name,
    width: 1920,
    height: 1080,
    fps: 30,
    tracks: [],
    createdAt: 0,
    modified: false,
  };
}

// 1. 空历史
if (readVersions('/a.okvideo').length !== 0) throw new Error('初始应为空历史');

// 2. 登记两条，新的在前，摘要正确
recordVersion('/a.okvideo', makeProject('工程 A'), '首版');
const first = readVersions('/a.okvideo')[0];
if (first.projectName !== '工程 A' || first.note !== '首版') throw new Error('名称/备注未保留');
if (first.clips !== 0 || first.duration !== 0) throw new Error('空轨摘要应为 0');

recordVersion('/a.okvideo', makeProject('工程 A'), '修改后');
const list = readVersions('/a.okvideo');
if (list.length !== 2) throw new Error(`应为 2 条，实际 ${list.length}`);
if (list[0].note !== '修改后') throw new Error('最新登记应置顶');
if (list[1].note !== '首版') throw new Error('旧版本应在后');

// 3. 上限裁剪：超出 MAX_VERSIONS 丢弃最旧
for (let index = 0; index < MAX_VERSIONS + 5; index += 1) {
  recordVersion('/a.okvideo', makeProject(`工程 A ${index}`), `v${index}`);
}
const trimmed = readVersions('/a.okvideo');
if (trimmed.length !== MAX_VERSIONS) throw new Error(`上限应为 ${MAX_VERSIONS}，实际 ${trimmed.length}`);

// 4. 移除单条
const target = trimmed[0].id;
removeVersion('/a.okvideo', target);
if (readVersions('/a.okvideo').some((entry) => entry.id === target)) throw new Error('移除后不应再出现');

// 5. 路径隔离：B 工程不受 A 影响
recordVersion('/b.okvideo', makeProject('工程 B'), 'B 首版');
if (readVersions('/b.okvideo').length !== 1) throw new Error('不同路径应相互隔离');
if (readVersions('/a.okvideo').length !== MAX_VERSIONS - 1) throw new Error('A 历史不应被 B 污染');

// 6. 清空
clearVersions('/a.okvideo');
if (readVersions('/a.okvideo').length !== 0) throw new Error('清空后应为空');

// 7. 损坏 JSON 回退为空
store['okvideo:versionHistory:/b.okvideo'] = '{broken';
if (readVersions('/b.okvideo').length !== 0) throw new Error('损坏数据应回退为空列表');

console.log('version-history tests passed: order, summary, limit, remove, clear, isolation, corrupt fallback');
