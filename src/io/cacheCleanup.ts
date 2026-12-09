/**
 * 素材缓存清理：删除代理与帧条落盘目录，并清空代理回链映射。
 *
 * 只清派生缓存（代理 mp4、帧条 jpg），不触碰原素材与工程文件。
 * 内存侧缓存由组件在收到清理结果后自行重置。
 */

import { cacheRoot, joinPath, removePath, isNative } from './native';
import { clearProxyMap } from './proxyMap';

/** 清理代理与帧条缓存；返回是否走了原生删除流程。 */
export async function clearMediaCaches(): Promise<{ native: boolean }> {
  if (!isNative()) return { native: false };
  const root = await cacheRoot();
  await removePath(joinPath(root, 'proxy'));
  await removePath(joinPath(root, 'strips'));
  clearProxyMap();
  return { native: true };
}
