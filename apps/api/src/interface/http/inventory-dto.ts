/**
 * 协议层 DTO：把 HTTP 的原始 query / body 转成应用层命令。
 * 这里只负责类型、未知字段、空 body 等协议约束；范围与业务规则在应用层校验。
 */

import {
  isExpiryStatus,
  isIngredientCategory,
  isLocation,
} from '../../domain/inventory/inventory-item.js';
import type { FieldError } from '../../domain/shared/domain-error.js';
import { ValidationFailedError } from '../../domain/shared/domain-error.js';
import type { InventoryFilter } from '../../application/inventory/list-inventory.js';
import type { PatchInventoryCommand } from '../../application/inventory/patch-inventory.js';

const PATCH_FIELDS = new Set([
  'ingredientId',
  'quantity',
  'unit',
  'location',
  'addedOn',
  'expiresOn',
  'note',
  'expectedUpdatedAt',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function singleValue(
  name: string,
  raw: unknown,
  fields: FieldError[],
): string | undefined {
  if (raw === undefined) return undefined;
  if (Array.isArray(raw)) {
    fields.push({ path: name, rule: 'single' });
    return undefined;
  }
  if (typeof raw !== 'string') {
    fields.push({ path: name, rule: 'type' });
    return undefined;
  }
  return raw;
}

export function parseInventoryQuery(
  rawQuery: unknown,
): InventoryFilter {
  const query = isRecord(rawQuery) ? rawQuery : {};
  const fields: FieldError[] = [];
  const filter: InventoryFilter = {};

  const q = singleValue('q', query.q, fields);
  if (q !== undefined) {
    const trimmed = q.trim();
    if ([...trimmed].length > 20) {
      fields.push({ path: 'q', rule: 'maxLength' });
    } else if (trimmed.length > 0) {
      filter.q = trimmed;
    }
  }

  const category = singleValue('category', query.category, fields);
  if (category !== undefined) {
    if (isIngredientCategory(category)) {
      filter.category = category;
    } else {
      fields.push({ path: 'category', rule: 'enum' });
    }
  }

  const location = singleValue('location', query.location, fields);
  if (location !== undefined) {
    if (isLocation(location)) {
      filter.location = location;
    } else {
      fields.push({ path: 'location', rule: 'enum' });
    }
  }

  const expiryStatus = singleValue('expiryStatus', query.expiryStatus, fields);
  if (expiryStatus !== undefined) {
    if (isExpiryStatus(expiryStatus)) {
      filter.expiryStatus = expiryStatus;
    } else {
      fields.push({ path: 'expiryStatus', rule: 'enum' });
    }
  }

  const limit = singleValue('limit', query.limit, fields);
  if (limit !== undefined) {
    if (!/^\d+$/.test(limit)) {
      fields.push({ path: 'limit', rule: 'integer' });
    } else {
      const parsed = Number(limit);
      if (parsed < 1 || parsed > 200) {
        fields.push({ path: 'limit', rule: 'range' });
      } else {
        filter.limit = parsed;
      }
    }
  }

  if (fields.length > 0) {
    throw new ValidationFailedError(fields);
  }

  return filter;
}

export function parsePatchInventoryBody(rawBody: unknown): PatchInventoryCommand {
  if (!isRecord(rawBody)) {
    throw new ValidationFailedError([{ path: 'body', rule: 'object' }]);
  }

  const keys = Object.keys(rawBody);
  const unknownKeys = keys.filter((key) => !PATCH_FIELDS.has(key));
  if (unknownKeys.length > 0) {
    throw new ValidationFailedError(
      unknownKeys.map((key) => ({ path: key, rule: 'unknown' })),
    );
  }
  if (keys.length === 0) {
    throw new ValidationFailedError([{ path: 'body', rule: 'minProperties' }]);
  }

  const fields: FieldError[] = [];
  const command: PatchInventoryCommand = {
    ingredientIdSubmitted: keys.includes('ingredientId'),
  };

  const quantity = rawBody.quantity;
  if (quantity !== undefined) {
    if (typeof quantity === 'number') {
      command.quantity = quantity;
    } else {
      fields.push({ path: 'quantity', rule: 'type' });
    }
  }

  const unit = rawBody.unit;
  if (unit !== undefined) {
    if (typeof unit === 'string') {
      command.unit = unit;
    } else {
      fields.push({ path: 'unit', rule: 'type' });
    }
  }

  const location = rawBody.location;
  if (location !== undefined) {
    if (typeof location === 'string') {
      command.location = location;
    } else {
      fields.push({ path: 'location', rule: 'type' });
    }
  }

  const addedOn = rawBody.addedOn;
  if (addedOn !== undefined) {
    if (typeof addedOn === 'string') {
      command.addedOn = addedOn;
    } else {
      fields.push({ path: 'addedOn', rule: 'type' });
    }
  }

  const expiresOn = rawBody.expiresOn;
  if (expiresOn !== undefined) {
    if (expiresOn === null || typeof expiresOn === 'string') {
      command.expiresOn = expiresOn;
    } else {
      fields.push({ path: 'expiresOn', rule: 'type' });
    }
  }

  const note = rawBody.note;
  if (note !== undefined) {
    if (typeof note === 'string') {
      command.note = note;
    } else {
      fields.push({ path: 'note', rule: 'type' });
    }
  }

  const expectedUpdatedAt = rawBody.expectedUpdatedAt;
  if (expectedUpdatedAt !== undefined) {
    if (typeof expectedUpdatedAt === 'string') {
      command.expectedUpdatedAt = expectedUpdatedAt;
    } else {
      fields.push({ path: 'expectedUpdatedAt', rule: 'type' });
    }
  }

  if (fields.length > 0) {
    throw new ValidationFailedError(fields);
  }

  return command;
}
