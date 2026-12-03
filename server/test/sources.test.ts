import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  exportFile,
  sourceBalances,
  sourceTotalIn,
  type Goal,
  type Mutation,
  type Reconciliation,
  type SourceBalance,
  type Transaction,
  type Transfer,
} from '@cairn/shared';
import { call, testApp } from './helpers.js';

let app: FastifyInstance;
beforeEach(async () => {
  app = await testApp();
});
afterEach(async () => {
  await app.close();
});

const addTx = (body: Record<string, unknown>) =>
  call<Mutation<Transaction>>(
    app,
    'POST',
    '/api/transactions',
    {
      type: 'in',
      date: '2026-11-01',
      currency: 'DZD',
      categoryId: 'income',
      rate: 250000,
      ...body,
    },
    201,
  );

const balances = async () =>
  (await call<{ data: SourceBalance[] }>(app, 'GET', '/api/sources')).data;
const held = (list: SourceBalance[], source: string, currency = 'DZD') =>
  list.find((b) => b.source === source && b.currency === currency)?.amountOriginal;

describe('source balances', () => {
  it('adds money in and takes money out per source, in the currency entered', async () => {
    await addTx({ source: 'ccp', amountOriginal: 5_000_000 });
    await addTx({ source: 'ccp', type: 'out', categoryId: 'living', amountOriginal: 1_200_000 });
    await addTx({ source: 'bna', currency: 'EUR', amountOriginal: 5000 });
    const list = await balances();
    expect(held(list, 'ccp')).toBe(3_800_000);
    expect(held(list, 'bna', 'EUR')).toBe(5000);
    expect(held(list, 'cash')).toBe(0);
    // Every source is listed.
    expect(new Set(list.map((b) => b.source))).toEqual(
      new Set(['cash', 'ccp', 'bna', 'check', 'other']),
    );
  });

  it('converts a source to one currency at a rate', () => {
    const list: SourceBalance[] = [
      { source: 'cash', currency: 'DZD', amountOriginal: 2_750_000 },
      { source: 'cash', currency: 'EUR', amountOriginal: 1000 },
    ];
    expect(sourceTotalIn(list, 'EUR', 275000)).toBe(11000);
    expect(sourceTotalIn(list, 'DZD', 275000)).toBe(3_025_000);
  });

  it('handles a negative balance', () => {
    const list = sourceBalances(
      [{ type: 'out', source: 'cash', currency: 'DZD', amountOriginal: 27500 }],
      [],
    );
    expect(
      sourceTotalIn(
        list.filter((b) => b.source === 'cash'),
        'EUR',
        275000,
      ),
    ).toBe(-100);
  });
});

describe('transfers', () => {
  it('moves money between sources without touching the balance or the stats', async () => {
    await addTx({ source: 'cash', amountOriginal: 3_000_000 });
    const before = (await call<{ data: Goal }>(app, 'GET', '/api/goal')).data.balanceEur;

    const { data: tr } = await call<Mutation<Transfer>>(
      app,
      'POST',
      '/api/transfers',
      {
        date: '2026-11-02',
        fromSource: 'cash',
        toSource: 'ccp',
        amountOriginal: 1_000_000,
        currency: 'DZD',
        note: 'Deposit',
      },
      201,
    );
    expect(tr).toMatchObject({ fromSource: 'cash', toSource: 'ccp', amountOriginal: 1_000_000 });

    let list = await balances();
    expect(held(list, 'cash')).toBe(2_000_000);
    expect(held(list, 'ccp')).toBe(1_000_000);
    expect((await call<{ data: Goal }>(app, 'GET', '/api/goal')).data.balanceEur).toBe(before);
    const summary = (
      await call<{ data: { inEur: number; outEur: number } }>(app, 'GET', '/api/summary')
    ).data;
    expect(summary.outEur).toBe(0);

    await call(app, 'PUT', `/api/transfers/${tr.id}`, {
      date: '2026-11-02',
      fromSource: 'cash',
      toSource: 'bna',
      amountOriginal: 500_000,
      currency: 'DZD',
    });
    list = await balances();
    expect(held(list, 'cash')).toBe(2_500_000);
    expect(held(list, 'bna')).toBe(500_000);
    expect(held(list, 'ccp')).toBe(0);

    const all = (await call<{ data: Transfer[] }>(app, 'GET', '/api/transfers')).data;
    expect(all).toHaveLength(1);

    await call(app, 'DELETE', `/api/transfers/${tr.id}`);
    expect(held(await balances(), 'cash')).toBe(3_000_000);
  });

  it('refuses a transfer to the same source', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/transfers',
      payload: {
        date: '2026-11-02',
        fromSource: 'cash',
        toSource: 'cash',
        amountOriginal: 100,
        currency: 'DZD',
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().fields.toSource).toBe('Pick a different source');
  });

  it('is exported and imported', async () => {
    await call(
      app,
      'POST',
      '/api/transfers',
      {
        date: '2026-11-02',
        fromSource: 'cash',
        toSource: 'ccp',
        amountOriginal: 100,
        currency: 'DZD',
      },
      201,
    );
    const file = (await app.inject({ method: 'GET', url: '/api/export' })).json();
    expect(file.transfers).toHaveLength(1);
    expect(exportFile.parse(file).transfers).toHaveLength(1);

    const other = await testApp();
    try {
      await call(other, 'POST', '/api/import', { file });
      const list = (await call<{ data: Transfer[] }>(other, 'GET', '/api/transfers')).data;
      expect(list.map((t) => t.id)).toEqual(file.transfers.map((t: Transfer) => t.id));
    } finally {
      await other.close();
    }
  });
});

