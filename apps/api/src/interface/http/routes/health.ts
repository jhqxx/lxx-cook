import type { FastifyInstance } from 'fastify';

/** 系统端点：不带 /api/v1 前缀，不返回业务数据。 */
export function registerHealthRoutes(app: FastifyInstance): void {
  app.get('/health', async () => ({ ok: true }));
}
