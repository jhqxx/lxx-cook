/**
 * 冒烟用例的最小执行器：登记、过滤、执行、JUnit/summary 产物。
 * 只用 Node 内置模块，避免为「跑一条冒烟命令」再引入测试框架。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const CASES = [];

export class SmokeUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SmokeUsageError';
    this.exitCode = 2;
  }
}

export class SmokeEnvError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SmokeEnvError';
    this.exitCode = 3;
  }
}

/** 登记一条用例；同 id 重复直接报错，避免 --grep 时静默覆盖。 */
export function register(spec) {
  if (!spec || typeof spec.id !== 'string' || spec.id === '') {
    throw new SmokeUsageError('用例必须有 id');
  }
  if (typeof spec.name !== 'string' || spec.name === '') {
    throw new SmokeUsageError(`用例 ${spec.id} 缺少 name`);
  }
  if (typeof spec.fn !== 'function') {
    throw new SmokeUsageError(`用例 ${spec.id} 缺少 fn`);
  }
  if (CASES.some((item) => item.id === spec.id)) {
    throw new SmokeUsageError(`用例 id 重复：${spec.id}`);
  }
  CASES.push({
    layer: 'api',
    tags: [],
    ...spec,
  });
  return CASES[CASES.length - 1];
}

export function allCases() {
  return [...CASES];
}

/**
 * 按 --grep（正则或子串）过滤 id/name/tags。
 * 匹配 0 条由调用方转成退出码 5，不静默通过。
 */
export function filterCases(cases, expression) {
  if (!expression) return [...cases];

  let pattern;
  try {
    pattern = new RegExp(expression, 'i');
  } catch {
    pattern = new RegExp(expression.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }

  return cases.filter((item) => {
    const haystack = [item.id, item.name, ...item.tags].join(' ');
    return pattern.test(haystack);
  });
}

export function selectCases(expression) {
  return filterCases(allCases(), expression);
}

function cloneError(error) {
  if (error && (error.code === 'ERR_ASSERTION' || error.name === 'AssertionError')) {
    return {
      kind: 'assertion',
      message: error.message,
      expected: show(error.expected),
      actual: show(error.actual),
    };
  }
  return {
    kind: 'error',
    message: error && error.stack ? error.stack : String(error),
    expected: null,
    actual: null,
  };
}

function show(value) {
  if (value === undefined) return 'undefined';
  let text;
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (text === undefined) text = String(value);
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

/**
 * 顺序执行用例。失败不中断后续用例：冒烟一次跑完，才能看到全部红点。
 */
export async function runCases(cases, { onResult } = {}) {
  const results = [];

  for (const testCase of cases) {
    const started = performance.now();
    const result = {
      id: testCase.id,
      layer: testCase.layer,
      name: testCase.name,
      tags: testCase.tags,
      status: 'passed',
      durationMs: 0,
    };

    try {
      await testCase.fn();
    } catch (error) {
      result.status = 'failed';
      Object.assign(result, cloneError(error));
    }

    result.durationMs = Math.round(performance.now() - started);
    results.push(result);
    if (onResult) onResult(result);
  }

  return results;
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function toJUnit(results, meta) {
  const failures = results.filter((item) => item.status === 'failed');
  const skipped = results.filter((item) => item.status === 'skipped');
  const totalSeconds = (results.reduce((sum, item) => sum + item.durationMs, 0) / 1000).toFixed(3);

  const cases = results
    .map((item) => {
      const name = escapeXml(`[${item.layer}] ${item.id} ${item.name}`);
      const time = (item.durationMs / 1000).toFixed(3);
      let body = '';
      if (item.status === 'failed') {
        body = `<failure message="${escapeXml(item.message)}">${escapeXml(
          item.expected ? `expected: ${item.expected}\nactual: ${item.actual}` : item.message,
        )}</failure>`;
      } else if (item.status === 'skipped') {
        body = `<skipped message="${escapeXml(item.message ?? 'skipped')}"/>`;
      }
      return `    <testcase classname="lxx-cook.smoke.${item.layer}" name="${name}" time="${time}">${body}</testcase>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="lxx-cook-smoke" tests="${results.length}" failures="${failures.length}" skipped="${skipped.length}" time="${totalSeconds}">
  <testsuite name="smoke" tests="${results.length}" failures="${failures.length}" skipped="${skipped.length}" time="${totalSeconds}" timestamp="${escapeXml(meta.startedAt)}">
${cases}
  </testsuite>
</testsuites>
`;
}

/**
 * 写统一产物：summary.json（机读汇总）与 junit/smoke.xml（CI 可读）。
 * 失败时也要写，产物本身就是证据。
 */
export async function writeReports({ reportDir, results, meta, artifacts = {} }) {
  const junitDir = join(reportDir, 'junit');
  await mkdir(junitDir, { recursive: true });

  const failed = results.filter((item) => item.status === 'failed');
  const skipped = results.filter((item) => item.status === 'skipped');
  const reportLabel = meta.reportDirLabel ?? 'test-results';
  const byLayer = new Map();
  for (const item of results) {
    const entry = byLayer.get(item.layer) ?? { name: item.layer, status: 'passed', durationMs: 0, counts: { total: 0, passed: 0, failed: 0 } };
    entry.durationMs += item.durationMs;
    entry.counts.total += 1;
    entry.counts[item.status] = (entry.counts[item.status] ?? 0) + 1;
    if (item.status === 'failed') entry.status = 'failed';
    byLayer.set(item.layer, entry);
  }

  const summary = {
    schemaVersion: 1,
    runId: meta.runId,
    commit: meta.commit,
    branch: meta.branch,
    profile: meta.profile,
    startedAt: meta.startedAt,
    durationMs: meta.durationMs,
    status: meta.status,
    exitCode: meta.exitCode,
    environment: meta.environment,
    stages: [...byLayer.values()],
    tests: {
      total: results.length,
      passed: results.filter((item) => item.status === 'passed').length,
      failed: failed.length,
      skipped: skipped.length,
      quarantined: 0,
      retried: 0,
    },
    gates: [
      {
        name: 'smoke-all-green',
        status: failed.length === 0 && meta.status === 'passed' ? 'pass' : 'fail',
        actual: `${results.length - failed.length - skipped.length}/${results.length - skipped.length}`,
        threshold: 'all passed',
      },
    ],
    failures: failed.map((item) => ({
      layer: item.layer,
      testId: item.id,
      tags: item.tags,
      name: item.name,
      expected: item.expected,
      actual: item.actual,
      requestId: item.requestId ?? null,
      evidence: `${reportLabel}/summary.json`,
    })),
    flakes: [],
    artifacts: {
      summary: `${reportLabel}/summary.json`,
      junit: `${reportLabel}/junit/smoke.xml`,
      ...artifacts,
    },
  };

  await writeFile(join(reportDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  await writeFile(join(junitDir, 'smoke.xml'), toJUnit(results, meta), 'utf8');

  return summary;
}
