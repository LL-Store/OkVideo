/** 字幕绘制：预览与导出共用同一套排版规则，保证所见即所得。 */

import type { Clip, ClipText } from '@/types';

/** 按最大宽度折行，保留用户输入的显式换行 */
export function wrapText(
  ctx: CanvasRenderingContext2D,
  text: ClipText,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.content.split(/\n/)) {
    let current = '';
    for (const char of Array.from(paragraph)) {
      const candidate = current + char;
      if (current && ctx.measureText(candidate).width > maxWidth) {
        lines.push(current);
        current = char;
      } else {
        current = candidate;
      }
    }
    lines.push(current);
  }
  return lines;
}

export function fontOf(text: ClipText): string {
  return `${text.bold ? 'bold ' : ''}${text.fontSize}px ${text.fontFamily}`;
}

/** 在工程坐标系里绘制字幕；clip 的 transform 作为整体偏移 */
export function drawSubtitle(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  width: number,
  height: number,
): void {
  const text = clip.text;
  if (!text || !text.content.trim()) return;

  ctx.save();
  ctx.font = fontOf(text);
  ctx.textBaseline = 'top';

  const maxWidth = width * 0.84;
  const lines = wrapText(ctx, text, maxWidth);
  const lineHeight = text.fontSize * 1.35;
  const totalHeight = lines.length * lineHeight;

  let x = width / 2;
  if (text.align === 'left') x = width * 0.08;
  if (text.align === 'right') x = width * 0.92;
  x += clip.transform.x;

  const y = height * 0.78 - totalHeight / 2 + clip.transform.y;

  ctx.globalAlpha = Math.max(0, Math.min(1, clip.transform.opacity));
  ctx.textAlign = text.align === 'left' ? 'left' : text.align === 'right' ? 'right' : 'center';

  for (let index = 0; index < lines.length; index += 1) {
    const lineY = y + index * lineHeight;
    if (text.outline) {
      ctx.lineWidth = Math.max(2, text.fontSize * 0.07);
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(lines[index], x, lineY);
    }
    ctx.fillStyle = text.color;
    ctx.fillText(lines[index], x, lineY);
  }

  ctx.restore();
}
