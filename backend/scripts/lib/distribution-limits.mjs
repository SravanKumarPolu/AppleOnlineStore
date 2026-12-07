export const MAX_ENTRY_BYTES = 256 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
export const MAX_ENTRIES = 50000;

export function requireArchiveEntrySize(size) {
  if (
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > MAX_ENTRY_BYTES
  ) {
    throw new Error('ZIP entry exceeds inspection limit');
  }

  return size;
}

export function requireArchiveEntryCount(count) {
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    count > MAX_ENTRIES
  ) {
    throw new Error('ZIP entry count exceeds inspection limit');
  }

  return count;
}

export function accumulateArchiveBytes(
  currentTotal,
  entrySize
) {
  if (
    !Number.isSafeInteger(currentTotal) ||
    currentTotal < 0 ||
    currentTotal > MAX_TOTAL_BYTES
  ) {
    throw new Error('Invalid ZIP inspection total');
  }

  const size = requireArchiveEntrySize(entrySize);
  const total = currentTotal + size;

  if (total > MAX_TOTAL_BYTES) {
    throw new Error('ZIP inspection limit exceeded');
  }

  return total;
}
