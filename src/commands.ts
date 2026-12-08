/** 命令入口：菜单、工具栏、快捷键共用一套 id。 */

import { useAppStore } from '@/store';
import { importMediaDialog, openProjectDialog, saveProjectTo } from '@/io/actions';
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

async function exitApp(): Promise<void> {
  const state = useAppStore.getState();
  if (state.project.modified) {
    const ok = window.confirm('工程还没保存，确定退出吗？');
    if (!ok) return;
  }
  useAppStore.getState().flushAutosave();
  if (isNative()) {
    await getCurrentWindow().close();
  } else {
    window.close();
  }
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
