#!/usr/bin/env node
/**
 * 库存切片冒烟：一条命令跑完「接口 + 前端库存页」。
 *
 *   pnpm smoke                 # 等价于 node scripts/smoke.mjs
 *   pnpm smoke --grep PATCH    # 只跑匹配的用例
 *   pnpm smoke --skip-ui       # 只跑接口（显式跳过浏览器用例，报告会记 skipped）
 *
 * 默认流程：装依赖（缺 node_modules 时）→ 构建 api/web → 用临时数据文件起 api →
 * 起 vite preview → 无头 Chrome 渲染 /inventory → 输出 summary.json 与 JUnit。
 * 不改写 apps/api/data/inventory.json，不依赖外部网络（依赖已安装后）。
 */

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createWriteStream, existsSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SmokeEnvError,
  SmokeUsageError,
  filterCases,
  register,
  runCases,
  selectCases,
  writeReports,
} from './smoke/harness.mjs';
import { createCases } from './smoke/cases.mjs';
import { buildInventoryFixture } from './smoke/fixtures.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API_DIR = join(ROOT, 'apps', 'api');
const WEB_DIR = join(ROOT, 'apps', 'web');

const USAGE = `库存切片冒烟（apps/api + apps/web /inventory）

用法：
  pnpm smoke [options]
  node scripts/smoke.mjs [options]

参数：
  --grep <regex|text>   只跑 id/名称/标签匹配的用例；匹配 0 条退出码 5
  --skip-ui             显式跳过浏览器用例（报告中记为 skipped，并写明原因）
  --report-dir <path>   产物目录，默认 test-results
  --api-port <port>     固定 API 端口，默认自动取空闲端口
  --web-port <port>     固定前端预览端口，默认自动取空闲端口
  --keep-data           保留临时数据文件与浏览器 profile，并打印路径
  --verbose             打印子进程完整输出
  --help                显示本帮助

环境变量：
  LXXCOOK_CHROME        指定 Chrome/Chromium 可执行文件
  LXXCOOK_SKIP_UI=1     等价于 --skip-ui
  CI=1                  CI 下禁用交互行为（当前无交互行为）

退出码：0 通过 / 1 用例失败 / 2 用法错误 / 3 环境错误 / 5 过滤后无用例
`;

function parseArgs(argv) {
  const options = {
    reportDir: 'test-results',
    grep: '',
    skipUi: process.env.LXXCOOK_SKIP_UI === '1',
    keepData: false,
    verbose: false,
    apiPort: 0,
    webPort: 0,
    help: false,
  };

  const nextValue = (index, name) => {
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) throw new SmokeUsageError(`${name} 需要一个值`);
    return value;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case '--help':
      case '-h':
        options.help = true;
        break;
      case '--grep':
        options.grep = nextValue(index, '--grep');
        index += 1;
        break;
      case '--skip-ui':
        options.skipUi = true;
        break;
      case '--keep-data':
        options.keepData = true;
        break;
      case '--verbose':
        options.verbose = true;
        break;
      case '--report-dir':
        options.reportDir = nextValue(index, '--report-dir');
        index += 1;
        break;
      case '--api-port':
        options.apiPort = parsePort(nextValue(index, '--api-port'), '--api-port');
        index += 1;
        break;
      case '--web-port':
        options.webPort = parsePort(nextValue(index, '--web-port'), '--web-port');
        index += 1;
        break;
      default:
        if (arg.startsWith('--grep=')) {
          options.grep = arg.slice('--grep='.length);
        } else if (arg.startsWith('--report-dir=')) {
          options.reportDir = arg.slice('--report-dir='.length);
        } else {
          throw new SmokeUsageError(`未知参数：${arg}`);
        }
    }
  }

  return options;
}

function parsePort(raw, name) {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SmokeUsageError(`${name} 不是合法端口：${raw}`);
  }
  return port;
}

function log(message) {
  process.stdout.write(`[smoke] ${message}\n`);
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function runSync(command, args, { cwd, env, label }) {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 180_000,
  });

  if (result.error) {
    throw new SmokeEnvError(`${label} 启动失败：${result.error.message}`);
  }
  if (result.status !== 0) {
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
    throw new SmokeEnvError(`${label} 失败（exit=${result.status}）：\n${output.slice(-2000)}`);
  }
  return result;
}

