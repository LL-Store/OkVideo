/** 时间线上方的工具栏：剪辑动作与导出入口。 */

import { runCommand } from '@/commands';
import { useAppStore } from '@/store';
import { Icon } from './Icons';
import type { IconName } from './Icons';
import styles from './OptionsBar.module.css';

interface ToolButtonProps {
  icon: IconName;
  label: string;
  title?: string;
  disabled?: boolean;
  onClick: () => void;
}

function ToolButton({ icon, label, title, disabled, onClick }: ToolButtonProps) {
  return (
    <button
      type="button"
      className={styles.tool}
      title={title ?? label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={15} />
      <span>{label}</span>
    </button>
  );
}

export function OptionsBar() {
  const hasSelection = useAppStore((state) => state.selection.length > 0);
  const selectionCount = useAppStore((state) => state.selection.length);
  const hasGroupInSelection = useAppStore((state) =>
    state.project.tracks.some((track) =>
      track.clips.some((clip) => clip.groupId && state.selection.includes(clip.id)),
    ),
  );
  const clipboard = useAppStore((state) => state.clipboard.length > 0);
  const canUndo = useAppStore((state) => state.past.length > 0);
  const canRedo = useAppStore((state) => state.future.length > 0);

  return (
    <div className={styles.bar}>
      <div className={styles.group}>
        <ToolButton icon="undo" label="撤销" disabled={!canUndo} onClick={() => runCommand('edit.undo')} />
        <ToolButton icon="redo" label="重做" disabled={!canRedo} onClick={() => runCommand('edit.redo')} />
      </div>

      <span className={styles.divider} />

      <div className={styles.group}>
        <ToolButton icon="scissors" label="分割" onClick={() => runCommand('edit.split')} />
        <ToolButton icon="copy" label="复制" disabled={!hasSelection} onClick={() => runCommand('edit.copy')} />
        <ToolButton icon="clipboard" label="粘贴" disabled={!clipboard} onClick={() => runCommand('edit.paste')} />
        <ToolButton icon="duplicate" label="再制" disabled={!hasSelection} onClick={() => runCommand('edit.duplicate')} />
        <ToolButton icon="trash" label="删除" disabled={!hasSelection} onClick={() => runCommand('edit.delete')} />
        <ToolButton
          icon="properties"
          label="属性"
          disabled={!hasSelection}
          onClick={() => runCommand('edit.properties')}
        />
        <ToolButton
          icon="layers"
          label="编组"
          title="把选中的多个片段编为一组（Ctrl / Shift 多选）"
          disabled={selectionCount < 2}
          onClick={() => runCommand('edit.group')}
        />
        <ToolButton
          icon="close"
          label="解组"
          title="把选中片段所在编组拆开"
          disabled={!hasGroupInSelection}
          onClick={() => runCommand('edit.ungroup')}
        />
      </div>

      <span className={styles.divider} />

      <div className={styles.group}>
        <ToolButton icon="text" label="插入字幕" onClick={() => runCommand('track.insertText')} />
        <ToolButton
          icon="list"
          label="字幕列表"
          title="集中编辑全部字幕内容，并批量应用字幕样式"
          onClick={() => useAppStore.getState().openDialog('subtitles')}
        />
      </div>

      <div className={styles.right}>
        <button type="button" className={styles.exportButton} onClick={() => runCommand('file.export')}>
          <Icon name="export" size={14} /> 导出
        </button>
      </div>
    </div>
  );
}
