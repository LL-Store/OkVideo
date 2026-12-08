/** 顶部菜单栏：点击展开、悬停切换、Esc / 点击外部关闭。 */

import { useEffect, useRef, useState } from 'react';
import { MENUS } from '@/menus';
import type { MenuEntry, MenuItem, MenuCheck } from '@/menus';
import { runCommand } from '@/commands';
import { useAppStore } from '@/store';
import { Icon, Logo } from './Icons';
import styles from './MenuBar.module.css';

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
  const [left, setLeft] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);

  const theme = useAppStore((state) => state.settings.theme);
  const snap = useAppStore((state) => state.settings.snap);
  const projectName = useAppStore((state) => state.project.name);
  const modified = useAppStore((state) => state.project.modified);
  const canUndo = useAppStore((state) => state.past.length > 0);
  const canRedo = useAppStore((state) => state.future.length > 0);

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
            className={`${styles.menuButton} ${open === menu.label ? styles.menuButtonOpen : ''}`}
            onPointerDown={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setLeft(rect.left);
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

      <div className={styles.quick}>
        <button
          type="button"
          className={styles.quickButton}
          title="撤销 (Ctrl+Z)"
          disabled={!canUndo}
          onClick={() => runCommand('edit.undo')}
        >
          <Icon name="undo" />
        </button>
        <button
          type="button"
          className={styles.quickButton}
          title="重做 (Ctrl+Y)"
          disabled={!canRedo}
          onClick={() => runCommand('edit.redo')}
        >
          <Icon name="redo" />
        </button>
      </div>

      {current ? (
        <div className={styles.dropdown} data-menu-popup style={{ left }}>
          {current.entries.map((entry, index) => {
            if (isSeparator(entry)) return <div key={`sep-${index}`} className={styles.sep} />;
            if (isHead(entry)) return <div key={`head-${index}`} className={styles.head}>{entry.head}</div>;
            if (!isItem(entry)) return null;
            const checked = entry.check ? flags[entry.check] : false;
            return (
              <button
                key={entry.command}
                type="button"
                className={styles.item}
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
        </div>
      ) : null}
    </div>
  );
}
