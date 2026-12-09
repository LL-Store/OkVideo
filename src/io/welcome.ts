/**
 * 欢迎屏首次展示标记：记录本次安装是否已自动弹出过欢迎屏。
 *
 * 仅用于避免每次空启动都打扰用户；从文件菜单可随时手动再次打开欢迎屏。
 * 存储不可用时按「未展示」处理，不影响正常编辑。
 */

const WELCOME_KEY = 'okvideo:welcomeShown';

/** 是否已自动展示过欢迎屏。 */
export function hasShownWelcome(): boolean {
  try {
    return localStorage.getItem(WELCOME_KEY) === '1';
  } catch {
    return false;
  }
}

/** 标记欢迎屏已自动展示。 */
export function markWelcomeShown(): void {
  try {
    localStorage.setItem(WELCOME_KEY, '1');
  } catch {
    // 存储不可用忽略
  }
}
