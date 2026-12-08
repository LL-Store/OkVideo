/**
 * 应用根组件：菜单 / 素材库 / 状态栏已接通，预览与时间线随后续提交补齐。
 * 主题跟随与原生集成统一收口在这里。
 */

import { useEffect } from 'react';
import styles from './App.module.css';
import { MenuBar } from './components/MenuBar';
import { MediaLibrary } from './components/MediaLibrary';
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
      // 先处理启动参数/双击工程，再检查自动保存，避免恢复弹框被新打开的工程挤掉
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

      <StatusBar />
      <Toast />
    </div>
  );
}
