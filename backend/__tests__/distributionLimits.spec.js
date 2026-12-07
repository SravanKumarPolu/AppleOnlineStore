import {
  describe,
  it,
  expect,
} from '@jest/globals';

import {
  MAX_ENTRY_BYTES,
  MAX_TOTAL_BYTES,
  MAX_ENTRIES,
  requireArchiveEntrySize,
  requireArchiveEntryCount,
  accumulateArchiveBytes,
} from '../scripts/lib/distribution-limits.mjs';

describe('ZIP entry size limits', () => {
  it.each([
    0,
    1,
    MAX_ENTRY_BYTES - 1,
    MAX_ENTRY_BYTES,
  ])('accepts valid entry size %p', (size) => {
    expect(requireArchiveEntrySize(size)).toBe(size);
  });

  it.each([
    MAX_ENTRY_BYTES + 1,
    -1,
    1.5,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
    '100',
    null,
    undefined,
  ])('rejects invalid entry size %p', (size) => {
    expect(() =>
      requireArchiveEntrySize(size)
    ).toThrow();
  });
});

describe('ZIP entry count limits', () => {
  it.each([
    0,
    1,
    MAX_ENTRIES - 1,
    MAX_ENTRIES,
  ])('accepts valid entry count %p', (count) => {
    expect(requireArchiveEntryCount(count))
      .toBe(count);
  });

  it.each([
    MAX_ENTRIES + 1,
    -1,
    1.5,
    NaN,
    Infinity,
    '50000',
    null,
    undefined,
  ])('rejects invalid entry count %p', (count) => {
    expect(() =>
      requireArchiveEntryCount(count)
    ).toThrow();
  });
});

describe('ZIP cumulative inspection limits', () => {
  it('accepts empty archive content', () => {
    expect(accumulateArchiveBytes(0, 0))
      .toBe(0);
  });

  it('accumulates valid entry sizes', () => {
    expect(accumulateArchiveBytes(100, 200))
      .toBe(300);
  });

  it('accepts the exact total inspection limit', () => {
    expect(
      accumulateArchiveBytes(
        MAX_TOTAL_BYTES - MAX_ENTRY_BYTES,
        MAX_ENTRY_BYTES
      )
    ).toBe(MAX_TOTAL_BYTES);
  });

  it('rejects exceeding the total inspection limit by one byte', () => {
    expect(() =>
      accumulateArchiveBytes(MAX_TOTAL_BYTES, 1)
    ).toThrow();
  });

  it('rejects an oversized individual entry', () => {
    expect(() =>
      accumulateArchiveBytes(
        0,
        MAX_ENTRY_BYTES + 1
      )
    ).toThrow();
  });

  it('accepts four maximum-sized entries', () => {
    let total = 0;

    for (let index = 0; index < 4; index++) {
      total = accumulateArchiveBytes(
        total,
        MAX_ENTRY_BYTES
      );
    }

    expect(total).toBe(MAX_TOTAL_BYTES);
  });

  it.each([
    -1,
    1.5,
    NaN,
    Infinity,
    MAX_TOTAL_BYTES + 1,
    '100',
    null,
    undefined,
  ])('rejects invalid cumulative size %p', (total) => {
    expect(() =>
      accumulateArchiveBytes(total, 0)
    ).toThrow();
  });
});
