/**
 * 应用根组件：在菜单 / 素材库之外接入工具栏与多轨道时间线，预览仍为占位。
 */

import { useEffect } from 'react';
import styles from './App.module.css';
import { MenuBar } from './components/MenuBar';
import { MediaLibrary } from './components/MediaLibrary';
import { OptionsBar } from './components/OptionsBar';
import { TimelinePanel } from './components/TimelinePanel';
import { StatusBar } from './components/StatusBar';
import { Toast } from './components/Toast';
import { applyTheme, useAppStore } from './store';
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

export function App() {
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
        <div className={styles.placeholder}>预览面板</div>
        <MediaLibrary />
      </div>

      <OptionsBar />
      <TimelinePanel />
      <StatusBar />

      <Toast />
    </div>
  );
}
