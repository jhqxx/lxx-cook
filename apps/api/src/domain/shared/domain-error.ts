/**
 * 领域错误：只描述业务语义，不携带 HTTP 状态码。
 * HTTP 状态与响应结构由 interface 层映射，避免领域层依赖协议。
 */

export interface FieldError {
  path: string;
  rule: string;
}

export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationFailedError extends DomainError {
  readonly fields: FieldError[];

  constructor(fields: FieldError[]) {
    super('VALIDATION_FAILED', '请求参数不合法', { fields });
    this.fields = fields;
  }
}

export class ImmutableFieldError extends DomainError {
  constructor(field: string) {
    super('IMMUTABLE_FIELD', `字段 ${field} 不可修改`, { field });
  }
}

export class InventoryItemNotFoundError extends DomainError {
  constructor(id: string) {
    super('INVENTORY_ITEM_NOT_FOUND', '这条库存记录已经不在了', { id });
  }
}

export class StaleWriteError extends DomainError {
  constructor(currentUpdatedAt: string) {
    super('STALE_WRITE', '数据刚刚被改过，请刷新后再试', { currentUpdatedAt });
  }
}
