/**
 * 代理剪辑回链映射持久化：代理文件路径 → 原片绝对路径。
 *
 * 预览 / 时间线可挂代理以减轻解码负担；最终导出按映射回链原片。
 * 用稳定绝对路径而非会话内素材 id；记录损坏时静默回退为空映射。
 */

import type { ProxyMap } from '../export/proxy';

export type { ProxyMap };

const PROXY_MAP_KEY = 'okvideo:proxyMap';

function isValidMap(value: unknown): value is ProxyMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(
    ([proxy, source]) => typeof proxy === 'string' && proxy.length > 0 && typeof source === 'string' && source.length > 0,
  );
}

/** 读取回链映射；损坏数据回退为空表。 */
export function readProxyMap(): ProxyMap {
  try {
    const raw = localStorage.getItem(PROXY_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return isValidMap(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeProxyMap(map: ProxyMap): void {
  try {
    localStorage.setItem(PROXY_MAP_KEY, JSON.stringify(map));
  } catch {
    // 存储空间不足等情况忽略，不影响正常编辑
  }
}

/** 写入一条代理 → 原片映射；空路径忽略。返回更新后的映射。 */
export function setProxyEntry(proxy: string, source: string): ProxyMap {
  if (!proxy || !source) return readProxyMap();
  const next = { ...readProxyMap(), [proxy]: source };
  writeProxyMap(next);
  return next;
}

/** 移除一条代理映射。 */
export function removeProxyEntry(proxy: string): ProxyMap {
  const next = { ...readProxyMap() };
  delete next[proxy];
  writeProxyMap(next);
  return next;
}

/** 清空全部代理映射。 */
export function clearProxyMap(): void {
  try {
    localStorage.removeItem(PROXY_MAP_KEY);
  } catch {
    // 忽略
  }
}

/** 按映射回链原片；未命中则原样返回。 */
export function resolveProxyFromMap(proxy: string, map: ProxyMap = readProxyMap()): string {
  return map[proxy] ?? proxy;
}
