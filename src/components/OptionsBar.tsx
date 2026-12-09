/** 时间线上方的工具栏：剪辑动作与导出入口。 */

import { runCommand, useCommandAvailability } from '@/commands';
import { useAppStore } from '@/store';
import { Icon } from './Icons';
import type { IconName } from './Icons';
import styles from './OptionsBar.module.css';

interface ToolButtonProps {
  icon: IconName;
  label: string;
  title?: string;
  /** 不可执行时的原因：有值即禁用，并作为悬停提示 */
  blocked?: string | null;
  onClick: () => void;
}

function ToolButton({ icon, label, title, blocked, onClick }: ToolButtonProps) {
  return (
    <button
      type="button"
      className={styles.tool}
      title={blocked ?? title ?? label}
      disabled={Boolean(blocked)}
      onClick={onClick}
    >
      <Icon name={icon} size={15} />
      <span>{label}</span>
    </button>
  );
}

export function OptionsBar() {
  const availability = useCommandAvailability();
  const blocked = (command: string) => availability[command] ?? null;
  const openDialog = useAppStore((state) => state.openDialog);

  return (
    <div className={styles.bar}>
      <div className={styles.group}>
        <ToolButton icon="undo" label="撤销" blocked={blocked('edit.undo')} onClick={() => runCommand('edit.undo')} />
        <ToolButton icon="redo" label="重做" blocked={blocked('edit.redo')} onClick={() => runCommand('edit.redo')} />
        <ToolButton icon="list" label="历史" onClick={() => openDialog('history')} />
      </div>

      <span className={styles.divider} />

      <div className={styles.group}>
        <ToolButton icon="scissors" label="分割" blocked={blocked('edit.split')} onClick={() => runCommand('edit.split')} />
        <ToolButton icon="copy" label="复制" blocked={blocked('edit.copy')} onClick={() => runCommand('edit.copy')} />
        <ToolButton icon="clipboard" label="粘贴" blocked={blocked('edit.paste')} onClick={() => runCommand('edit.paste')} />
        <ToolButton icon="duplicate" label="再制" blocked={blocked('edit.duplicate')} onClick={() => runCommand('edit.duplicate')} />
        <ToolButton icon="trash" label="删除" blocked={blocked('edit.delete')} onClick={() => runCommand('edit.delete')} />
        <ToolButton
          icon="properties"
          label="属性"
          blocked={blocked('edit.properties')}
          onClick={() => runCommand('edit.properties')}
        />
        <ToolButton
          icon="layers"
          label="编组"
          title="把选中的多个片段编为一组（Ctrl / Shift 多选）"
          blocked={blocked('edit.group')}
          onClick={() => runCommand('edit.group')}
        />
        <ToolButton
          icon="close"
          label="解组"
          title="把选中片段所在编组拆开"
          blocked={blocked('edit.ungroup')}
          onClick={() => runCommand('edit.ungroup')}
        />
        <ToolButton
          icon="link"
          label="链接"
          title="把选中的多个媒体片段建立视音频链接，一起选中、一起移动"
          blocked={blocked('clip.link')}
          onClick={() => runCommand('clip.link')}
        />
        <ToolButton
          icon="linkOff"
          label="解除链接"
          title="把选中片段的视音频链接拆开"
          blocked={blocked('clip.unlink')}
          onClick={() => runCommand('clip.unlink')}
        />
      </div>

      <span className={styles.divider} />

      <div className={styles.group}>
        <ToolButton icon="text" label="插入字幕" blocked={blocked('track.insertText')} onClick={() => runCommand('track.insertText')} />
        <ToolButton
          icon="layers"
          label="调整层"
          title="新建调整图层：调色作用于时段内下方片段"
          blocked={blocked('track.addAdjustment')}
          onClick={() => runCommand('track.addAdjustment')}
        />
        <ToolButton
          icon="film"
          label="片头"
          title="在开头插入一段黑色占位段，全轨后续片段后移撑开"
          blocked={blocked('track.addBookendLead')}
          onClick={() => runCommand('track.addBookendLead')}
        />
        <ToolButton
          icon="film"
          label="片尾"
          title="在末尾追加一段黑色占位段"
          blocked={blocked('track.addBookendTail')}
          onClick={() => runCommand('track.addBookendTail')}
        />
        <ToolButton
          icon="list"
          label="字幕列表"
          title="集中编辑全部字幕内容，并批量应用字幕样式"
          onClick={() => useAppStore.getState().openDialog('subtitles')}
        />
      </div>

      <div className={styles.right}>
        <button
          type="button"
          className={styles.exportButton}
          title={blocked('file.export') ?? '导出视频 / 音频'}
          disabled={Boolean(blocked('file.export'))}
          onClick={() => runCommand('file.export')}
        >
          <Icon name="export" size={14} /> 导出
        </button>
      </div>
    </div>
  );
}
