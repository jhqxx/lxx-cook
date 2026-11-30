import assert from 'node:assert/strict';
import test from 'node:test';

import {
  daysBetween,
  formatShanghaiDateTime,
  isDateOnly,
  isRfc3339DateTime,
  sameInstant,
  todayInShanghai,
} from '../src/domain/shared/shanghai-time.js';

test('todayInShanghai：按 Asia/Shanghai 取日期，UTC 16:00 跨日', () => {
  assert.equal(todayInShanghai(new Date('2026-11-28T15:59:59Z')), '2026-11-28');
  assert.equal(todayInShanghai(new Date('2026-11-28T16:00:00Z')), '2026-11-29');
  assert.equal(todayInShanghai(new Date('2026-11-28T16:00:00.001Z')), '2026-11-29');
  // 跨年边界同样按 +08:00 翻页。
  assert.equal(todayInShanghai(new Date('2026-12-31T15:59:59Z')), '2026-12-31');
  assert.equal(todayInShanghai(new Date('2026-12-31T16:00:00Z')), '2027-01-01');
});

test('formatShanghaiDateTime：固定 +08:00 偏移，午夜不写成 24 点', () => {
  assert.equal(
    formatShanghaiDateTime(new Date('2026-11-28T16:00:00Z')),
    '2026-11-29T00:00:00+08:00',
  );
  assert.equal(
    formatShanghaiDateTime(new Date('2026-11-28T15:59:59.999Z')),
    '2026-11-28T23:59:59+08:00',
  );
  // 同一时刻用不同偏移表示时，输出仍是上海的墙上时间。
  assert.equal(
    formatShanghaiDateTime(new Date('2026-11-29T04:00:00Z')),
    '2026-11-29T12:00:00+08:00',
  );
  assert.match(
    formatShanghaiDateTime(new Date('2026-01-01T00:00:00Z')),
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/,
  );
});

test('isDateOnly：严格 YYYY-MM-DD，拒绝不存在的日期', () => {
  for (const value of [
    '2026-01-01',
    '2024-02-29',
    '2026-12-31',
    '0100-01-01',
    '9999-12-31',
  ]) {
    assert.equal(isDateOnly(value), true, `${value} 应合法`);
  }

  for (const value of [
    '2026-02-29',
    '2026-02-30',
    '2026-04-31',
    '2026-13-01',
    '2026-00-10',
    '2026-1-01',
    '2026-01-1',
    '2026/01/01',
    '2026-01-01T00:00:00',
    ' 2026-01-01',
    '2026-01-01 ',
    '',
    'not-a-date',
  ]) {
    assert.equal(isDateOnly(value), false, `${JSON.stringify(value)} 应非法`);
  }
});

test('daysBetween：整天数可正可负，跨月跨年与闰日正确', () => {
  assert.equal(daysBetween('2026-11-29', '2026-11-29'), 0);
  assert.equal(daysBetween('2026-11-29', '2026-11-30'), 1);
  assert.equal(daysBetween('2026-11-30', '2026-11-29'), -1);
  assert.equal(daysBetween('2026-01-31', '2026-02-01'), 1);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(daysBetween('2027-01-01', '2026-12-31'), -1);
  assert.equal(daysBetween('2024-02-28', '2024-03-01'), 2);
  assert.equal(daysBetween('2026-11-29', '2027-03-01'), 92);
});

test('isRfc3339DateTime：接受带偏移/毫秒的 RFC3339，拒绝缺偏移或坏时间', () => {
  for (const value of [
    '2026-11-29T12:00:00+08:00',
    '2026-11-29T04:00:00Z',
    '2026-11-29T12:00:00.123+08:00',
    '2026-11-29T12:00:00-05:00',
  ]) {
    assert.equal(isRfc3339DateTime(value), true, `${value} 应合法`);
  }

  for (const value of [
    '2026-11-29T12:00:00',
    '2026-11-29T12:00:00+0800',
    '2026-11-29 12:00:00+08:00',
    '2026-11-29T12:00:60+08:00',
    '2026-11-29t12:00:00z',
    '2026-11-29',
    '',
    'not-a-timestamp',
  ]) {
    assert.equal(isRfc3339DateTime(value), false, `${JSON.stringify(value)} 应非法`);
  }
});

test('sameInstant：同一时刻的不同偏移写法相等，不同时刻不相等', () => {
  assert.equal(
    sameInstant('2026-11-29T12:00:00+08:00', '2026-11-29T04:00:00Z'),
    true,
  );
  assert.equal(
    sameInstant('2026-11-29T12:00:00+08:00', '2026-11-29T12:00:01+08:00'),
    false,
  );
  assert.equal(
    sameInstant('2026-11-29T12:00:00.500+08:00', '2026-11-29T04:00:00.500Z'),
    true,
  );
});

test('todayInShanghai / formatShanghaiDateTime：缺省参数取系统当前时间', () => {
  assert.match(todayInShanghai(), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(
    formatShanghaiDateTime(),
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/,
  );
});
