export type ServiceErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "EMAIL_TAKEN"
  | "INVALID_CREDENTIALS"
  | "NOT_FOUND"
  | "RESTAURANT_CLOSED"
  | "CART_RESTAURANT_MISMATCH"
  | "CART_ITEM_NOT_FOUND"
  | "CART_EMPTY"
  | "QUANTITY_INVALID"
  | "DIET_VIOLATION"
  | "ALLERGEN_VIOLATION"
  | "DISH_NOT_ALLOWED"
  | "PROFILE_REQUIRED"
  | "PROFILE_INVALID"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_USED"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_STALE"
  | "HIGH_VALUE_CONFIRMATION_REQUIRED"
  | "ORDER_NOT_CANCELLABLE";

export class ServiceError extends Error {
  readonly code: ServiceErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ServiceErrorCode, message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
