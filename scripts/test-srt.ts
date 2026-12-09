/** SRT 解析 / 生成回归测试。 */

import { formatSrt, parseSrt } from '../src/subtitle/srt.ts';

const source = `\uFEFF1\r
00:00:01,200 --> 00:00:03,500\r
第一句\r
第二行\r
\r
2\r
00:00:05.000 --> 00:00:07.250\r
Second cue\r
`;

const cues = parseSrt(source);
if (cues.length !== 2) throw new Error(`期望 2 条字幕，实际 ${cues.length}`);
if (Math.abs(cues[0].start - 1.2) > 0.001) throw new Error(`首条开始时间错误: ${cues[0].start}`);
if (Math.abs(cues[0].end - 3.5) > 0.001) throw new Error(`首条结束时间错误: ${cues[0].end}`);
if (cues[0].text !== '第一句\n第二行') throw new Error(`多行字幕丢失: ${JSON.stringify(cues[0].text)}`);
if (Math.abs(cues[1].start - 5) > 0.001) throw new Error(`第二条开始时间错误: ${cues[1].start}`);

const output = formatSrt(cues);
const roundTrip = parseSrt(output);
if (roundTrip.length !== 2) throw new Error(`往返后字幕数量错误: ${roundTrip.length}`);
if (!output.includes('00:00:01,200 --> 00:00:03,500')) throw new Error('时间码格式错误');
if (!output.startsWith('1\n')) throw new Error('序号未从 1 开始');

console.log('SRT tests passed: 2 cues, multi-line, CRLF/BOM, dot-millis, round-trip');
