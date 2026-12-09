/**
 * 工程版本历史：每次保存工程时按文件路径留一份只读快照，便于回溯 / 回滚。
 *
 * 与撤销历史（`timeline/history`，会话内栈）区分：本模块做跨会话持久化留档，
 * 存 localStorage；每条带时间戳、备注与摘要（片段数 / 时长），上限裁剪。
 * 损坏数据静默回退为空列表。
 */

import type { Project } from '../types';
import { summarizeProject } from '../timeline/history.ts';

export interface ProjectVersion {
  /** 版本记录唯一 id */
  id: string;
  /** 记录时工程名 */
  projectName: string;
  /** 记录时间戳（ms），新的在前 */
  savedAt: number;
  /** 可选备注（如「导出前备份」） */
  note: string;
  /** 时间线片段总数（摘要） */
  clips: number;
  /** 工程时长（秒，摘要） */
  duration: number;
  /** 工程快照原样保存 */
  snapshot: Project;
}

const KEY_PREFIX = 'okvideo:versionHistory:';
/** 单工程最多保留版本条数，超出丢弃最旧 */
export const MAX_VERSIONS = 20;

function keyFor(path: string): string {
  return KEY_PREFIX + (path || '__default__');
}

function isValidEntry(value: unknown): value is ProjectVersion {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<ProjectVersion>;
  return (
    typeof entry.id === 'string' &&
    entry.id.length > 0 &&
    typeof entry.projectName === 'string' &&
    typeof entry.savedAt === 'number' &&
    typeof entry.snapshot === 'object' &&
    entry.snapshot !== null
  );
}

/** 读取某工程的版本历史，按时间倒序，最多 MAX_VERSIONS 条。 */
export function readVersions(path: string): ProjectVersion[] {
  try {
    const raw = localStorage.getItem(keyFor(path));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidEntry).sort((a, b) => b.savedAt - a.savedAt).slice(0, MAX_VERSIONS);
  } catch {
    return [];
  }
}

function persist(path: string, versions: ProjectVersion[]): void {
  try {
    localStorage.setItem(keyFor(path), JSON.stringify(versions));
  } catch {
    // 存储空间不足等情况忽略，不阻断保存主流程
  }
}

/** 由工程快照构造一条版本记录（不写入存储）。 */
export function buildVersion(
  project: Project,
  note: string,
  savedAt: number,
  id: string,
): ProjectVersion {
  const summary = summarizeProject(project);
  return {
    id,
    projectName: summary.name,
    savedAt,
    note: note ?? '',
    clips: summary.clips,
    duration: summary.duration,
    snapshot: project,
  };
}

/**
 * 登记一条版本快照；同 id 去重置顶，超出上限丢弃最旧。返回更新后的列表。
 */
export function recordVersion(path: string, project: Project, note = ''): ProjectVersion[] {
  const version = buildVersion(
    project,
    note,
    Date.now(),
    `v-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const rest = readVersions(path).filter((entry) => entry.id !== version.id);
  const next = [version, ...rest].slice(0, MAX_VERSIONS);
  persist(path, next);
  return next;
}

/** 移除指定版本记录。 */
export function removeVersion(path: string, id: string): void {
  const next = readVersions(path).filter((entry) => entry.id !== id);
  persist(path, next);
}

/** 清空某工程的全部版本历史。 */
export function clearVersions(path: string): void {
  try {
    localStorage.removeItem(keyFor(path));
  } catch {
    // 忽略
  }
}
