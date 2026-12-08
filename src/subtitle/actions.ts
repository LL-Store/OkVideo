/** SRT 导入 / 导出：走原生文件对话框，浏览器预览模式给出提示。 */

import { useAppStore } from '@/store';
import {
  baseName,
  isNative,
  pickSavePath,
  pickSubtitlePath,
  readText,
  writeText,
} from '@/io/native';
import { clipEnd } from '@/timeline/ops';
import { formatSrt, parseSrt } from './srt';

export async function importSrt(): Promise<void> {
  if (!isNative()) {
    useAppStore.getState().setNotice('浏览器预览模式不支持读取字幕文件，请使用桌面版');
    return;
  }
  const path = await pickSubtitlePath();
  if (!path) return;
  try {
    const cues = parseSrt(await readText(path));
    if (!cues.length) {
      useAppStore.getState().setNotice('这个 SRT 文件里没有可用的字幕条目');
      return;
    }
    useAppStore.getState().addSubtitleCues(cues);
    useAppStore.getState().setNotice(`已导入 ${cues.length} 条字幕 · ${baseName(path)}`);
  } catch (error) {
    useAppStore.getState().setNotice(`字幕导入失败：${(error as Error).message}`);
  }
}

export async function exportSrt(): Promise<void> {
  const { project, setNotice } = useAppStore.getState();
  const cues = project.tracks
    .filter((track) => track.type === 'subtitle' && track.enabled)
    .flatMap((track) =>
      track.clips
        .filter((clip) => clip.kind === 'text' && clip.text?.content.trim())
        .map((clip) => ({
          start: clip.start,
          end: clipEnd(clip),
          text: clip.text?.content ?? '',
        })),
    );

  if (!cues.length) {
    setNotice('时间线上还没有可导出的字幕');
    return;
  }
  if (!isNative()) {
    setNotice('浏览器预览模式不支持保存字幕文件，请使用桌面版');
    return;
  }

  const path = await pickSavePath(`${project.name || '字幕'}.srt`, [
    { name: 'SRT 字幕', extensions: ['srt'] },
  ]);
  if (!path) return;
  try {
    await writeText(path, formatSrt(cues));
    setNotice(`已导出 ${cues.length} 条字幕到 ${path}`);
  } catch (error) {
    setNotice(`字幕导出失败：${(error as Error).message}`);
  }
}
