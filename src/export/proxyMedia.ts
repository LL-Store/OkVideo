/**
 * 代理剪辑业务编排：按规划逐素材调用内置 ffmpeg 生成低清代理到指定目录。
 *
 * 纯参数 / 规划见 ./proxy；本模块负责工具链解析、逐任务执行 ffmpeg 与结果汇总。
 * 代理用于预览期减轻解码负担；工程引用代理、导出时按映射回链原片由上层对接。
 */

import { runFfmpeg, probeMedia } from '../io/native';
import { resolveToolchain } from '../io/tools';
import {
  PROXY_PRESETS,
  planProxyJobs,
  type ProxyPreset,
} from './proxy';

export interface ProxyAssetInput {
  path: string;
  kind: 'video' | 'audio' | 'image' | 'color';
  hasAudio: boolean;
}

export interface ProxyItemResult {
  source: string;
  proxyPath: string;
  ok: boolean;
  /** 跳过原因或失败日志；成功为空串 */
  log: string;
}

export interface ProxyReport {
  items: ProxyItemResult[];
  okCount: number;
}

/** 按预设 id 解析代理档位，未知档位回退标清。 */
function resolvePreset(presetId?: string): ProxyPreset {
  return PROXY_PRESETS.find((preset) => preset.id === presetId) ?? PROXY_PRESETS[0];
}

/**
 * 批量为视频素材生成代理文件到 proxyDir；音频 / 图片 / 纯色跳过。
 * 单条失败不中断后续；返回逐条结果与成功计数。
 */
export async function proxyMedia(
  assets: ProxyAssetInput[],
  proxyDir: string,
  presetId?: string,
): Promise<ProxyReport> {
  const tool = await resolveToolchain();
  const preset = resolvePreset(presetId);
  const jobs = planProxyJobs(assets, proxyDir, preset);
  const items: ProxyItemResult[] = [];

  for (const job of jobs) {
    if (job.skipped || !job.args) {
      items.push({ source: job.source, proxyPath: job.proxyPath, ok: false, log: job.reason });
      continue;
    }
    try {
      // 探测校正：无视频流的素材不生成代理
      const probe = await probeMedia(tool.ffprobe, job.source);
      if (!probe.hasVideo) {
        items.push({ source: job.source, proxyPath: job.proxyPath, ok: false, log: '无视频流' });
        continue;
      }
      const result = await runFfmpeg(tool.ffmpeg, job.args);
      if (result.code === 0) {
        items.push({ source: job.source, proxyPath: job.proxyPath, ok: true, log: '' });
      } else {
        items.push({ source: job.source, proxyPath: job.proxyPath, ok: false, log: result.log.split('\n').slice(-6).join('\n') });
      }
    } catch (error) {
      items.push({ source: job.source, proxyPath: job.proxyPath, ok: false, log: (error as Error).message });
    }
  }

  return { items, okCount: items.filter((item) => item.ok).length };
}
