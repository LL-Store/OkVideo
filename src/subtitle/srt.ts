/** SRT 字幕解析与生成：时间单位统一为秒。 */

export interface SrtCue {
  start: number;
  end: number;
  text: string;
}

function parseTimestamp(value: string): number | null {
  const match = value
    .trim()
    .match(/^(\d{1,2}):(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = match[4] ? Number(match[4].padEnd(3, '0')) : 0;
  if (minutes > 59 || seconds > 59) return null;
  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

/** 解析 SRT，容忍 BOM、CRLF、缺失序号与多余空行 */
export function parseSrt(content: string): SrtCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SrtCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    let timeIndex = lines.findIndex((line) => line.includes('-->'));
    if (timeIndex < 0) continue;
    const [left, right] = lines[timeIndex].split('-->').map((part) => part.trim());
    const start = parseTimestamp(left);
    const end = parseTimestamp((right ?? '').split(/\s+/)[0]);
    if (start === null || end === null || end <= start) continue;

    const text = lines.slice(timeIndex + 1).join('\n').trim();
    if (!text) continue;
    cues.push({ start, end, text });
  }

  return cues.sort((a, b) => a.start - b.start);
}

function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const whole = Math.floor(safe);
  const millis = Math.round((safe - whole) * 1000);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(
    2,
    '0',
  )},${String(millis).padStart(3, '0').slice(0, 3)}`;
}

/** 生成 SRT；按开始时间排序并重新编号 */
export function formatSrt(cues: SrtCue[]): string {
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  return `${sorted
    .map((cue, index) => {
      const end = Math.max(cue.end, cue.start + 0.001);
      return `${index + 1}\n${formatTimestamp(cue.start)} --> ${formatTimestamp(end)}\n${cue.text.trim()}\n`;
    })
    .join('\n')}`;
}
