import { describe, it, expect } from '@jest/globals';
import mongoose from 'mongoose';

import {
  requireDatabaseObjectId,
  requirePositiveInteger,
  requireNonNegativeIndex,
  requireInventoryLedgerId,
} from '../utils/databaseValidation.js';

describe('Database validation utilities', () => {
  const validId = '64f1c2d3e4b5a69788776655';

  it('accepts a valid hexadecimal ObjectId string', () => {
    const result = requireDatabaseObjectId(validId);

    expect(result).toBeInstanceOf(mongoose.Types.ObjectId);
    expect(result.toHexString()).toBe(validId);
  });

  it('accepts an existing BSON ObjectId', () => {
    const id = new mongoose.Types.ObjectId(validId);

    expect(requireDatabaseObjectId(id).equals(id)).toBe(true);
  });

  it.each([
    null,
    undefined,
    '',
    'invalid-id',
    123,
    {},
    [],
    { $ne: null },
    { $gt: '' },
    [validId],
  ])('rejects invalid ObjectId input: %p', (value) => {
    expect(() => requireDatabaseObjectId(value)).toThrow(TypeError);
  });

  it('accepts positive integer quantities', () => {
    expect(requirePositiveInteger(1)).toBe(1);
    expect(requirePositiveInteger(999)).toBe(999);
  });

  it.each([
    0,
    -1,
    1.5,
    NaN,
    Infinity,
    '2',
    null,
    Number.MAX_SAFE_INTEGER + 1,
  ])('rejects invalid quantity: %p', (value) => {
    expect(() => requirePositiveInteger(value)).toThrow(TypeError);
  });

  it('accepts non-negative integer indexes', () => {
    expect(requireNonNegativeIndex(0)).toBe(0);
    expect(requireNonNegativeIndex(5)).toBe(5);
  });

  it.each([
    -1,
    1.5,
    '0',
    null,
    {},
    Infinity,
  ])('rejects invalid item index: %p', (value) => {
    expect(() => requireNonNegativeIndex(value)).toThrow(TypeError);
  });

  it('accepts valid inventory ledger identifiers', () => {
    expect(requireInventoryLedgerId(`${validId}:0`))
      .toBe(`${validId}:0`);

    expect(requireInventoryLedgerId(`${validId}:12`))
      .toBe(`${validId}:12`);
  });

  it.each([
    null,
    {},
    [],
    { $ne: null },
    'invalid:0',
    `${validId}:-1`,
    `${validId}:1.5`,
    `${validId}:01`,
    `${validId}:`,
    `${validId}:0:1`,
  ])('rejects malformed ledger identifier: %p', (value) => {
    expect(() => requireInventoryLedgerId(value)).toThrow(TypeError);
  });
});
