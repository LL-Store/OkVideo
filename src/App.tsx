/**
 * 应用根组件：菜单 / 工作区标签 / 预览 / 素材库 / 工具栏 / 时间线 / 状态栏。
 * 播放时钟与全局快捷键都在这里统一收口。
 */

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import styles from './App.module.css';
import { MenuBar } from './components/MenuBar';
import { TabStrip, CapturePanel, SharePanel, ToolsPanel } from './components/ModePanels';
import { PreviewPanel } from './components/PreviewPanel';
import { MediaLibrary } from './components/MediaLibrary';
import { OptionsBar } from './components/OptionsBar';
import { TimelinePanel } from './components/TimelinePanel';
import { StatusBar } from './components/StatusBar';
import { Toast } from './components/Toast';
import { DialogHost } from './components/Dialogs';
import { applyTheme, projectDuration, useAppStore } from './store';
import { runCommand } from './commands';
import { installNativeIntegration, checkAutosaveForRecovery } from './io/actions';
import { hasShownWelcome, markWelcomeShown } from './io/welcome';
import { isEditableTarget } from './utils/dom';

const TIMELINE_MIN = 180;
const PREVIEW_MIN = 300;
const TIMELINE_KEY = 'okvideo.timelineHeight';

function clampTimeline(value: number) {
  const max = Math.max(TIMELINE_MIN, window.innerHeight - PREVIEW_MIN);
  return Math.round(Math.min(max, Math.max(TIMELINE_MIN, value)));
}

function readTimelineHeight(): number | null {
  try {
    const raw = localStorage.getItem(TIMELINE_KEY);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? clampTimeline(value) : null;
  } catch {
    return null;
  }
}

