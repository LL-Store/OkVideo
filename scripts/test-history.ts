/**
 * 撤销历史纯函数自测：快照摘要、元数据附着、回跳栈变换、边界钳位。
 * `npm run test:history`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import { createClip, createProject } from '../src/constants.ts';
import { addClip } from '../src/timeline/ops.ts';
import {
  describeSnapshot,
  jumpToSnapshot,
  makeHistoryEntry,
  summarizeProject,
} from '../src/timeline/history.ts';

function makeProject(name: string, clipCount: number): ProjectLike {
  const project = createProject(name, 1280, 720, 30);
  const track = project.tracks.find((item) => item.type === 'video')!;
  for (let i = 0; i < clipCount; i += 1) {
    addClip(
      track,
      createClip({ kind: 'video', name: `c${i}`, source: `/media/c${i}.mp4`, sourceDuration: 1, duration: 1, start: i, hasAudio: false }),
      i,
    );
  }
  return project;
}

type ProjectLike = ReturnType<typeof createProject>;

// 摘要：片段数 / 时长 / 名称
const sample = makeProject('摘要工程', 3);
const summary = summarizeProject(sample);
assert.equal(summary.clips, 3);
assert.equal(summary.name, '摘要工程');
assert.ok(summary.duration >= 1);

// 标签派生：片段数 · 时长
const label = describeSnapshot(sample);
assert.match(label, /3 片段/);

const t0 = 1_000;
const p0 = makeHistoryEntry(makeProject('p0', 1), t0);
const p1 = makeHistoryEntry(makeProject('p1', 2), t0 + 1000);
const p2 = makeHistoryEntry(makeProject('p2', 3), t0 + 2000);
const current = makeProject('current', 4);
const future0 = makeHistoryEntry(makeProject('future0', 5), t0 - 1000);

// 回跳到中间 p1（索引 1）：newPast=[p0,p1]，被跳过的 p2 连同 current 进 future
const mid = jumpToSnapshot([p0, p1, p2], [future0], current, 1);
assert.equal(mid.project, p1.project);
assert.deepEqual(mid.past, [p0, p1]);
assert.equal(mid.future.length, 3);
assert.equal(mid.future[1], p2);
assert.equal(mid.future[2], future0);
// 元数据随快照保留
assert.equal(mid.future[1].meta.time, t0 + 2000);

// 回跳到最早 p0（索引 0）
const first = jumpToSnapshot([p0, p1, p2], [future0], current, 0);
assert.equal(first.project, p0.project);
assert.deepEqual(first.past, [p0]);
assert.equal(first.future.length, 4);
assert.equal(first.future[1], p1);

// 越界索引回退到最近一步 p2（末位）
const last = jumpToSnapshot([p0, p1, p2], [future0], current, 99);
assert.equal(last.project, p2.project);
assert.deepEqual(last.past, [p0, p1, p2]);
assert.equal(last.future.length, 2);
assert.equal(last.future[1], future0);

// 空 past 原样返回
const empty = jumpToSnapshot([], [future0], current, 0);
assert.equal(empty.project, current);
assert.deepEqual(empty.past, []);
assert.deepEqual(empty.future, [future0]);

// 操作类型标签：显式传入覆盖快照摘要；空串回退摘要
const named = makeHistoryEntry(sample, t0, '分割片段');
assert.equal(named.meta.label, '分割片段');
const blank = makeHistoryEntry(sample, t0, '   ');
assert.match(blank.meta.label, /3 片段/);
const unnamed = makeHistoryEntry(sample, t0);
assert.match(unnamed.meta.label, /3 片段/);

console.log('历史回跳自测通过：摘要计数、标签派生、操作名覆盖与回退、元数据随动、中间/最早/末位回跳、越界钳位、空栈原样');
