/** 命令入口：菜单、工具栏、快捷键共用一套 id。 */

import { useMemo } from 'react';
import { useAppStore } from '@/store';
import { MENUS } from '@/menus';
import { MIN_CLIP_DURATION } from '@/constants';
import { importMediaDialog, openProjectDialog, saveProjectTo, replaceSelectedClip, freezeSelectedFrame, insertStillFrame } from '@/io/actions';
import { exportSrt, importSrt } from '@/subtitle/actions';
import { exportCurrentFrame } from '@/export/frame';
import { isNative } from '@/io/native';
import { getCurrentWindow } from '@tauri-apps/api/window';

async function saveDirect(): Promise<void> {
  const state = useAppStore.getState();
  if (!state.filePath) {
    state.openDialog('save');
    return;
  }
  await saveProjectTo(state.filePath, state.packMedia);
}

function exitApp(): Promise<void> | void {
  const state = useAppStore.getState();
  if (state.project.modified) {
    const ok = window.confirm('工程还没保存，确定退出吗？');
    if (!ok) return;
  }
  useAppStore.getState().flushAutosave();
  if (isNative()) {
    return getCurrentWindow().close();
  }
  window.close();
}

/**
 * 命令当前为什么不能执行：返回 null 表示可执行，返回字符串表示禁用原因。
 *
 * 菜单项与工具栏按钮共用同一份判断，避免出现「按钮是灰的但菜单还能点」，
 * 或者点了没反应的哑按钮。这里只看状态，不发命令、不弹提示。
 */
export function blockedReason(command: string): string | null {
  const state = useAppStore.getState();
  const hasSelection = state.selection.length > 0;
  const hasClips = state.project.tracks.some((track) => track.clips.length > 0);
  const hasSubtitle = state.project.tracks.some((track) =>
    track.clips.some((clip) => clip.kind === 'text'),
  );
  const hasMissing = state.project.tracks.some((track) =>
    track.clips.some((clip) => clip.missing),
  );
  const subtitleTrack = state.project.tracks.find((track) => track.type === 'subtitle');

  switch (command) {
    case 'edit.undo':
      return state.past.length ? null : '没有可撤销的操作';
    case 'edit.redo':
      return state.future.length ? null : '没有可重做的操作';
    case 'edit.split': {
      // 没有选中片段时 splitSelected 会退化成「按播放头分割」，
      // 所以只要播放头真的落在某个片段中间就应该可点。
      if (hasSelection) return null;
      const underPlayhead = state.project.tracks.some(
        (track) =>
          !track.locked &&
          track.clips.some(
            (clip) =>
              state.playhead > clip.start + MIN_CLIP_DURATION &&
              state.playhead < clip.start + clip.duration - MIN_CLIP_DURATION,
          ),
      );
      return underPlayhead ? null : '把播放头移到片段中间，或先选中片段';
    }
    case 'edit.copy':
    case 'edit.duplicate':
    case 'edit.delete':
    case 'edit.ripple':
    case 'edit.properties':
      return hasSelection ? null : '先选中片段';
    case 'clip.replace': {
      const hasMedia = state.project.tracks.some((track) =>
        track.clips.some(
          (clip) => state.selection.includes(clip.id) && clip.kind !== 'text' && clip.kind !== 'color',
        ),
      );
      return hasMedia ? null : '先选中要替换的媒体片段';
    }
    case 'clip.replaceBatch': {
      const hasMedia = state.project.tracks.some((track) =>
        track.clips.some(
          (clip) => state.selection.includes(clip.id) && clip.kind !== 'text' && clip.kind !== 'color',
        ),
      );
      return hasMedia ? null : '先选中要批量替换的媒体片段';
    }
    case 'clip.freeze': {
      const flat = state.project.tracks.flatMap((track) => track.clips);
      const selected = flat.find((clip) => state.selection.includes(clip.id));
      const target =
        selected ??
        flat.find((clip) => state.playhead >= clip.start && state.playhead < clip.start + clip.duration);
      if (!target) return '先选中要定格的视频片段';
      if (target.kind !== 'video') return '只有视频片段可以定格为静帧';
      if (target.reverse) return '倒放片段暂不支持定格帧';
      return null;
    }
    case 'clip.insertStill': {
      const flat = state.project.tracks.flatMap((track) => track.clips);
      const selected = flat.find((clip) => state.selection.includes(clip.id));
      const target =
        selected ??
        flat.find((clip) => state.playhead >= clip.start && state.playhead < clip.start + clip.duration);
      if (!target) return '先选中要插入静帧的视频片段';
      if (target.kind !== 'video') return '只有视频片段可以插入静帧';
      if (target.reverse) return '倒放片段暂不支持插入静帧';
      const localT = Math.max(0, Math.min(state.playhead - target.start, target.duration));
      if (localT <= MIN_CLIP_DURATION || localT >= target.duration - MIN_CLIP_DURATION) {
        return '播放头需落在片段内部、两侧留出余量后再插入静帧';
      }
      return null;
    }
    case 'layer.up':
    case 'layer.down':
    case 'layer.top':
    case 'layer.bottom': {
      const overlayPicture = state.project.tracks.some((track) =>
        track.type === 'overlay' &&
        track.clips.some(
          (clip) =>
            state.selection.includes(clip.id) &&
            (clip.kind === 'video' || clip.kind === 'image'),
        ),
      );
      return overlayPicture ? null : '选中叠加轨上的画中画片段后再调整层级';
    }
    case 'edit.paste':
      return state.clipboard.length ? null : '剪贴板里还没有片段';
    case 'edit.group':
      return state.selection.length >= 2 ? null : '至少选中两个片段才能编组';
    case 'clip.link': {
      const mediaCount = state.project.tracks.reduce(
        (count, track) =>
          count +
          track.clips.filter(
            (clip) =>
              state.selection.includes(clip.id) && clip.kind !== 'text' && clip.kind !== 'color',
          ).length,
        0,
      );
      return mediaCount >= 2 ? null : '至少选中两个媒体片段才能建立链接';
    }
    case 'clip.unlink': {
      const linked = state.project.tracks.some((track) =>
        track.clips.some((clip) => state.selection.includes(clip.id) && clip.linkId),
      );
      return linked ? null : '选中的片段没有建立链接';
    }
    case 'edit.ungroup': {
      const hasGroup = state.project.tracks.some((track) =>
        track.clips.some((clip) => clip.groupId && state.selection.includes(clip.id)),
      );
      return hasGroup ? null : '选中的片段不在任何编组里';
    }
    case 'track.remove':
      return state.project.tracks.length > 1 ? null : '至少保留一条轨道';
    case 'track.insertText':
      return subtitleTrack ? null : '先新增一条字幕轨';
    case 'track.addBookendLead':
    case 'track.addBookendTail': {
      const hasVideoTrack = state.project.tracks.some((track) => track.type === 'video');
      return hasVideoTrack ? null : '先新增一条视频轨道';
    }
    case 'file.relink':
      return hasMissing ? null : '工程里没有缺失的素材';
    case 'file.exportSrt':
      return hasSubtitle ? null : '工程里还没有字幕片段';
    case 'file.export':
    case 'file.exportFrame':
      return hasClips ? null : '工程里还没有素材';
    default:
      return null;
  }
}

