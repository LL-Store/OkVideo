/**
 * 音频响度测量纯函数层：解析 ffmpeg `loudnorm=print_format=json` 探测报告。
 *
 * 不依赖 Tauri / DOM / 原生层，便于解析自测；实际跑 ffmpeg 探测由上层编排对接。
 */

export interface LoudnessReading {
  /** 积分响度（LUFS，整体平均电平） */
  integrated: number;
  /** 真峰值（dBTP，采样级峰值上限） */
  truePeak: number;
  /** 响度范围 LRA（LU，片段内动态起伏宽度） */
  lra: number;
}

function finiteNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * 从 ffmpeg 日志中提取首个 JSON 对象并解析响度读数。
 *
 * - 无 JSON 块 / 解析失败 / 三项数值均缺失时返回 null；
 * - 单字段缺失时回退 null 不参与？此处要求三项均为有限数才返回，避免半残读数。
 */
export function parseLoudnessReport(log: string): LoudnessReading | null {
  if (typeof log !== 'string' || log.length === 0) return null;

  const match = log.match(/\{[\s\S]*\}/);
  if (!match) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object') return null;

  const record = parsed as Record<string, unknown>;
  const integrated = finiteNumber(record.input_i);
  const truePeak = finiteNumber(record.input_tp);
  const lra = finiteNumber(record.input_lra);

  if (integrated === null || truePeak === null || lra === null) return null;

  return { integrated, truePeak, lra };
}
