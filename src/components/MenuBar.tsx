/** 顶部菜单栏：点击展开、悬停切换、Esc / 点击外部关闭。 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MENUS } from '@/menus';
import type { MenuEntry, MenuItem, MenuCheck } from '@/menus';
import { runCommand, useCommandAvailability } from '@/commands';
import { useAppStore } from '@/store';
import { confirmDiscardChanges, openProjectFile } from '@/io/actions';
import { readRecent, type RecentProject } from '@/io/recent';
import { Icon, Logo } from './Icons';
import type { IconName } from './Icons';
import styles from './MenuBar.module.css';

type ThemeValue = 'dark' | 'light' | 'system';

const THEME_OPTIONS: Array<{ value: ThemeValue; label: string; icon: IconName }> = [
  { value: 'light', label: '亮色主题', icon: 'sun' },
  { value: 'dark', label: '暗色主题', icon: 'moon' },
  { value: 'system', label: '跟随系统', icon: 'monitor' },
];

function isSeparator(entry: MenuEntry): entry is { separator: true } {
  return 'separator' in entry;
}

function isHead(entry: MenuEntry): entry is { head: string } {
  return 'head' in entry;
}

function isItem(entry: MenuEntry): entry is MenuItem {
  return 'command' in entry;
}

export function MenuBar() {
  const [open, setOpen] = useState<string | null>(null);
  const [anchor, setAnchor] = useState({ left: 0, top: 0 });
  const barRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());

  const theme = useAppStore((state) => state.settings.theme);
  const snap = useAppStore((state) => state.settings.snap);
  const projectName = useAppStore((state) => state.project.name);
  const modified = useAppStore((state) => state.project.modified);
  const setTheme = useAppStore((state) => state.setTheme);
  const availability = useCommandAvailability();
  const [recent, setRecent] = useState<RecentProject[]>([]);

  useEffect(() => {
    if (open === '文件') setRecent(readRecent());
  }, [open]);

  const flags: Record<MenuCheck, boolean> = {
    themeDark: theme === 'dark',
    themeLight: theme === 'light',
    themeSystem: theme === 'system',
    snap,
  };

  useEffect(() => {
    if (!open) return;
    const closeIfOutside = (event: Event) => {
      const target = event.target as Element | null;
      if (!target || typeof target.closest !== 'function') {
        setOpen(null);
        return;
      }
      // 菜单按钮自己负责切换；下拉项点击后自行关闭。
      if (target.closest('[data-menu-button]') || target.closest('[data-menu-popup]')) return;
      setOpen(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(null);
    };
    const onBlur = () => setOpen(null);
    // pointerdown 在部分 WebView / 原生控件上不触发，补 mousedown 兜底。
    window.addEventListener('pointerdown', closeIfOutside, true);
    window.addEventListener('mousedown', closeIfOutside, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointerdown', closeIfOutside, true);
      window.removeEventListener('mousedown', closeIfOutside, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
    };
  }, [open]);

  const current = MENUS.find((menu) => menu.label === open) ?? null;

  // 下拉菜单挂的是 fixed 定位，坐标只在打开那一刻算一次的话，之后窗口缩放、
  // 工程名变化、工具栏增删把菜单按钮挤走，面板就会留在原位跟按钮脱节。
  // 这里在打开期间逐帧对齐锚点按钮，同时保证不越过窗口右边缘。
  useLayoutEffect(() => {
    if (!open) return;
    let frame = 0;
    const sync = () => {
      const button = buttonRefs.current.get(open);
      if (button) {
        const rect = button.getBoundingClientRect();
        const width = popupRef.current?.offsetWidth ?? 216;
        const maxLeft = Math.max(8, window.innerWidth - width - 8);
        const left = Math.min(Math.max(8, rect.left), maxLeft);
        const top = rect.bottom;
        setAnchor((prev) =>
          Math.abs(prev.left - left) < 0.5 && Math.abs(prev.top - top) < 0.5 ? prev : { left, top },
        );
      }
      frame = window.requestAnimationFrame(sync);
    };
    sync();
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  return (
    <div className={styles.bar} ref={barRef}>
      <div className={styles.brand}>
        <Logo />
        <span className={styles.brandName}>OkVideo</span>
        <span className={styles.project} title={projectName}>
          {projectName}
          {modified ? <i className={styles.dot} title="有未保存的修改" /> : null}
        </span>
      </div>

      <div className={styles.menus}>
        {MENUS.map((menu) => (
          <button
            key={menu.label}
            type="button"
            data-menu-button
            ref={(element) => {
              if (element) buttonRefs.current.set(menu.label, element);
              else buttonRefs.current.delete(menu.label);
            }}
            className={`${styles.menuButton} ${open === menu.label ? styles.menuButtonOpen : ''}`}
            onPointerDown={() => {
              setOpen((value) => (value === menu.label ? null : menu.label));
            }}
            onPointerEnter={() => {
              if (open) setOpen(menu.label);
            }}
          >
            {menu.label}
          </button>
        ))}
      </div>

      <div className={styles.themeSwitch} role="group" aria-label="界面主题">
        {THEME_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`${styles.themeButton} ${theme === option.value ? styles.themeButtonActive : ''}`}
            title={`${option.label}${option.value === 'system' ? '（跟随 Windows）' : ''}`}
            aria-pressed={theme === option.value}
            onClick={() => setTheme(option.value)}
          >
            <Icon name={option.icon} size={14} />
          </button>
        ))}
      </div>

      {current ? (
        <div
          className={styles.dropdown}
          data-menu-popup
          ref={popupRef}
          style={{ left: anchor.left, top: anchor.top }}
        >
          {current.entries.map((entry, index) => {
            if (isSeparator(entry)) return <div key={`sep-${index}`} className={styles.sep} />;
            if (isHead(entry)) return <div key={`head-${index}`} className={styles.head}>{entry.head}</div>;
            if (!isItem(entry)) return null;
            const checked = entry.check ? flags[entry.check] : false;
            const blocked = availability[entry.command];
            return (
              <button
                key={entry.command}
                type="button"
                className={`${styles.item} ${blocked ? styles.itemDisabled : ''}`}
                disabled={Boolean(blocked)}
                title={blocked ?? undefined}
                onClick={() => {
                  setOpen(null);
                  runCommand(entry.command);
                }}
              >
                <span className={styles.check}>{checked ? <Icon name="check" size={13} /> : null}</span>
                <span className={styles.label}>{entry.label}</span>
                {entry.accel ? <span className={styles.accel}>{entry.accel}</span> : null}
              </button>
            );
          })}
          {current.label === '文件' ? (
            <>
              <div className={styles.sep} />
              {recent.length === 0 ? (
                <div className={`${styles.item} ${styles.itemDisabled}`}>
                  <span className={styles.label}>无最近工程</span>
                </div>
              ) : (
                recent.map((entry) => (
                  <button
                    key={entry.path}
                    type="button"
                    className={styles.item}
                    title={entry.path}
                    onClick={() => {
                      setOpen(null);
                      if (confirmDiscardChanges()) void openProjectFile(entry.path);
                    }}
                  >
                    <span className={styles.check} />
                    <span className={styles.label}>{entry.name}</span>
                  </button>
                ))
              )}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
