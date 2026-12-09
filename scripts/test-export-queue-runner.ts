/**
 * 导出队列串行调度自测：FIFO 顺序、进度回填、成功/失败回填、单任务失败不中断后续。
 * `npm run test:queue:runner`（纯编排，renderer 用 stub 注入，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import { createClip, createProject } from '../src/constants.ts';
import { addClip } from '../src/timeline/ops.ts';
import { createTask, enqueue } from '../src/export/queue.ts';
import { runQueue, type QueueRenderer } from '../src/export/queueRunner.ts';

function makeProject() {
  const project = createProject('调度测试', 1280, 720, 30);
  const track = project.tracks.find((item) => item.type === 'video')!;
  addClip(track, createClip({ kind: 'video', name: 'A', source: '/media/a.mp4', sourceDuration: 2, duration: 2, start: 0, hasAudio: false }), 0);
  return project;
}

const options = { format: 'mp4' as const, width: 1280, height: 720, fps: 30, outputPath: '/tmp/runner.mp4' };

let tasks = enqueue([], createTask(makeProject(), options, 't1'));
tasks = enqueue(tasks, createTask(makeProject(), { ...options, outputPath: '/tmp/runner-2.mp4' }, 't2'));
tasks = enqueue(tasks, createTask(makeProject(), { ...options, outputPath: '/tmp/runner-3.mp4' }, 't3'));

const callOrder: string[] = [];

const stubRender: QueueRenderer = async (task, callbacks) => {
  callOrder.push(task.id);
  await new Promise((resolve) => setTimeout(resolve, 5));
  if (task.id === 't2') {
    throw new Error('模拟编码失败');
  }
  callbacks.onProgress(1, 2);
  return { ok: true, log: 'done', outputPath: task.options.outputPath };
};

const final = await runQueue(tasks, stubRender);

// 串行 FIFO：t1 → t2 → t3
assert.deepEqual(callOrder, ['t1', 't2', 't3']);

const byId = Object.fromEntries(final.map((t) => [t.id, t]));
assert.equal(byId.t1.status, 'done');
assert.equal(byId.t1.progress, 1);
assert.equal(byId.t1.outputPath, '/tmp/runner.mp4');
assert.equal(byId.t2.status, 'failed');
assert.equal(byId.t2.error, '模拟编码失败');
// 失败隔离：t3 仍被执行并完成
assert.equal(byId.t3.status, 'done');
assert.equal(byId.t3.outputPath, '/tmp/runner-3.mp4');

// 渲染中被取消：即使 renderer 抛中断错误，也置 canceled 而非 failed
const cancelTasks = enqueue([], createTask(makeProject(), options, 'c1'));
const cancelRender: QueueRenderer = async () => {
  throw new Error('被取消中断');
};
const canceledFinal = await runQueue(cancelTasks, cancelRender, {
  isCancelled: (id) => id === 'c1',
});
const canceled = canceledFinal[0];
assert.equal(canceled.status, 'canceled');
assert.equal(canceled.progress, 0);
assert.equal(canceled.error, undefined);
assert.equal(canceled.outputPath, undefined);

console.log('队列调度自测通过：串行 FIFO、进度回填、失败隔离、后续继续、渲染中取消中断');
