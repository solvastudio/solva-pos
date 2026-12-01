export type BillRepoErrorCode =
  | 'DEVICE_NOT_PAIRED'
  | 'OUTLET_NOT_FOUND'
  | 'TABLE_NOT_FOUND'
  | 'BILL_NOT_FOUND'
  | 'ITEM_NOT_FOUND'
  | 'READ_ONLY_OTHER'
  | 'READ_ONLY_PENDING'
  | 'BILL_CLOSED'
  | 'CANNOT_EDIT'
  | 'ITEM_UNAVAILABLE'
  | 'NO_PRICE'
  | 'INVALID_PRICE'
  | 'INVALID_QTY'
  | 'BILL_HAS_ACTIVE_ITEMS'
  | 'VOID_REASON_REQUIRED'

export class BillRepoError extends Error {
  constructor(
    public readonly code: BillRepoErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'BillRepoError'
  }
}
