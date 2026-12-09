/**
 * 应用根组件：预览面板接入后形成完整编辑工作区，播放时钟由这里驱动。
 * 工作区标签、对话框与全局快捷键在最后一次装配时补齐。
 */

import { useEffect } from 'react';
import styles from './App.module.css';
import { MenuBar } from './components/MenuBar';
import { PreviewPanel } from './components/PreviewPanel';
import { MediaLibrary } from './components/MediaLibrary';
import { OptionsBar } from './components/OptionsBar';
import { TimelinePanel } from './components/TimelinePanel';
import { StatusBar } from './components/StatusBar';
import { Toast } from './components/Toast';
import { applyTheme, projectDuration, useAppStore } from './store';
import { checkAutosaveForRecovery, installNativeIntegration } from './io/actions';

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

function usePlaybackClock() {
  const playing = useAppStore((state) => state.playing);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const state = useAppStore.getState();
      const delta = Math.min(0.25, (now - last) / 1000);
      last = now;
      const total = projectDuration(state.project);
      const next = state.playhead + delta;
      if (next >= total) {
        state.setPlayhead(total);
        state.setPlaying(false);
        return;
      }
      state.setPlayhead(next);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
}

export function App() {
  usePlaybackClock();
  useTheme();

  useEffect(() => {
    let dispose: (() => void) | undefined;
    void (async () => {
      dispose = await installNativeIntegration();
      checkAutosaveForRecovery();
    })();
    return () => dispose?.();
  }, []);

  useEffect(() => {
    const flush = () => useAppStore.getState().flushAutosave();
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, []);

  return (
    <div className={styles.app}>
      <MenuBar />

      <div className={styles.main}>
        <PreviewPanel />
        <MediaLibrary />
      </div>

      <OptionsBar />
      <TimelinePanel />
      <StatusBar />

      <Toast />
    </div>
  );
}
