/**
 * 响度报告解析纯函数自测：loudnorm JSON 提取、数值解析、退化回退。
 * `npm run test:loudness`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import { parseLoudnessReport } from '../src/media/loudness.ts';

const sample = [
  'Input #0, mov,mp4,m4a, from /v/a.mp4:',
  '  Duration: 00:00:10.00, start: 0.000000, bitrate: 128 kb/s',
  '[Parsed_loudnorm_0 @ 0x10]',
  '{',
  '\t"input_i" : "-23.45",',
  '\t"input_tp" : "-2.10",',
  '\t"input_lra" : "5.32",',
  '\t"input_thresh" : "-33.45",',
  '\t"target_offset" : "0.10"',
  '}',
].join('\n');

const reading = parseLoudnessReport(sample);
assert.ok(reading);
assert.equal(reading.integrated, -23.45);
assert.equal(reading.truePeak, -2.1);
assert.equal(reading.lra, 5.32);

// 单行 JSON 也能提取
const inline = 'frame=  250 fps=25 q=-1.0 size=... {"input_i":"-18.2","input_tp":"-1.0","input_lra":"3.4"}';
const inlineReading = parseLoudnessReport(inline);
assert.ok(inlineReading);
assert.equal(inlineReading.integrated, -18.2);

// 退化：空串 / 非 JSON / 缺字段 / 非有限值
assert.equal(parseLoudnessReport(''), null);
assert.equal(parseLoudnessReport('no json here'), null);
assert.equal(parseLoudnessReport('{"input_i":"-20","input_tp":"-1.5"}'), null);
assert.equal(parseLoudnessReport('{"input_i":"NaN","input_tp":"-1","input_lra":"2"}'), null);
assert.equal(parseLoudnessReport('not an object'), null);

console.log('响度解析自测通过：JSON 提取、I/TP/LRA 数值、缺字段与非有限回退 null');
