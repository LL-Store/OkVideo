/**
 * 当前帧导出文件名时间戳纯函数：秒 → `mm-ss`。
 * 不依赖 Tauri / DOM / 原生层，便于参数自测。
 */

/** 把秒数格式化为两位分钟-两位秒；非有限 / 负值回退 00-00。 */
export function frameStamp(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(minutes).padStart(2, '0')}-${String(secs).padStart(2, '0')}`;
}
