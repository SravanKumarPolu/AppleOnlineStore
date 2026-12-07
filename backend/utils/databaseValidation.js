import mongoose from 'mongoose';

export function requireDatabaseObjectId(value) {
  if (!mongoose.isObjectIdOrHexString(value)) {
    throw new TypeError('Invalid database object identifier');
  }

  return new mongoose.Types.ObjectId(value);
}

export function requirePositiveInteger(value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError('A positive integer quantity is required');
  }

  return value;
}

export function requireNonNegativeIndex(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError('A non-negative integer index is required');
  }

  return value;
}

export function requireInventoryLedgerId(value) {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-fA-F]{24}:(0|[1-9][0-9]*)$/.test(value)
  ) {
    throw new TypeError('Invalid inventory ledger identifier');
  }

  return value;
}
