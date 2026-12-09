/**
 * 受控数字输入框（草稿态）。
 *
 * 普通受控 number 框在 onChange 里立即 `Number(v)||0` 钳位，会打断清空、负号、小数点等
 * 输入过渡态，粘贴也容易被瞬时打回默认值。本组件内部保留文本草稿：输入中途只更新草稿，
 * 可解析为有限数时即时回传归一值；失焦或回车再做最终钳位提交，非法值回退外部原值。
 */

import { useEffect, useRef, useState } from 'react';
import { normalizeFieldNumber } from './numberField.ts';

interface NumberInputProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step,
  className,
  placeholder,
  disabled,
}: NumberInputProps) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);

  // 未聚焦时外部值变化（如重置、应用预设）同步回显草稿
  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);

  const commit = (raw: string) => {
    const next = normalizeFieldNumber(raw, min, max, value);
    onChange(next);
    setText(String(next));
  };

  return (
    <input
      type="number"
      className={className}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      disabled={disabled}
      value={text}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={(event) => {
        focused.current = false;
        commit(event.target.value);
      }}
      onChange={(event) => {
        const raw = event.target.value;
        setText(raw);
        const parsed = Number(raw);
        // 空串、负号、小数点等过渡态不回传，等失焦归一；有限数即时回传便于滑块联动
        if (Number.isFinite(parsed)) {
          onChange(normalizeFieldNumber(raw, min, max, value));
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
      }}
    />
  );
}
