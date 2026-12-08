/** 导出当前帧：按播放头位置渲染一张与工程同尺寸的 PNG。 */

import { useAppStore } from '@/store';
import { isNative, pickSavePath } from '@/io/native';
import { projectDuration } from '@/timeline/ops';
import { exportStillFrame } from './exportMedia';

function frameStamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(minutes).padStart(2, '0')}-${String(secs).padStart(2, '0')}`;
}

export async function exportCurrentFrame(): Promise<void> {
  const state = useAppStore.getState();
  const duration = projectDuration(state.project);
  if (duration <= 0.1) {
    state.setNotice('时间线还是空的，先拖入素材再导出');
    return;
  }
  const at = state.playhead;
  const hasPicture = state.project.tracks.some(
    (track) =>
      track.enabled &&
      track.type !== 'audio' &&
      track.clips.some(
        (clip) => at >= clip.start && at <= clip.start + clip.duration,
      ),
  );
  if (!hasPicture) {
    state.setNotice('播放头位置没有画面，无法导出当前帧');
    return;
  }
  if (!isNative()) {
    state.setNotice('浏览器预览模式不支持导出图片，请使用桌面版');
    return;
  }

  const name = `${state.project.name || '成片'}-${frameStamp(state.playhead)}.png`;
  const picked = await pickSavePath(name, [{ name: 'PNG 图片', extensions: ['png'] }]);
  if (!picked) return;

  state.setBusy('正在渲染当前帧…');
  try {
    const result = await exportStillFrame(state.project, state.playhead, picked);
    if (result.ok) {
      useAppStore.getState().setNotice(`当前帧已导出：${picked}`);
    } else {
      useAppStore.getState().setNotice(
        `当前帧导出失败：${result.log.split('\n').slice(-1)[0] || 'ffmpeg 返回了错误'}`,
      );
    }
  } catch (error) {
    useAppStore.getState().setNotice(`当前帧导出失败：${(error as Error).message}`);
  } finally {
    useAppStore.getState().setBusy(null);
  }
}