/**
 * 菜单与工具栏共用的禁用原因表。
 *
 * zustand 里逐个字段订阅太碎，这里用一条签名做依赖：只要撤销栈、选区、
 * 剪贴板、轨道内容里任意一项变了，签名就变，禁用状态随之重算。
 */
export function useCommandAvailability(): Record<string, string> {
  const signature = useAppStore((state) =>
    [
      state.past.length,
      state.future.length,
      state.selection.length,
      state.clipboard.length,
      state.filePath ? 1 : 0,
      state.project.tracks.length,
      state.project.tracks.map((track) => track.clips.length).join(','),
      state.playhead.toFixed(2),
      state.project.tracks.some((track) => track.clips.some((clip) => clip.missing)) ? 1 : 0,
      state.project.tracks.some((track) =>
        track.clips.some((clip) => clip.groupId && state.selection.includes(clip.id)),
      )
        ? 1
        : 0,
    ].join('|'),
  );

  return useMemo(() => {
    const commands = new Set<string>();
    for (const menu of MENUS) {
      for (const entry of menu.entries) {
        if ('command' in entry) commands.add(entry.command);
      }
    }
    const map: Record<string, string> = {};
    for (const command of commands) {
      const reason = blockedReason(command);
      if (reason) map[command] = reason;
    }
    return map;
    // signature 变化即代表可用性可能变化
  }, [signature]);
}

