/**
 * 自动保存：把当前工程结构写到 localStorage，崩溃/断电后可以恢复。
 *
 * 只存工程 JSON，不复制素材；恢复出来的工程是未保存状态，避免直接覆盖原文件。
 */

import type { AutosaveSnapshot, Project } from '../types';

const AUTOSAVE_KEY = 'okvideo:autosave';

function looksLikeProject(value: unknown): value is Project {
  if (!value || typeof value !== 'object') return false;
  const project = value as Partial<Project>;
  return (
    typeof project.name === 'string' &&
    Array.isArray(project.tracks) &&
    project.tracks.length > 0 &&
    typeof project.width === 'number' &&
    typeof project.height === 'number' &&
    typeof project.fps === 'number'
  );
}

export function writeAutosave(snapshot: AutosaveSnapshot): boolean {
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    // 存储空间不足或不可用时忽略，不影响正常编辑
    return false;
  }
}

export function clearAutosave(): void {
  try {
    localStorage.removeItem(AUTOSAVE_KEY);
  } catch {
    // 忽略
  }
}

export function readAutosave(): AutosaveSnapshot | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AutosaveSnapshot>;
    if (!parsed || !looksLikeProject(parsed.project)) return null;
    return {
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
      filePath: typeof parsed.filePath === 'string' ? parsed.filePath : null,
      packMedia: parsed.packMedia === true,
      project: parsed.project,
    };
  } catch {
    return null;
  }
}
