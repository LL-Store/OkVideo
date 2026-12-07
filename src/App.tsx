/**
 * 应用根组件：工程骨架阶段的占位页面。
 * 菜单、预览、素材库、时间线等模块按后续提交逐层接入。
 */

import styles from './App.module.css';

export function App() {
  return (
    <div className={styles.app}>
      <div className={styles.boot}>
        <span className={styles.mark}>OkVideo</span>
        <span className={styles.hint}>多轨道视频剪辑 · 工程初始化完成</span>
      </div>
    </div>
  );
}
