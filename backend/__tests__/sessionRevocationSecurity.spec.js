import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { randomUUID } from 'node:crypto';

import {
  startTestDb,
  stopTestDb,
} from './helpers.mjs';

import revokedSessionModel from '../models/revokedSessionModel.js';

import {
  isSessionRevoked,
  revokeSession,
} from '../services/sessionRevocationService.js';

let db;

const futureExpiry = () => Math.floor(Date.now() / 1000) + 3600;

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await stopTestDb(db);
});

describe('Session revocation security', () => {
  it('preserves legacy tokens without a token ID', async () => {
    expect(await isSessionRevoked(undefined)).toBe(false);
    expect(await isSessionRevoked(null)).toBe(false);
  });

  it('fails closed for malformed token IDs', async () => {
    const invalidIds = [
      {},
      [],
      123,
      false,
      '',
      '   ',
      { $ne: null },
      { $gt: '' },
      { $regex: '.*' },
    ];

    for (const tokenId of invalidIds) {
      expect(await isSessionRevoked(tokenId)).toBe(true);
    }
  });

  it('rejects malformed IDs during session revocation', async () => {
    const invalidIds = [
      {},
      [],
      123,
      null,
      undefined,
      '',
      '   ',
      { $ne: null },
    ];

    for (const tokenId of invalidIds) {
      await expect(
        revokeSession(tokenId, futureExpiry())
      ).rejects.toThrow(TypeError);
    }
  });

  it('does not report an unknown valid token as revoked', async () => {
    expect(await isSessionRevoked(randomUUID())).toBe(false);
  });

  it('successfully revokes a valid token', async () => {
    const tokenId = randomUUID();

    await revokeSession(tokenId, futureExpiry());

    expect(await isSessionRevoked(tokenId)).toBe(true);
  });

  it('keeps repeated revocation idempotent', async () => {
    const tokenId = randomUUID();

    await revokeSession(tokenId, futureExpiry());
    await revokeSession(tokenId, futureExpiry());

    expect(
      await revokedSessionModel.countDocuments({
        tokenId: { $eq: tokenId },
      })
    ).toBe(1);
  });

  it('rejects invalid or expired revocation timestamps', async () => {
    await expect(
      revokeSession(randomUUID(), 'invalid')
    ).rejects.toThrow(TypeError);

    await expect(
      revokeSession(randomUUID(), Math.floor(Date.now() / 1000) - 60)
    ).rejects.toThrow(TypeError);
  });

  it('does not treat expired revocation records as active', async () => {
    const tokenId = randomUUID();

    await revokedSessionModel.create({
      tokenId,
      expiresAt: new Date(Date.now() - 60000),
    });

    expect(await isSessionRevoked(tokenId)).toBe(false);
  });
});
