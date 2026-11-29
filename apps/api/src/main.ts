import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { JsonInventoryRepository } from './infrastructure/persistence/json-inventory-repository.js';
import { buildServer } from './interface/http/server.js';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 4000;

function resolvePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_PORT;

  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT 不是合法端口：${raw}`);
  }
  return port;
}

function resolveDataFile(): string {
  const configured = process.env.INVENTORY_DATA_FILE;
  if (configured && configured.trim() !== '') {
    return resolve(configured);
  }
  // src/main.ts 与 dist/main.js 都在 src|dist 下一层，向上取到 apps/api/data。
  return resolve(dirname(fileURLToPath(import.meta.url)), '../data/inventory.json');
}

async function main(): Promise<void> {
  const port = resolvePort(process.env.PORT);
  const app = buildServer({
    inventoryRepository: new JsonInventoryRepository(resolveDataFile()),
  });

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, '收到退出信号，正在关闭服务');
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port, host: HOST });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
