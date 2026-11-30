import { randomUUID } from 'node:crypto';

import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';

import type { InventoryRepository } from '../../domain/inventory/inventory-repository.js';
import {
  DomainError,
  ImmutableFieldError,
  InventoryItemNotFoundError,
  StaleWriteError,
  ValidationFailedError,
} from '../../domain/shared/domain-error.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerInventoryRoutes } from './routes/inventory.js';

export interface ServerDependencies {
  inventoryRepository: InventoryRepository;
  /** 测试或本地演示可注入固定时间；默认取系统时间。 */
  now?: () => Date;
}

export interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    requestId: string;
  };
}

function errorBody(
  code: string,
  message: string,
  requestId: string,
  details?: Record<string, unknown>,
): ErrorBody {
  return {
    error: {
      code,
      message,
      ...(details ? { details } : {}),
      requestId,
    },
  };
}

/**
 * 组装 Fastify 实例：请求追踪、CORS（前端本地联调用）、错误映射、路由。
 * 只监听由 main.ts 指定的回环地址。
 */
export function buildServer(dependencies: ServerDependencies): FastifyInstance {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
    genReqId: () => randomUUID(),
  });

  const now = dependencies.now ?? (() => new Date());

  app.addHook('onRequest', async (_request, reply) => {
    // v0.1 无鉴权、仅本机使用；放开跨源，便于前端 dev server 直接切到 127.0.0.1:4000。
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Access-Control-Allow-Methods', 'GET,PATCH,OPTIONS');
    reply.header('Access-Control-Allow-Headers', 'Content-Type');
    reply.header('Access-Control-Expose-Headers', 'X-Request-Id');
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Request-Id', String(request.id));
    return payload;
  });

  app.options('/*', async (_request, reply) => reply.code(204).send());

  app.setErrorHandler(
    (
      error: FastifyError | DomainError,
      request: FastifyRequest,
      reply: FastifyReply,
    ) => {
      const requestId = String(request.id);

      if (error instanceof ValidationFailedError) {
        return reply
          .code(400)
          .send(
            errorBody(error.code, error.message, requestId, { fields: error.fields }),
          );
      }
      if (error instanceof ImmutableFieldError) {
        return reply
          .code(400)
          .send(errorBody(error.code, error.message, requestId, error.details));
      }
      if (error instanceof InventoryItemNotFoundError) {
        return reply
          .code(404)
          .send(errorBody(error.code, error.message, requestId, error.details));
      }
      if (error instanceof StaleWriteError) {
        return reply
          .code(409)
          .send(errorBody(error.code, error.message, requestId, error.details));
      }
      if (error instanceof DomainError) {
        request.log.error({ err: error }, '未映射的领域错误');
        return reply
          .code(500)
          .send(
            errorBody(
              'INTERNAL_ERROR',
              '服务内部错误，请稍后重试',
              requestId,
              { requestId },
            ),
          );
      }

      if (
        error.code === 'FST_ERR_CTP_INVALID_JSON_BODY' ||
        error.code === 'FST_ERR_CTP_EMPTY_JSON_BODY'
      ) {
        return reply
          .code(400)
          .send(
            errorBody('VALIDATION_FAILED', '请求体不是合法 JSON', requestId, {
              fields: [{ path: 'body', rule: 'json' }],
            }),
          );
      }

      if (error.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
        return reply
          .code(415)
          .send(
            errorBody(
              'VALIDATION_FAILED',
              '请求体必须是 application/json',
              requestId,
              { fields: [{ path: 'content-type', rule: 'unsupported' }] },
            ),
          );
      }

      request.log.error({ err: error }, '请求处理失败');
      return reply
        .code(500)
        .send(
          errorBody('INTERNAL_ERROR', '服务内部错误，请稍后重试', requestId, {
            requestId,
          }),
        );
    },
  );

  registerHealthRoutes(app);
  registerInventoryRoutes(app, {
    inventoryRepository: dependencies.inventoryRepository,
    now,
  });

  return app;
}