export function runCommand(command: string): void {
  const state = useAppStore.getState();

  switch (command) {
    // ---- 文件 ----
    case 'file.new':
      state.openDialog('new');
      return;
    case 'file.open':
      void openProjectDialog();
      return;
    case 'file.welcome':
      state.openDialog('welcome');
      return;
    case 'file.version':
      state.openDialog('version');
      return;
    case 'file.save':
      void saveDirect();
      return;
    case 'file.saveAs':
      state.openDialog('save');
      return;
    case 'file.settings':
      state.openDialog('project');
      return;
    case 'file.import':
      void importMediaDialog();
      return;
    case 'file.importSrt':
      void importSrt();
      return;
    case 'file.exportSrt':
      void exportSrt();
      return;
    case 'file.relink': {
      const missing = state.project.tracks.some((track) =>
        track.clips.some((clip) => clip.missing),
      );
      if (!missing) {
        state.setNotice('当前工程没有缺失的素材');
        return;
      }
      state.openDialog('relink');
      return;
    }
    case 'file.export':
      state.openDialog('export');
      return;
    case 'file.exportFrame':
      void exportCurrentFrame();
      return;
    case 'file.exit':
      void exitApp();
      return;

    // ---- 编辑 ----
    case 'edit.undo':
      state.undo();
      return;
    case 'edit.redo':
      state.redo();
      return;
    case 'edit.split':
      state.splitSelected();
      return;
    case 'edit.copy':
      state.copySelected();
      return;
    case 'edit.paste':
      state.pasteAtPlayhead();
      return;
    case 'edit.duplicate':
      state.duplicateSelected();
      return;
    case 'edit.delete':
      state.deleteSelected();
      return;
    case 'edit.group':
      state.groupSelection();
      return;
    case 'edit.ungroup':
      state.ungroupSelection();
      return;
    case 'edit.ripple':
      state.rippleDeleteSelected();
      return;
    case 'edit.marker':
      state.addMarker();
      return;
    case 'edit.properties':
      if (state.selection.length) state.openDialog('properties');
      return;
    case 'clip.replace':
      void replaceSelectedClip();
      return;
    case 'clip.replaceBatch':
      state.openDialog('batchReplace');
      return;
    case 'clip.freeze':
      void freezeSelectedFrame();
      return;
    case 'clip.insertStill':
      void insertStillFrame();
      return;
    case 'clip.link':
      state.linkSelection();
      return;
    case 'clip.unlink':
      state.unlinkSelection();
      return;
    case 'layer.up':
      state.reorderClip(state.selection[state.selection.length - 1], 'up');
      return;
    case 'layer.down':
      state.reorderClip(state.selection[state.selection.length - 1], 'down');
      return;
    case 'layer.top':
      state.reorderClip(state.selection[state.selection.length - 1], 'top');
      return;
    case 'layer.bottom':
      state.reorderClip(state.selection[state.selection.length - 1], 'bottom');
      return;

    // ---- 轨道 ----
    case 'track.add.video':
      state.addTrack('video');
      return;
    case 'track.add.overlay':
      state.addTrack('overlay');
      return;
    case 'track.add.subtitle':
      state.addTrack('subtitle');
      return;
    case 'track.add.audio':
      state.addTrack('audio');
      return;
    case 'track.addAdjustment':
      state.addAdjustmentClip(state.playhead);
      return;
    case 'track.addBookendLead':
      state.addBookendClip('lead');
      return;
    case 'track.addBookendTail':
      state.addBookendClip('tail');
      return;
    case 'track.insertText': {
      const track =
        state.project.tracks.find((item) => item.type === 'subtitle') ??
        state.project.tracks.find((item) => item.id === state.selectedTrackId);
      if (track && track.type === 'subtitle') {
        state.insertTextClip(track.id, state.playhead);
      } else {
        state.setNotice('先新增一条字幕轨');
      }
      return;
    }
    case 'track.remove': {
      const trackId =
        state.selectedTrackId ?? state.project.tracks[state.project.tracks.length - 1]?.id;
      if (!trackId) return;
      if (state.project.tracks.length <= 1) {
        state.setNotice('至少保留一条轨道');
        return;
      }
      state.deleteTrack(trackId);
      return;
    }

    // ---- 视图 ----
    case 'view.zoomIn':
      state.zoomIn();
      return;
    case 'view.zoomOut':
      state.zoomOut();
      return;
    case 'view.zoomFit': {
      const viewport = document.querySelector<HTMLElement>('[data-timeline-scroll]');
      const width = viewport?.clientWidth ?? 900;
      state.fitTimeline(width);
      if (viewport) viewport.scrollLeft = 0;
      return;
    }
    case 'view.mixer':
      state.openDialog('mixer');
      return;
    case 'view.theme.dark':
      state.setTheme('dark');
      return;
    case 'view.theme.light':
      state.setTheme('light');
      return;
    case 'view.theme.system':
      state.setTheme('system');
      return;
    case 'view.snap':
      state.setSetting('snap', !state.settings.snap);
      return;

    // ---- 帮助 ----
    case 'help.shortcuts':
      state.openDialog('shortcuts');
      return;
    case 'help.about':
      state.openDialog('about');
      return;
    case 'app.settings':
      state.openDialog('settings');
      return;

    default:
      return;
  }
}
