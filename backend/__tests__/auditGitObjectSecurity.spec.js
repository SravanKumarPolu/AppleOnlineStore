import { describe, it, expect } from '@jest/globals';

import {
  requireGitObjectId,
} from '../scripts/audit-dangling-blobs.mjs';

describe('Dangling Git object audit security', () => {
  const validSha = 'a'.repeat(40);

  it('accepts a valid SHA-1 Git object identifier', () => {
    expect(requireGitObjectId(validSha)).toBe(validSha);
  });

  it.each([
    null,
    undefined,
    123,
    {},
    [],
    '',
    'HEAD',
    '--help',
    '--batch',
    '../.git/config',
    'a'.repeat(39),
    'a'.repeat(41),
    'g'.repeat(40),
    `${validSha}\n`,
    `${validSha} `,
    `${validSha}; echo test`,
    [validSha],
  ])('rejects invalid Git object input: %p', (value) => {
    expect(() => requireGitObjectId(value)).toThrow(TypeError);
  });
});