function runSyncStreaming(command, args, { cwd, env, label }) {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: 'inherit',
    timeout: 180_000,
  });

  if (result.error) throw new SmokeEnvError(`${label} 启动失败：${result.error.message}`);
  if (result.status !== 0) throw new SmokeEnvError(`${label} 失败（exit=${result.status}）`);
}

function commandVersion(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 15_000 });
  if (result.error || result.status !== 0) return null;
  return (result.stdout ?? '').trim();
}

function gitValue(args) {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 15_000 });
  return result.status === 0 ? (result.stdout ?? '').trim() : '';
}

async function getFreePort() {
  return new Promise((resolvePromise, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolvePromise(port));
    });
  });
}

async function waitForHttp(url, { timeoutMs = 20_000, child, logPath, label, accept = () => true }) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no attempt';

  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      const tail = logPath ? await readTail(logPath) : '';
      throw new SmokeEnvError(`${label} 进程提前退出（exit=${child.exitCode}）\n${tail}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (accept(response)) return response;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error.message;
    }
    await sleep(100);
  }

  const tail = logPath ? await readTail(logPath) : '';
  throw new SmokeEnvError(`${label} 在 ${timeoutMs}ms 内未就绪（最后错误：${lastError}）\n${tail}`);
}

async function readTail(path, maxChars = 2000) {
  try {
    const text = await readFile(path, 'utf8');
    return text.slice(-maxChars);
  } catch {
    return '';
  }
}

function createApiClient(baseUrl) {
  const client = {
    baseUrl,
    lastRequestId: null,
    call: async (method, path, options = {}) => {
      const headers = { Accept: 'application/json', ...(options.headers ?? {}) };
      let body;
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(options.body);
      }

      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(15_000),
      });
      const text = await response.text();
      let json = null;
      let parseError = null;
      if (text) {
        try {
          json = JSON.parse(text);
        } catch (error) {
          parseError = error;
        }
      }

      client.lastRequestId = response.headers.get('x-request-id');
      return {
        status: response.status,
        headers: response.headers,
        requestId: client.lastRequestId,
        text,
        json,
        parseError,
      };
    },
  };

  return client;
}

function findChrome() {
  const explicit = process.env.LXXCOOK_CHROME?.trim();
  const candidates = [
    explicit,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/snap/bin/chromium',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  for (const name of ['google-chrome', 'chromium', 'google-chrome-stable', 'chrome']) {
    const found = commandVersion('which', [name]);
    if (found) return found;
  }

  return null;
}

function renderWithChrome(chromePath, url, profileDir, { verbose } = {}) {
  const baseArgs = [
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-dev-shm-usage',
    `--user-data-dir=${profileDir}`,
    '--virtual-time-budget=15000',
    '--dump-dom',
    url,
  ];

  const attempt = (headlessFlag) => {
    log(`渲染 ${url}（${headlessFlag}）`);
    return spawnSync(chromePath, [headlessFlag, ...baseArgs], {
      encoding: 'utf8',
      timeout: 90_000,
      maxBuffer: 32 * 1024 * 1024,
    });
  };

  let result = attempt('--headless=new');
  if (!result.stdout || result.stdout.length < 500) {
    const retry = attempt('--headless');
    if ((retry.stdout ?? '').length > (result.stdout ?? '').length) result = retry;
  }

  if (verbose && result.stderr) process.stderr.write(result.stderr);
  if (result.error) {
    throw new SmokeEnvError(`Chrome 渲染失败：${result.error.message}`);
  }
  if (!result.stdout) {
    throw new SmokeEnvError(
      `Chrome 没有输出 DOM（exit=${result.status}）：\n${(result.stderr ?? '').slice(-2000)}`,
    );
  }

  return result.stdout;
}

async function stopProcess(child, name) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;

  await new Promise((resolvePromise) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolvePromise();
    };

    child.once('exit', finish);
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      setTimeout(finish, 500);
    }, 3000);
  });

  log(`${name} 已停止`);
}

function validateReportDir(reportDir) {
  const resolved = resolve(ROOT, reportDir);
  const dataDir = resolve(API_DIR, 'data');

  if (resolved === '/' || resolved === os.homedir()) {
    throw new SmokeUsageError(`--report-dir 不能是根目录或家目录：${resolved}`);
  }
  if (resolved === dataDir || resolved.startsWith(`${dataDir}${process.platform === 'win32' ? '\\' : '/'}`)) {
    throw new SmokeUsageError(`--report-dir 不能指向产品数据目录：${resolved}`);
  }

  return resolved;
}

async function ensureDependencies() {
  const checks = [
    { dir: API_DIR, marker: join(API_DIR, 'node_modules', 'fastify'), label: 'apps/api' },
    { dir: WEB_DIR, marker: join(WEB_DIR, 'node_modules', 'vite'), label: 'apps/web' },
  ];

  for (const check of checks) {
    let installed = true;
    try {
      await access(check.marker);
    } catch {
      installed = false;
    }
    if (installed) {
      log(`${check.label} 依赖已存在，跳过安装`);
      continue;
    }

    log(`${check.label} 缺少依赖，执行 pnpm install --frozen-lockfile`);
    runSyncStreaming('pnpm', ['install', '--frozen-lockfile'], {
      cwd: check.dir,
      label: `${check.label} 依赖安装`,
    });
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(USAGE);
    return 0;
  }

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (!Number.isInteger(nodeMajor) || nodeMajor < 22) {
    throw new SmokeEnvError(`需要 Node.js >= 22，当前 ${process.versions.node}`);
  }

  const pnpmVersion = commandVersion('pnpm', ['--version']);
  if (!pnpmVersion) {
    throw new SmokeEnvError('找不到 pnpm，请先安装 pnpm >= 9');
  }

  const reportDir = validateReportDir(options.reportDir);
  const runId = randomUUID();
  const startedAt = new Date();
  const startedMs = Date.now();
  const commit = gitValue(['rev-parse', '--short', 'HEAD']) || 'unknown';
  const branch = gitValue(['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown';

  await mkdir(join(reportDir, 'logs'), { recursive: true });

  const fixture = buildInventoryFixture();
  const tempDir = await mkdtemp(join(os.tmpdir(), 'lxx-cook-smoke-'));
  const dataFile = join(tempDir, 'inventory.json');
  await writeFile(dataFile, `${JSON.stringify({ items: fixture.items }, null, 2)}\n`, 'utf8');
  log(`临时数据文件：${dataFile}（today=${fixture.today}，${fixture.items.length} 条）`);

  let apiProcess = null;
  let webProcess = null;
  let apiLogStream = null;
  let webLogStream = null;
  const apiPort = options.apiPort || (await getFreePort());
  const webPort = options.webPort || (await getFreePort());
  const apiBase = `http://127.0.0.1:${apiPort}`;
  const inventoryUrl = `http://127.0.0.1:${webPort}/inventory`;
  let chromePath = null;
  let results = [];
  let envError = null;

  const cleanup = async () => {
    await stopProcess(webProcess, 'vite preview');
    await stopProcess(apiProcess, 'apps/api');
    apiLogStream?.end();
    webLogStream?.end();

    if (options.keepData) {
      log(`保留临时目录：${tempDir}`);
    } else {
      await rm(tempDir, { recursive: true, force: true });
    }
  };

  const onSignal = async (signal) => {
    log(`收到 ${signal}，清理子进程后退出`);
    await cleanup();
    process.exit(130);
  };
  process.once('SIGINT', () => void onSignal('SIGINT'));
  process.once('SIGTERM', () => void onSignal('SIGTERM'));

  try {
    await ensureDependencies();

    log('构建 apps/api');
    runSync('pnpm', ['run', 'build'], { cwd: API_DIR, label: 'apps/api 构建' });

    // 先用同一份用例清单判断：--grep 是否有匹配、要不要构建前端/找浏览器。
    // 这里不登记，避免把绑定假上下文的对象放进执行器。
    const probeCases = createCases({
      api: { call: async () => ({ status: 0, headers: new Headers(), text: '', json: null }) },
      fixture,
      renderInventoryPage: async () => '',
      inventoryUrl,
      readDataFile: async () => ({ items: [] }),
    });
    const matchedProbe = filterCases(probeCases, options.grep);
    if (matchedProbe.length === 0) {
      throw Object.assign(new SmokeUsageError(`--grep 没有匹配到任何用例：${options.grep}`), {
        exitCode: 5,
      });
    }
    const needsUi = !options.skipUi && matchedProbe.some((testCase) => testCase.layer === 'ui');

    if (needsUi) {
      chromePath = findChrome();
      if (!chromePath) {
        throw new SmokeEnvError(
          '找不到 Chrome/Chromium。安装 Chrome 或设置 LXXCOOK_CHROME；只跑接口可加 --skip-ui。',
        );
      }
      log(`使用浏览器：${chromePath}`);

      log(`构建 apps/web（VITE_API_BASE=${apiBase}）`);
      runSync('pnpm', ['run', 'build'], {
        cwd: WEB_DIR,
        env: { VITE_API_BASE: apiBase },
        label: 'apps/web 构建',
      });
    }

    apiLogStream = createWriteStream(join(reportDir, 'logs', 'api.log'));
    apiProcess = spawn(process.execPath, ['dist/main.js'], {
      cwd: API_DIR,
      env: {
        ...process.env,
        PORT: String(apiPort),
        INVENTORY_DATA_FILE: dataFile,
        LOG_LEVEL: 'warn',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    apiProcess.stdout.pipe(apiLogStream);
    apiProcess.stderr.pipe(apiLogStream);
    log(`启动 apps/api：${apiBase}（数据文件为临时副本）`);

    await waitForHttp(`${apiBase}/health`, {
      child: apiProcess,
      logPath: join(reportDir, 'logs', 'api.log'),
      label: 'apps/api',
      accept: (response) => response.status === 200,
    });

    if (needsUi) {
      webLogStream = createWriteStream(join(reportDir, 'logs', 'web.log'));
      webProcess = spawn(
        process.execPath,
        [
          join(WEB_DIR, 'node_modules', 'vite', 'bin', 'vite.js'),
          'preview',
          '--port',
          String(webPort),
          '--strictPort',
          '--host',
          '127.0.0.1',
          // 同仓库可能有其他运行中的 preview（并行冒烟/人工联调），
          // 用独立端口 + 跳过项目级命令锁，避免互相判死。
          '--bypass-lock',
        ],
        { cwd: WEB_DIR, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      webProcess.stdout.pipe(webLogStream);
      webProcess.stderr.pipe(webLogStream);
      log(`启动 vite preview：${inventoryUrl}`);

      await waitForHttp(inventoryUrl, {
        child: webProcess,
        logPath: join(reportDir, 'logs', 'web.log'),
        label: 'vite preview',
        accept: (response) => response.status === 200,
      });
    }

    const api = createApiClient(apiBase);
    const readDataFile = async () => JSON.parse(await readFile(dataFile, 'utf8'));
    const renderInventoryPage = async (url) =>
      renderWithChrome(chromePath, url, join(tempDir, `chrome-${randomUUID()}`), {
        verbose: options.verbose,
      });

    const allCases = createCases({
      api,
      fixture,
      renderInventoryPage,
      inventoryUrl,
      readDataFile,
    });
    for (const testCase of allCases) register(testCase);

    let selected = selectCases(options.grep);

    const skipped = [];
    if (options.skipUi) {
      selected = selected.filter((testCase) => {
        if (testCase.layer !== 'ui') return true;
        skipped.push({
          id: testCase.id,
          layer: testCase.layer,
          name: testCase.name,
          tags: testCase.tags,
          status: 'skipped',
          durationMs: 0,
          message: '--skip-ui / LXXCOOK_SKIP_UI=1，显式跳过浏览器用例',
        });
        return false;
      });
    }

    log(`执行 ${selected.length} 条用例${skipped.length ? `（跳过 ${skipped.length} 条 UI 用例）` : ''}`);

    const executed = await runCases(selected, {
      onResult: (result) => {
        if (result.status === 'failed') result.requestId = api.lastRequestId ?? null;
        const icon = result.status === 'passed' ? 'PASS' : 'FAIL';
        process.stdout.write(
          `${icon} [${result.layer}] ${result.id} ${result.name} (${result.durationMs}ms)\n`,
        );
        if (result.status === 'failed') {
          process.stdout.write(`     ${result.message.split('\n')[0]}\n`);
          if (result.expected !== null || result.actual !== null) {
            process.stdout.write(`     expected: ${result.expected}\n`);
            process.stdout.write(`     actual:   ${result.actual}\n`);
          }
        }
      },
    });

    results = [...executed, ...skipped];
  } catch (error) {
    envError = error;
    if (!(error instanceof SmokeUsageError) && !(error instanceof SmokeEnvError)) {
      envError = new SmokeEnvError(error.stack ?? String(error));
    }
  } finally {
    await cleanup();
  }

  const durationMs = Date.now() - startedMs;
  const failed = results.filter((result) => result.status === 'failed');
  const skipped = results.filter((result) => result.status === 'skipped');
  const exitCode = envError ? (envError.exitCode ?? 3) : failed.length > 0 ? 1 : 0;
  const status = envError ? 'error' : exitCode === 0 ? 'passed' : 'failed';

  const summary = await writeReports({
    reportDir,
    results,
    meta: {
      runId,
      commit,
      branch,
      profile: 'smoke',
      reportDirLabel: relative(ROOT, reportDir) || '.',
      startedAt: startedAt.toISOString(),
      durationMs,
      status,
      exitCode,
      environment: {
        node: process.versions.node,
        pnpm: pnpmVersion,
        platform: `${process.platform}-${process.arch}`,
        apiBase,
        webUrl: options.skipUi ? null : inventoryUrl,
        browser: chromePath,
      },
    },
    artifacts: {
      logs: [
        `${relative(ROOT, reportDir) || '.'}/logs/api.log`,
        `${relative(ROOT, reportDir) || '.'}/logs/web.log`,
      ],
    },
  });

  const passed = results.length - failed.length - skipped.length;
  const seconds = (durationMs / 1000).toFixed(1);

  process.stdout.write(
    `\nsmoke profile=smoke commit=${commit} duration=${seconds}s\n` +
      `  api   ${stageSummary(summary, 'api')}\n` +
      `  ui    ${stageSummary(summary, 'ui')}\n`,
  );

  if (skipped.length > 0) {
    for (const item of skipped) {
      process.stdout.write(`SKIP [${item.layer}] ${item.id} ${item.message}\n`);
    }
  }
  if (failed.length > 0) {
    process.stdout.write(
      `FAIL ${failed.length} 条，详见 ${relative(ROOT, reportDir) || '.'}/summary.json\n`,
    );
  }
  if (envError) {
    process.stdout.write(`\nERROR ${envError.message}\n`);
  }

  process.stdout.write(
    `reports: ${relative(ROOT, reportDir) || '.'}/summary.json, ${
      relative(ROOT, reportDir) || '.'
    }/junit/smoke.xml\n` +
      `tests: ${results.length} total, ${passed} passed, ${failed.length} failed, ${skipped.length} skipped\n` +
      `exit=${exitCode}\n`,
  );

  return exitCode;
}

function stageSummary(summary, layer) {
  const stage = summary.stages.find((item) => item.name === layer);
  if (!stage) return 'SKIP 0 passed, 0 failed';

  const passed = stage.counts.passed ?? 0;
  const failed = stage.counts.failed ?? 0;
  const skipped = stage.counts.skipped ?? 0;

  if (passed === 0 && failed === 0 && skipped > 0) {
    return `SKIP ${skipped} skipped`;
  }

  const status = stage.status === 'passed' ? 'PASS' : 'FAIL';
  return `${status} ${passed} passed, ${failed} failed${
    skipped > 0 ? `, ${skipped} skipped` : ''
  }`;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    if (error instanceof SmokeUsageError) {
      process.stderr.write(`[smoke] ${error.message}\n\n${USAGE}`);
      process.exitCode = error.exitCode ?? 2;
      return;
    }
    if (error instanceof SmokeEnvError) {
      process.stderr.write(`[smoke] 环境错误：${error.message}\n`);
      process.exitCode = 3;
      return;
    }
    process.stderr.write(`[smoke] 未捕获错误：${error.stack ?? error}\n`);
    process.exitCode = 3;
  });
