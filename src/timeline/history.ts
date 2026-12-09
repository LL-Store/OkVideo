/**
 * 撤销历史纯函数层：历史快照摘要派生、元数据附着与回跳栈变换。
 *
 * 历史栈形态沿用 store：`past` 由早到近排列（末位为最近一步），`future` 为可重做栈。
 * 每个条目在工程快照之外附带元数据（入栈时刻、摘要标签），便于历史面板展示时间与步骤说明。
 * 本模块只做不依赖原生层的栈操作与摘要计算，便于参数自测。
 */

import type { Project } from '../types';
import { projectDuration } from './ops.ts';

export interface HistorySummary {
  /** 时间线片段总数 */
  clips: number;
  /** 工程时长（秒） */
  duration: number;
  name: string;
}

/** 历史条目元数据：入栈时刻与摘要标签 */
export interface HistoryMeta {
  /** 入栈时刻毫秒时间戳 */
  time: number;
  /** 摘要标签（片段数 · 时长） */
  label: string;
}

/** 历史条目：工程快照 + 元数据 */
export interface HistoryEntry {
  project: Project;
  meta: HistoryMeta;
}

/** 由工程快照派生历史列表条目摘要 */
export function summarizeProject(project: Project): HistorySummary {
  const clips = project.tracks.reduce((count, track) => count + track.clips.length, 0);
  return { clips, duration: projectDuration(project), name: project.name };
}

function formatSeconds(seconds: number): string {
  return `${Math.round(seconds * 10) / 10}s`;
}

/** 由快照派生展示标签：片段数 · 时长 */
export function describeSnapshot(project: Project): string {
  const s = summarizeProject(project);
  return `${s.clips} 片段 · ${formatSeconds(s.duration)}`;
}

/**
 * 用给定工程与时刻构造历史条目；`label` 可显式传入操作类型名，
 * 缺省回退到快照摘要（片段数 · 时长）。
 */
export function makeHistoryEntry(
  project: Project,
  time: number = Date.now(),
  label?: string,
): HistoryEntry {
  return { project, meta: { time, label: label?.trim() || describeSnapshot(project) } };
}

export interface HistoryJumpResult {
  past: HistoryEntry[];
  future: HistoryEntry[];
  project: Project;
}

/**
 * 回跳到 `past` 中指定索引的快照（0 = 最早，末位 = 最近一步）。
 * 被跳过的历史连同当前工程压入 `future` 前部；索引越界时回退到合法边界。
 * 元数据随快照同步移动，不致错位。
 */
export function jumpToSnapshot(
  past: HistoryEntry[],
  future: HistoryEntry[],
  current: Project,
  index: number,
): HistoryJumpResult {
  if (past.length === 0) return { past, future, project: current };

  const clamped = Math.max(0, Math.min(past.length - 1, Math.round(index)));
  const target = past[clamped];
  const newPast = past.slice(0, clamped + 1);
  const rolledBack = past.slice(clamped + 1);
  const newFuture = [makeHistoryEntry(current), ...rolledBack, ...future];

  return { past: newPast, future: newFuture, project: target.project };
}
