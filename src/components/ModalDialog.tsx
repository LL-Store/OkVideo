import type { ReactNode } from 'react';
import { Icon } from './Icons';
import styles from './ModalDialog.module.css';

interface ModalDialogProps {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  onClose: () => void;
  /** 弹框正在执行耗时操作时禁止点击遮罩关闭 */
  blocking?: boolean;
}

export function ModalDialog({
  title,
  children,
  footer,
  width = 460,
  onClose,
  blocking = false,
}: ModalDialogProps) {
  return (
    <div
      className={styles.overlay}
      onPointerDown={(event) => {
        if (blocking) return;
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.dialog} style={{ width }}>
        <div className={styles.head}>
          <span>{title}</span>
          <button type="button" className={styles.close} onClick={onClose} disabled={blocking} title="关闭">
            <Icon name="close" size={13} />
          </button>
        </div>
        <div className={styles.body}>{children}</div>
        {footer ? <div className={styles.foot}>{footer}</div> : null}
      </div>
    </div>
  );
}
