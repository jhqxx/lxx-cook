import type { FastifyInstance } from 'fastify';

import { listInventory } from '../../../application/inventory/list-inventory.js';
import { patchInventoryItem } from '../../../application/inventory/patch-inventory.js';
import type { InventoryRepository } from '../../../domain/inventory/inventory-repository.js';
import {
  parseInventoryQuery,
  parsePatchInventoryBody,
} from '../inventory-dto.js';

export interface InventoryRoutesDependencies {
  inventoryRepository: InventoryRepository;
  now: () => Date;
}

export function registerInventoryRoutes(
  app: FastifyInstance,
  dependencies: InventoryRoutesDependencies,
): void {
  app.get<{ Querystring: Record<string, unknown> }>(
    '/inventory',
    async (request) => {
      const filter = parseInventoryQuery(request.query);
      return listInventory(
        dependencies.inventoryRepository,
        filter,
        dependencies.now(),
      );
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/inventory/:id',
    async (request, reply) => {
      const command = parsePatchInventoryBody(request.body);
      const result = await patchInventoryItem(
        dependencies.inventoryRepository,
        request.params.id,
        command,
        dependencies.now(),
      );

      return reply
        .code(200)
        .send(result.depleted ? { depleted: true, item: result.item } : result.item);
    },
  );
}
