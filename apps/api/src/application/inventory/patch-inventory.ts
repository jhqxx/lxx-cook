import type { FieldError } from '../../domain/shared/domain-error.js';
import {
  ImmutableFieldError,
  InventoryItemNotFoundError,
  StaleWriteError,
  ValidationFailedError,
} from '../../domain/shared/domain-error.js';
import type {
  InventoryItem,
  InventoryItemView,
  Location,
} from '../../domain/inventory/inventory-item.js';
import {
  assertInventoryItemInvariants,
  isLocation,
  isNote,
  isQuantity,
  isUnit,
  toInventoryItemView,
} from '../../domain/inventory/inventory-item.js';
import type { InventoryRepository } from '../../domain/inventory/inventory-repository.js';
import {
  formatShanghaiDateTime,
  isDateOnly,
  isRfc3339DateTime,
  sameInstant,
  todayInShanghai,
} from '../../domain/shared/shanghai-time.js';

/** 已经过协议层类型校验的 PATCH 命令；undefined 表示「未提交该字段」。 */
export interface PatchInventoryCommand {
  ingredientIdSubmitted: boolean;
  quantity?: number;
  unit?: string;
  location?: string;
  addedOn?: string;
  expiresOn?: string | null;
  note?: string;
  expectedUpdatedAt?: string;
}

export interface PatchInventoryResult {
  depleted: boolean;
  item: InventoryItemView;
}

/**
 * 修改库存条目（契约 5.7）：
 * - ingredientId 出现即 400 IMMUTABLE_FIELD；
 * - 相同内容重复提交返回 200，忽略过期 expectedUpdatedAt；
 * - 不同内容 + 版本不一致返回 409 STALE_WRITE；
 * - quantity 改为 0 时返回 depleted 包装，条目从在库列表隐藏但保留行。
 */
export async function patchInventoryItem(
  repository: InventoryRepository,
  id: string,
  command: PatchInventoryCommand,
  now: Date = new Date(),
): Promise<PatchInventoryResult> {
  if (command.ingredientIdSubmitted) {
    throw new ImmutableFieldError('ingredientId');
  }

  const existing = await repository.findById(id);
  if (!existing) {
    throw new InventoryItemNotFoundError(id);
  }

  const today = todayInShanghai(now);
  const fields: FieldError[] = [];

  if (command.quantity !== undefined && !isQuantity(command.quantity)) {
    fields.push({
      path: 'quantity',
      rule:
        command.quantity < 0 || command.quantity > 9999 ? 'range' : 'multipleOf',
    });
  }
  if (command.unit !== undefined && !isUnit(command.unit)) {
    fields.push({ path: 'unit', rule: 'length' });
  }
  if (command.location !== undefined && !isLocation(command.location)) {
    fields.push({ path: 'location', rule: 'enum' });
  }
  if (command.note !== undefined && !isNote(command.note)) {
    fields.push({ path: 'note', rule: 'maxLength' });
  }
  if (command.expectedUpdatedAt !== undefined) {
    if (!isRfc3339DateTime(command.expectedUpdatedAt)) {
      fields.push({ path: 'expectedUpdatedAt', rule: 'format' });
    }
  }
  if (command.addedOn !== undefined) {
    if (!isDateOnly(command.addedOn)) {
      fields.push({ path: 'addedOn', rule: 'format' });
    } else if (command.addedOn > today) {
      fields.push({ path: 'addedOn', rule: 'notFuture' });
    }
  }
  if (command.expiresOn !== undefined && command.expiresOn !== null) {
    if (!isDateOnly(command.expiresOn)) {
      fields.push({ path: 'expiresOn', rule: 'format' });
    }
  }

  const addedOn = command.addedOn ?? existing.addedOn;
  const expiresOn =
    command.expiresOn === undefined ? existing.expiresOn : command.expiresOn;

  if (
    isDateOnly(addedOn) &&
    expiresOn !== null &&
    isDateOnly(expiresOn) &&
    expiresOn < addedOn
  ) {
    fields.push({ path: 'expiresOn', rule: 'notBeforeAddedOn' });
  }

  if (fields.length > 0) {
    throw new ValidationFailedError(fields);
  }

  const location: Location =
    command.location !== undefined && isLocation(command.location)
      ? command.location
      : existing.location;

  const candidate: InventoryItem = {
    ...existing,
    ingredient: { ...existing.ingredient },
    quantity: command.quantity ?? existing.quantity,
    unit: command.unit ?? existing.unit,
    location,
    addedOn,
    expiresOn,
    note: command.note ?? existing.note,
  };

  // 同内容重放：即使 expectedUpdatedAt 过期也返回 200，且不刷新 updatedAt。
  if (sameEditableContent(candidate, existing)) {
    return {
      depleted: existing.quantity === 0,
      item: toInventoryItemView(existing, today),
    };
  }

  if (
    command.expectedUpdatedAt !== undefined &&
    !sameInstant(command.expectedUpdatedAt, existing.updatedAt)
  ) {
    throw new StaleWriteError(existing.updatedAt);
  }

  candidate.updatedAt = formatShanghaiDateTime(now);
  assertInventoryItemInvariants(candidate);
  await repository.save(candidate);

  return {
    depleted: candidate.quantity === 0,
    item: toInventoryItemView(candidate, today),
  };
}

function sameEditableContent(
  left: InventoryItem,
  right: InventoryItem,
): boolean {
  return (
    left.quantity === right.quantity &&
    left.unit === right.unit &&
    left.location === right.location &&
    left.addedOn === right.addedOn &&
    left.expiresOn === right.expiresOn &&
    left.note === right.note
  );
}
