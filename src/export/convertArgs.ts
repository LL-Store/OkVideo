/**
 * 媒体转格式的参数构造（纯函数，不依赖 Tauri 原生层，便于参数与真机测试）。
 *
 * 视频容器按编码器映射；音频目标格式丢弃视频流；输入无视频流时退回音频编码。
 */

export type ConvertFormat = 'mp4' | 'mov' | 'mkv' | 'webm' | 'mp3' | 'wav' | 'flac';

export const CONVERT_FORMATS: { id: ConvertFormat; label: string; ext: string; audioOnly: boolean }[] = [
  { id: 'mp4', label: 'MP4 (H.264 + AAC)', ext: 'mp4', audioOnly: false },
  { id: 'mov', label: 'MOV (H.264 + AAC)', ext: 'mov', audioOnly: false },
  { id: 'mkv', label: 'MKV (H.264 + AAC)', ext: 'mkv', audioOnly: false },
  { id: 'webm', label: 'WebM (VP9 + Opus)', ext: 'webm', audioOnly: false },
  { id: 'mp3', label: 'MP3 音频', ext: 'mp3', audioOnly: true },
  { id: 'wav', label: 'WAV 音频', ext: 'wav', audioOnly: true },
  { id: 'flac', label: 'FLAC 无损音频', ext: 'flac', audioOnly: true },
];

/** 构造参数所需的最小探测信息 */
export interface ConvertProbe {
  hasVideo: boolean;
  hasAudio: boolean;
}

function formatMeta(format: ConvertFormat) {
  return CONVERT_FORMATS.find((item) => item.id === format) ?? CONVERT_FORMATS[0];
}

/** 构造单个文件转码的 ffmpeg 参数（纯函数） */
export function buildConvertArgs(
  input: string,
  output: string,
  format: ConvertFormat,
  probe: ConvertProbe,
): string[] {
  const meta = formatMeta(format);
  const args: string[] = ['-y', '-i', input];

  if (meta.audioOnly) {
    // 音频目标：丢弃视频流，只重编码音频
    args.push('-vn');
    switch (format) {
      case 'mp3':
        args.push('-c:a', 'libmp3lame', '-b:a', '192k');
        break;
      case 'wav':
        args.push('-c:a', 'pcm_s16le');
        break;
      case 'flac':
        args.push('-c:a', 'flac');
        break;
      default:
        args.push('-c:a', 'aac', '-b:a', '192k');
    }
  } else if (!probe.hasVideo) {
    // 输入无视频流时退回音频编码，避免空视频流
    args.push('-vn', '-c:a', 'aac', '-b:a', '192k');
  } else if (format === 'webm') {
    args.push('-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-c:a', 'libopus', '-b:a', '128k');
  } else {
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
    );
    if (format === 'mp4' || format === 'mov') {
      args.push('-movflags', '+faststart');
    }
  }

  args.push(output);
  return args;
}
