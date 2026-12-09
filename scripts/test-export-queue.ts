/**
 * 导出队列任务模型自测：状态流转、顺序、进度钳位与计数。
 * `npm run test:queue`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import { createClip, createProject } from '../src/constants.ts';
import { addClip } from '../src/timeline/ops.ts';
import {
  clearFinished,
  countTasks,
  createTask,
  enqueue,
  markDone,
  markFailed,
  markRendering,
  nextQueued,
  cancelTask,
  updateProgress,
} from '../src/export/queue.ts';

function makeProject() {
  const project = createProject('队列测试', 1280, 720, 30);
  const track = project.tracks.find((item) => item.type === 'video')!;
  const clip = createClip({
    kind: 'video',
    name: 'A',
    source: '/media/a.mp4',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  addClip(track, clip, 0);
  return project;
}

const options = {
  format: 'mp4' as const,
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: '/tmp/queue-a.mp4',
};

// 入队与 FIFO 顺序
let tasks = enqueue([], createTask(makeProject(), options, 't1'));
tasks = enqueue(tasks, createTask(makeProject(), { ...options, outputPath: '/tmp/queue-b.mp4' }, 't2'));
assert.equal(tasks.length, 2);
assert.equal(nextQueued(tasks)?.id, 't1');
assert.equal(countTasks(tasks).queued, 2);
assert.equal(countTasks(tasks).total, 2);

// 渲染中流转 + 进度钳位
tasks = markRendering(tasks, 't1');
assert.equal(nextQueued(tasks)?.id, 't2');
assert.equal(countTasks(tasks).rendering, 1);
tasks = updateProgress(tasks, 't1', 1.7);
assert.equal(tasks.find((t) => t.id === 't1')!.progress, 1);
tasks = updateProgress(tasks, 't1', -0.5);
assert.equal(tasks.find((t) => t.id === 't1')!.progress, 0);

// 完成
tasks = markDone(tasks, 't1', { ok: true, log: 'done', outputPath: '/tmp/queue-a.mp4' });
const done = tasks.find((t) => t.id === 't1')!;
assert.equal(done.status, 'done');
assert.equal(done.progress, 1);
assert.equal(done.outputPath, '/tmp/queue-a.mp4');
assert.equal(countTasks(tasks).done, 1);

// 失败
tasks = markFailed(tasks, 't2', '编码超时');
assert.equal(tasks.find((t) => t.id === 't2')!.status, 'failed');
assert.equal(tasks.find((t) => t.id === 't2')!.error, '编码超时');
assert.equal(countTasks(tasks).failed, 1);

// 取消：queued 可取消，done / rendering 不可回退
let cancelable = enqueue([], createTask(makeProject(), options, 'c1'));
cancelable = cancelTask(cancelable, 'c1');
assert.equal(cancelable[0].status, 'canceled');
const doneCancel = cancelTask(tasks, 't1');
assert.equal(doneCancel.find((t) => t.id === 't1')!.status, 'done');

// 清理已结束
const alive = clearFinished(tasks);
assert.equal(alive.length, 0);

console.log('导出队列任务模型自测通过：2 个任务，入队 / 渲染 / 完成 / 失败 / 取消 / 清理流转正确');
