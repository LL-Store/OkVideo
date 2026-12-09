/**
 * 最近工程列表：记录最近打开 / 保存过的 `.okvideo` 文件，供文件菜单快速重开。
 *
 * 只存路径、名称与时间戳，不复制工程内容；记录丢失或损坏时静默回退为空列表。
 */

export interface RecentProject {
  /** 工程文件绝对路径 */
  path: string;
  /** 记录时的工程名（仅用于菜单展示） */
  name: string;
  /** 记录时间戳（ms），新的在前 */
  savedAt: number;
}

const RECENT_KEY = 'okvideo:recentProjects';
const LIMIT = 8;

function isValidEntry(value: unknown): value is RecentProject {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<RecentProject>;
  return (
    typeof entry.path === 'string' &&
    entry.path.length > 0 &&
    typeof entry.name === 'string' &&
    typeof entry.savedAt === 'number'
  );
}

/** 读取最近工程，按时间倒序；损坏数据回退为空列表。 */
export function readRecent(): RecentProject[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidEntry).sort((a, b) => b.savedAt - a.savedAt).slice(0, LIMIT);
  } catch {
    return [];
  }
}

/** 登记一条工程记录；同路径去重置顶，超出上限丢弃最旧的。 */
export function upsertRecent(path: string, name: string): void {
  if (!path) return;
  try {
    const rest = readRecent().filter((entry) => entry.path !== path);
    const next: RecentProject[] = [{ path, name: name || path, savedAt: Date.now() }, ...rest];
    localStorage.setItem(RECENT_KEY, JSON.stringify(next.slice(0, LIMIT)));
  } catch {
    // 存储空间不足等情况忽略，不影响正常编辑
  }
}

/** 移除一条记录（例如文件已不存在时手动清理）。 */
export function removeRecent(path: string): void {
  if (!path) return;
  try {
    const rest = readRecent().filter((entry) => entry.path !== path);
    localStorage.setItem(RECENT_KEY, JSON.stringify(rest));
  } catch {
    // 忽略
  }
}
