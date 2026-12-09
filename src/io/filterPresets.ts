/**
 * 自定义调色预设：把当前片段的滤镜参数存成命名快照，供其他片段复用。
 *
 * 仅存滤镜数值快照，不引用工程或素材；记录损坏时静默回退为空列表。
 */

import type { ClipFilter } from '../types';
import { createId } from '../constants.ts';

export interface FilterPreset {
  id: string;
  name: string;
  filter: ClipFilter;
}

const PRESET_KEY = 'okvideo:filterPresets';
const LIMIT = 12;

function isValidEntry(value: unknown): value is FilterPreset {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<FilterPreset>;
  return (
    typeof entry.id === 'string' &&
    entry.id.length > 0 &&
    typeof entry.name === 'string' &&
    entry.name.length > 0 &&
    Boolean(entry.filter) && typeof entry.filter === 'object'
  );
}

/** 读取全部预设，按保存顺序；损坏数据回退为空列表。 */
export function readPresets(): FilterPreset[] {
  try {
    const raw = localStorage.getItem(PRESET_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidEntry).slice(0, LIMIT);
  } catch {
    return [];
  }
}

function writePresets(presets: FilterPreset[]): void {
  try {
    localStorage.setItem(PRESET_KEY, JSON.stringify(presets.slice(0, LIMIT)));
  } catch {
    // 存储空间不足等情况忽略，不影响正常编辑
  }
}

/** 新增一条预设；同名覆盖，超出上限丢弃最旧的。 */
export function upsertPreset(name: string, filter: ClipFilter): FilterPreset[] {
  const trimmed = name.trim();
  if (!trimmed) return readPresets();
  const rest = readPresets().filter((preset) => preset.name !== trimmed);
  const next: FilterPreset[] = [{ id: createId('fp'), name: trimmed, filter: { ...filter } }, ...rest];
  writePresets(next);
  return next;
}

/** 移除一条预设。 */
export function removePreset(id: string): FilterPreset[] {
  const rest = readPresets().filter((preset) => preset.id !== id);
  writePresets(rest);
  return rest;
}
