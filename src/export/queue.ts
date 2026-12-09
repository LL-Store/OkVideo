/**
 * 导出队列：任务模型与状态机纯函数层。
 *
 * 只做任务入队、状态流转、进度与计数，不直接调用 ffmpeg / Tauri 原生层，
 * 便于在不加载原生依赖的前提下做参数与状态自测。实际串行渲染由上层编排：
 * 不断取 `nextQueued` → `markRendering` → 调用 exportProject → `markDone` / `markFailed`。
 */

import type { ExportOptions, Project } from '../types';
import type { ExportResult } from './exportMedia';

export type QueueStatus = 'queued' | 'rendering' | 'done' | 'failed' | 'canceled';

export interface ExportTask {
  id: string;
  /** 入队时的工程快照，避免后续编辑影响已排队任务 */
  project: Project;
  options: ExportOptions;
  status: QueueStatus;
  /** 0–1，渲染进度 */
  progress: number;
  outputPath?: string;
  error?: string;
  createdAt: number;
}

let taskSeq = 0;

/** 生成稳定的任务 id；测试可显式传入 id 便于断言 */
export function nextTaskId(): string {
  taskSeq += 1;
  return `task-${Date.now().toString(36)}-${taskSeq}`;
}

/** 由工程快照与导出选项创建一个排队任务 */
export function createTask(project: Project, options: ExportOptions, id = nextTaskId()): ExportTask {
  return {
    id,
    project: structuredClone(project),
    options: { ...options },
    status: 'queued',
    progress: 0,
    createdAt: Date.now(),
  };
}

/** 追加任务（保持 FIFO 入队顺序） */
export function enqueue(tasks: ExportTask[], task: ExportTask): ExportTask[] {
  return [...tasks, task];
}

/** 取下一个待渲染任务（最先入队的 queued）；无则 undefined */
export function nextQueued(tasks: ExportTask[]): ExportTask | undefined {
  return tasks.find((task) => task.status === 'queued');
}

function patch(tasks: ExportTask[], id: string, change: Partial<ExportTask>): ExportTask[] {
  return tasks.map((task) => (task.id === id ? { ...task, ...change } : task));
}

export function markRendering(tasks: ExportTask[], id: string): ExportTask[] {
  return patch(tasks, id, { status: 'rendering', progress: 0 });
}

export function updateProgress(tasks: ExportTask[], id: string, progress: number): ExportTask[] {
  const clamped = Math.max(0, Math.min(1, progress));
  return patch(tasks, id, { progress: clamped });
}

export function markDone(tasks: ExportTask[], id: string, result: ExportResult): ExportTask[] {
  return patch(tasks, id, {
    status: 'done',
    progress: 1,
    outputPath: result.outputPath,
    error: undefined,
  });
}

export function markFailed(tasks: ExportTask[], id: string, error: string): ExportTask[] {
  return patch(tasks, id, { status: 'failed', error });
}

/** 渲染被中断后强制置为已取消（清空进度 / 错误 / 输出路径） */
export function markCanceled(tasks: ExportTask[], id: string): ExportTask[] {
  return patch(tasks, id, { status: 'canceled', progress: 0, error: undefined, outputPath: undefined });
}

/**
 * 取消任务：仅待渲染 / 已取消可取消；渲染中与已完成的任务不回退。
 * 渲染中任务需通过上层 `isCancelled` 让当前 ffmpeg 中断，再置 canceled。
 */
export function cancelTask(tasks: ExportTask[], id: string): ExportTask[] {
  const target = tasks.find((task) => task.id === id);
  if (!target) return tasks;
  if (target.status === 'rendering' || target.status === 'done') return tasks;
  return patch(tasks, id, { status: 'canceled', progress: 0, error: undefined });
}

export interface QueueCounts {
  total: number;
  queued: number;
  rendering: number;
  done: number;
  failed: number;
  canceled: number;
}

export function countTasks(tasks: ExportTask[]): QueueCounts {
  const counts: QueueCounts = { total: tasks.length, queued: 0, rendering: 0, done: 0, failed: 0, canceled: 0 };
  for (const task of tasks) counts[task.status] += 1;
  return counts;
}

/** 清理已结束任务（done / failed / canceled），保留排队与渲染中 */
export function clearFinished(tasks: ExportTask[]): ExportTask[] {
  return tasks.filter((task) => task.status === 'queued' || task.status === 'rendering');
}