/** 可拖拽的时间线分隔条：上下拖动改高度，双击恢复默认 */
function TimelineSplitter({
  height,
  onChange,
}: {
  height: number | null;
  onChange: (value: number | null) => void;
}) {
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const panel = event.currentTarget.nextElementSibling as HTMLElement | null;
    dragRef.current = {
      startY: event.clientY,
      startHeight: height ?? panel?.getBoundingClientRect().height ?? 0,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    event.preventDefault();
    onChange(clampTimeline(drag.startHeight - (event.clientY - drag.startY)));
  };

  const finish = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (height) {
      try {
        localStorage.setItem(TIMELINE_KEY, String(height));
      } catch {
        // 忽略存储失败，拖拽本身不受影响
      }
    }
  };

  return (
    <div
      className={`${styles.splitter} ${dragging ? styles.splitterActive : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onDoubleClick={() => {
        onChange(null);
        try {
          localStorage.removeItem(TIMELINE_KEY);
        } catch {
          // 忽略
        }
      }}
      title="拖动调整时间线高度，双击恢复默认"
    >
      <span className={styles.splitterGrip} />
    </div>
  );
}

function usePlaybackClock() {
  const playing = useAppStore((state) => state.playing);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    // 按工程帧率把 rAF 累积成整帧再提交 playhead：30fps 工程下 React 重渲染量
    // 直接减半；video 元素自身仍由浏览器连续解码，时钟只做纠偏与 UI 驱动。
    let acc = 0;
    const tick = (now: number) => {
      const state = useAppStore.getState();
      const delta = Math.min(0.25, (now - last) / 1000);
      last = now;
      const fps = Math.max(1, state.project.fps || 30);
      const frameDur = 1 / fps;
      acc += delta;
      const total = projectDuration(state.project);
      let next = state.playhead;
      // 一帧内最多追 4 步，避免长时间掉帧后一次性跳过太多
      let steps = 0;
      while (acc >= frameDur && steps < 4) {
        next += frameDur;
        acc -= frameDur;
        steps += 1;
      }
      if (next >= total) {
        state.setPlayhead(total);
        state.setPlaying(false);
        return;
      }
      if (steps > 0) state.setPlayhead(next);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
}

function useTheme() {
  const theme = useAppStore((state) => state.settings.theme);
  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyTheme('system');
    query.addEventListener('change', handler);
    return () => query.removeEventListener('change', handler);
  }, [theme]);
}

function useShortcuts() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const state = useAppStore.getState();

      if (event.key === 'Escape' && state.dialog) {
        event.preventDefault();
        state.closeDialog();
        return;
      }
      if (state.dialog) return;
      if (isEditableTarget(event.target)) return;

      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase();
        const handled = () => event.preventDefault();
        if (event.shiftKey) {
          switch (key) {
            case 's':
              handled();
              runCommand('file.saveAs');
              return;
            case 'f':
              handled();
              runCommand('view.zoomFit');
              return;
            case 'z':
              handled();
              state.redo();
              return;
            default:
              break;
          }
        }
        switch (key) {
          case 'n':
            handled();
            runCommand('file.new');
            return;
          case 'o':
            handled();
            runCommand('file.open');
            return;
          case 's':
            handled();
            runCommand('file.save');
            return;
          case 'i':
            handled();
            runCommand('file.import');
            return;
          case 'e':
            handled();
            runCommand('file.export');
            return;
          case 'z':
            handled();
            state.undo();
            return;
          case 'y':
            handled();
            state.redo();
            return;
          case 'k':
            handled();
            runCommand('edit.split');
            return;
          case 'c':
            handled();
            runCommand('edit.copy');
            return;
          case 'v':
            handled();
            runCommand('edit.paste');
            return;
          case 'd':
            handled();
            runCommand('edit.duplicate');
            return;
          case '=':
          case '+':
            handled();
            runCommand('view.zoomIn');
            return;
          case '-':
            handled();
            runCommand('view.zoomOut');
            return;
          default:
            break;
        }
        return;
      }

      if (event.altKey) return;

      switch (event.key) {
        case ' ':
          event.preventDefault();
          state.togglePlay();
          return;
        case 'Delete':
        case 'Backspace':
          event.preventDefault();
          runCommand(event.shiftKey ? 'edit.ripple' : 'edit.delete');
          return;
        case 'ArrowLeft': {
          event.preventDefault();
          const step = 1 / (state.project.fps || 30);
          state.setPlaying(false);
          state.setPlayhead(state.playhead - step);
          return;
        }
        case 'ArrowRight': {
          event.preventDefault();
          const step = 1 / (state.project.fps || 30);
          state.setPlaying(false);
          state.setPlayhead(state.playhead + step);
          return;
        }
        case 'Home':
          event.preventDefault();
          state.setPlayhead(0);
          return;
        case 'End':
          event.preventDefault();
          state.setPlayhead(projectDuration(state.project));
          return;
        default:
          break;
      }

      if (event.key.toLowerCase() === 't') {
        event.preventDefault();
        runCommand('track.insertText');
      }

      if (event.key.toLowerCase() === 'm') {
        event.preventDefault();
        runCommand('edit.marker');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

export function App() {
  const tab = useAppStore((state) => state.activeTab);
  const setTab = useAppStore((state) => state.setActiveTab);
  const [timelineHeight, setTimelineHeight] = useState<number | null>(readTimelineHeight);

  usePlaybackClock();
  useTheme();
  useShortcuts();

  useEffect(() => {
    let dispose: (() => void) | undefined;
    void (async () => {
      // 先处理启动参数/双击工程，再检查自动保存，避免恢复弹框被新打开的工程挤掉
      dispose = await installNativeIntegration();
      checkAutosaveForRecovery();
      // 无启动工程、无恢复快照、未载入素材时，首次启动自动弹出欢迎屏
      const state = useAppStore.getState();
      const hasLoaded =
        Boolean(state.filePath) || state.assets.length > 0 || state.dialog === 'recover';
      if (!hasLoaded && !hasShownWelcome()) {
        state.openDialog('welcome');
        markWelcomeShown();
      }
    })();
    return () => dispose?.();
  }, []);

  useEffect(() => {
    const flush = () => useAppStore.getState().flushAutosave();
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, []);

  return (
    <div
      className={styles.app}
      style={{ '--timeline-height': timelineHeight ? `${timelineHeight}px` : undefined } as CSSProperties}
    >
      <MenuBar />
      <TabStrip tab={tab} onChange={setTab} />

      <div className={styles.main}>
        {tab === 'edit' ? (
          <>
            <PreviewPanel />
            <MediaLibrary />
          </>
        ) : tab === 'capture' ? (
          <CapturePanel />
        ) : tab === 'tools' ? (
          <ToolsPanel />
        ) : (
          <SharePanel />
        )}
      </div>

      {tab === 'edit' ? (
        <>
          <OptionsBar />
          <TimelineSplitter height={timelineHeight} onChange={setTimelineHeight} />
        </>
      ) : null}

      <TimelinePanel />
      <StatusBar />

      <Toast />
      <DialogHost />
    </div>
  );
}
