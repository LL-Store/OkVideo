/** 底部提示条：notice 自动消失，busy 常驻直到操作结束。 */

import { useEffect } from 'react';
import { useAppStore } from '@/store';
import styles from './Toast.module.css';

export function Toast() {
  const notice = useAppStore((state) => state.notice);
  const busy = useAppStore((state) => state.busy);
  const setNotice = useAppStore((state) => state.setNotice);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [notice, setNotice]);

  if (!notice && !busy) return null;

  return (
    <div className={styles.wrap}>
      {busy ? (
        <div className={`${styles.toast} ${styles.busy}`}>
          <span className={styles.spinner} />
          {busy}
        </div>
      ) : null}
      {notice ? <div className={styles.toast}>{notice}</div> : null}
    </div>
  );
}
