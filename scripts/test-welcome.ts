/** 欢迎屏展示标记回归：未展示 / 标记后展示 / 存储损坏回退未展示。 */

import assert from 'node:assert/strict';
import { hasShownWelcome, markWelcomeShown } from '../src/io/welcome.ts';

const store: Record<string, string> = {};
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (key: string) => (key in store ? store[key] : null),
  setItem: (key: string, value: string) => {
    store[key] = value;
  },
  removeItem: (key: string) => {
    delete store[key];
  },
};

// 1. 初始未展示
assert.equal(hasShownWelcome(), false);

// 2. 标记后已展示
markWelcomeShown();
assert.equal(hasShownWelcome(), true);

// 3. 损坏值回退未展示
store['okvideo:welcomeShown'] = '{broken';
assert.equal(hasShownWelcome(), false);

console.log('welcome store tests passed: not shown, marked, corrupt fallback');
