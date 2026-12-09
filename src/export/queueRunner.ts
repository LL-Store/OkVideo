/**
 * 导出队列串行调度器。
 *
 * 与任务模型层解耦：具体渲染动作由注入的 `render` 完成（生产环境传入 exportProject，
 * 自测传入 stub），调度器只负责 FIFO 取队首、状态流转、进度回填与失败隔离。
 * 串行执行：同一时刻只渲染一个任务，前一个结束后才进入下一个。
 */

import type { ExportResult } from './exportMedia';
import type { ExportCallbacks } from './exportMedia';
import type { ExportTask } from './queue';
import { markCanceled, markDone, markFailed, markRendering, nextQueued, updateProgress } from './queue.ts';

/** 单个任务的渲染动作；生产环境对接 exportProject */
export type QueueRenderer = (task: ExportTask, callbacks: ExportCallbacks) => Promise<ExportResult>;

export interface QueueRunnerHooks {
  /** 任务列表每次变更时回调（供 UI 订阅刷新） */
  onTasks?: (tasks: ExportTask[]) => void;
  /** 查询某任务是否被请求取消（透传给渲染回调的 isCancelled） */
  isCancelled?: (taskId: string) => boolean;
}

function failMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * 串行跑完队列里所有 queued 任务，返回最终任务列表。
 * 单个任务失败会被隔离为 failed，不中断后续任务。
 */
export async function runQueue(
  tasks: ExportTask[],
  render: QueueRenderer,
  hooks: QueueRunnerHooks = {},
): Promise<ExportTask[]> {
  const state = [...tasks];

  for (;;) {
    const next = nextQueued(state);
    if (!next) break;

    const taskId = next.id;
    const index = state.findIndex((task) => task.id === taskId);
    state[index] = markRendering(state, taskId)[index];
    hooks.onTasks?.([...state]);

    const callbacks: ExportCallbacks = {
      onStage: () => undefined,
      onProgress: (seconds, duration) => {
        const progress = duration > 0 ? seconds / duration : 0;
        state[index] = updateProgress(state, taskId, progress)[index];
        hooks.onTasks?.([...state]);
      },
      isCancelled: () => hooks.isCancelled?.(taskId) ?? false,
    };

    let outcome: 'done' | 'failed' = 'failed';
    let errorMsg = '';
    let result: ExportResult | null = null;
    try {
      result = await render(state[index], callbacks);
      outcome = result.ok ? 'done' : 'failed';
      errorMsg = result.ok ? '' : result.log || '导出未成功';
    } catch (error) {
      outcome = 'failed';
      errorMsg = failMessage(error);
    }

    if (hooks.isCancelled?.(taskId)) {
      state[index] = markCanceled(state, taskId)[index];
    } else if (outcome === 'done' && result) {
      state[index] = markDone(state, taskId, result)[index];
    } else {
      state[index] = markFailed(state, taskId, errorMsg)[index];
    }
    hooks.onTasks?.([...state]);
  }

  return state;
}
