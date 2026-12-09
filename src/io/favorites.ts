/**
 * 素材库收藏：按素材文件路径记录收藏标记，跨会话保留。
 *
 * 用稳定路径而非会话内素材 id（重新导入后 id 会变），便于刷新 / 重开后仍能命中；
 * 记录损坏时静默回退为空集合。收藏仅作本地偏好，不参与工程序列化。
 */

const FAVORITE_KEY = 'okvideo:favorites';

/** 读取全部收藏路径，去重；损坏数据回退为空列表。 */
export function readFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    for (const entry of parsed) {
      if (typeof entry === 'string' && entry.length > 0) seen.add(entry);
    }
    return [...seen];
  } catch {
    return [];
  }
}

function writeFavorites(paths: string[]): void {
  try {
    localStorage.setItem(FAVORITE_KEY, JSON.stringify([...new Set(paths)]));
  } catch {
    // 存储空间不足等情况忽略，不影响正常编辑
  }
}

/** 纯函数：在列表中切换一个 id 的成员身份，返回新列表与切换后状态。 */
export function toggleInList(list: string[], id: string): { next: string[]; on: boolean } {
  if (!id) return { next: [...list], on: false };
  const exists = list.includes(id);
  const next = exists ? list.filter((item) => item !== id) : [...list, id];
  return { next, on: !exists };
}

/** 判断路径是否已收藏。 */
export function isFavorite(path: string): boolean {
  return readFavorites().includes(path);
}

/** 切换收藏；返回切换后是否处于收藏状态。 */
export function toggleFavorite(path: string): boolean {
  if (!path) return false;
  const { next, on } = toggleInList(readFavorites(), path);
  writeFavorites(next);
  return on;
}

/** 显式设置收藏状态。 */
export function setFavorite(path: string, on: boolean): string[] {
  if (!path) return readFavorites();
  const current = readFavorites();
  const exists = current.includes(path);
  const next = on ? (exists ? current : [...current, path]) : current.filter((item) => item !== path);
  writeFavorites(next);
  return next;
}

/** 移除单条收藏。 */
export function removeFavorite(path: string): void {
  writeFavorites(readFavorites().filter((item) => item !== path));
}

/** 清空全部收藏。 */
export function clearFavorites(): void {
  try {
    localStorage.removeItem(FAVORITE_KEY);
  } catch {
    // 忽略
  }
}