describe('count by source', () => {
  beforeEach(async () => {
    await addTx({ source: 'cash', amountOriginal: 3_000_000 });
    await addTx({ source: 'ccp', amountOriginal: 2_000_000 });
    await addTx({ source: 'bna', currency: 'EUR', amountOriginal: 5000 });
  });

  it('records each source against its balance without adjusting', async () => {
    const { data } = await call<Mutation<Reconciliation>>(
      app,
      'POST',
      '/api/reconciliations',
      {
        date: '2026-11-03',
        rate: 250000,
        counts: [
          { source: 'cash', currency: 'DZD', countedOriginal: 2_750_000 },
          { source: 'ccp', currency: 'DZD', countedOriginal: 2_000_000 },
        ],
      },
      201,
    );
    expect(data.lines).toEqual([
      expect.objectContaining({
        source: 'cash',
        appOriginal: 3_000_000,
        differenceOriginal: -250_000,
      }),
      expect.objectContaining({
        source: 'ccp',
        differenceOriginal: 0,
        adjustmentTransactionId: null,
      }),
    ]);
    expect(data.differenceEur).toBe(-1000);
    expect(data.adjustmentTransactionId).toBeNull();
    // Nothing changed.
    expect(held(await balances(), 'cash')).toBe(3_000_000);
  });

  it('adjusts each source that differs, in its own source and currency', async () => {
    const { data } = await call<Mutation<Reconciliation>>(
      app,
      'POST',
      '/api/reconciliations',
      {
        date: '2026-11-03',
        rate: 250000,
        counts: [
          { source: 'cash', currency: 'DZD', countedOriginal: 2_750_000 },
          { source: 'bna', currency: 'EUR', countedOriginal: 6000 },
        ],
        adjustment: { inCategoryId: 'other', outCategoryId: 'living' },
      },
      201,
    );
    const list = await balances();
    expect(held(list, 'cash')).toBe(2_750_000);
    expect(held(list, 'bna', 'EUR')).toBe(6000);
    expect(held(list, 'ccp')).toBe(2_000_000);

    const cashAdj = (
      await call<{ data: Transaction }>(
        app,
        'GET',
        `/api/transactions/${data.lines[0]!.adjustmentTransactionId}`,
      )
    ).data;
    expect(cashAdj).toMatchObject({
      type: 'out',
      source: 'cash',
      currency: 'DZD',
      amountOriginal: 250_000,
      categoryId: 'living',
      isAdjustment: true,
    });
    expect(data.differenceEur).toBe(-1000 + 1000);
  });

  it('asks for the category each direction needs', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/reconciliations',
      payload: {
        counts: [{ source: 'cash', currency: 'DZD', countedOriginal: 0 }],
        adjustment: { inCategoryId: 'other' },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().fields.outCategoryId).toBeTruthy();
    expect(held(await balances(), 'cash')).toBe(3_000_000);
  });

  it('still takes a count of the total', async () => {
    const { data } = await call<Mutation<Reconciliation>>(
      app,
      'POST',
      '/api/reconciliations',
      { countedOriginal: 0, currency: 'EUR' },
      201,
    );
    expect(data.lines).toEqual([]);
  });
});
