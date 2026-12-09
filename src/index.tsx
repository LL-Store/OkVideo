/** 应用入口：先加载设计令牌与全局样式，再挂载根组件。 */

import './styles/tokens.css';
import './styles/global.css';
import { createRoot } from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { App } from './App';
import { isNative } from './io/native';

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

/** 桌面应用观感：屏蔽 WebView 默认右键菜单，文本输入框保留系统菜单。 */
document.addEventListener(
  'contextmenu',
  (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, [contenteditable="true"]')) return;
    event.preventDefault();
  },
  true,
);

createRoot(root).render(<App />);

/** 桌面版启动后把窗口摆到当前显示器中央（覆盖系统默认的级联位置）。 */
if (isNative()) {
  window.setTimeout(() => {
    void getCurrentWindow().center().catch(() => undefined);
  }, 0);
}
