/**
 * 素材备注：按素材文件路径保存自由文本备注，跨会话保留。
 *
 * 与收藏同模式，用稳定路径而非会话内素材 id；备注不参与工程序列化，仅本地偏好。
 * 空备注视为移除该条目；记录损坏时静默回退为空映射。
 */

const NOTE_KEY = 'okvideo:assetNotes';

/** 读取全部备注：路径 → 备注文本。 */
export function readNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(NOTE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [path, note] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof path === 'string' && path.length > 0 && typeof note === 'string' && note.trim()) {
        out[path] = note;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeNotes(notes: Record<string, string>): void {
  try {
    localStorage.setItem(NOTE_KEY, JSON.stringify(notes));
  } catch {
    // 存储空间不足等情况忽略，不影响正常编辑
  }
}

/** 纯函数：在映射中写入/移除一条备注，返回新映射。空备注移除条目。 */
export function upsertNote(map: Record<string, string>, path: string, note: string): Record<string, string> {
  if (!path) return { ...map };
  const trimmed = note.trim();
  const next = { ...map };
  if (trimmed) next[path] = trimmed;
  else delete next[path];
  return next;
}

/** 读取某素材备注，无则空串。 */
export function getNote(path: string): string {
  return readNotes()[path] ?? '';
}

/** 写入备注；空备注移除条目。返回更新后的映射。 */
export function setNote(path: string, note: string): Record<string, string> {
  const next = upsertNote(readNotes(), path, note);
  writeNotes(next);
  return next;
}

/** 移除单条备注。 */
export function removeNote(path: string): void {
  const next = readNotes();
  delete next[path];
  writeNotes(next);
}

/** 清空全部备注。 */
export function clearNotes(): void {
  try {
    localStorage.removeItem(NOTE_KEY);
  } catch {
    // 忽略
  }
}
