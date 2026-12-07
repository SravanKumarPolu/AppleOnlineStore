import {
  describe,
  it,
  expect,
  afterEach,
  jest,
} from '@jest/globals';

import mongoose from 'mongoose';

import orderModel from '../models/orderModel.js';
import productModel from '../models/productModel.js';

import {
  claimReservationRelease,
  commitStockReservation,
  creditReservedLine,
  creditProductStock,
  releaseAbandonedReservation,
  restoreOrderInventory,
} from '../services/reservationService.js';

const validId = new mongoose.Types.ObjectId();
const ledgerId = `${validId}:0`;

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Reservation service input security', () => {
  it('rejects malformed reservation release identifiers', async () => {
    const spy = jest.spyOn(orderModel, 'findOneAndUpdate');

    await expect(
      claimReservationRelease({ $ne: null })
    ).rejects.toThrow(TypeError);

    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects malformed reservation commit identifiers', async () => {
    const spy = jest.spyOn(orderModel, 'findOneAndUpdate');

    await expect(
      commitStockReservation({ $gt: '' })
    ).rejects.toThrow(TypeError);

    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects malformed abandoned order identifiers', async () => {
    const spy = jest.spyOn(orderModel, 'findOneAndUpdate');

    await expect(
      releaseAbandonedReservation({ $ne: null })
    ).rejects.toThrow(TypeError);

    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects malformed restoration order identifiers', async () => {
    const spy = jest.spyOn(orderModel, 'updateOne');

    await expect(
      restoreOrderInventory({
        _id: { $ne: null },
        items: [],
      })
    ).rejects.toThrow(TypeError);

    expect(spy).not.toHaveBeenCalled();
  });

  describe.each([
    ['creditReservedLine', creditReservedLine],
    ['creditProductStock', creditProductStock],
  ])('%s validation', (_name, creditFunction) => {
    it('rejects malformed product identifiers', async () => {
      const spy = jest.spyOn(productModel, 'findOneAndUpdate');

      await expect(
        creditFunction({ $ne: null }, 2, ledgerId)
      ).rejects.toThrow(TypeError);

      expect(spy).not.toHaveBeenCalled();
    });

    it('rejects negative quantities', async () => {
      const spy = jest.spyOn(productModel, 'findOneAndUpdate');

      await expect(
        creditFunction(validId, -2, ledgerId)
      ).rejects.toThrow(TypeError);

      expect(spy).not.toHaveBeenCalled();
    });

    it('rejects fractional quantities', async () => {
      const spy = jest.spyOn(productModel, 'findOneAndUpdate');

      await expect(
        creditFunction(validId, 1.5, ledgerId)
      ).rejects.toThrow(TypeError);

      expect(spy).not.toHaveBeenCalled();
    });

    it('rejects malformed ledger identifiers', async () => {
      const spy = jest.spyOn(productModel, 'findOneAndUpdate');

      await expect(
        creditFunction(validId, 2, { $ne: null })
      ).rejects.toThrow(TypeError);

      expect(spy).not.toHaveBeenCalled();
    });
  });
});
