import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import {
  DEFAULT_SOURCE,
  sourceCountInput,
  sourceName,
  sumMinor,
  todayIso,
  toEurCents,
  totalCountInput,
  type Reconciliation,
  type ReconciliationLine,
} from '@cairn/shared';
import type { z } from 'zod';
import type { Db } from '../db/index.js';
import { mutate } from '../domain/mutate.js';
import { balanceEur, defaultRate, getSourceBalances, saveSettings } from '../domain/queries.js';
import { toReconciliation, type ReconciliationRow } from '../domain/rows.js';
import { ApiError, notFound, parse } from '../errors.js';
import { insertTransaction } from './transactions.js';

function getReconciliation(db: Db, id: string): Reconciliation {
  const row = db.prepare('SELECT * FROM reconciliations WHERE id = ?').get(id) as
    ReconciliationRow | undefined;
  if (!row) throw notFound('Reconciliation');
  return toReconciliation(row);
}

export const reconciliationRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app;

  app.get('/reconciliations', async () => {
    const rows = db
      .prepare('SELECT * FROM reconciliations ORDER BY date DESC, created_at DESC')
      .all() as ReconciliationRow[];
    return { data: rows.map(toReconciliation) };
  });

  /**
   * Record a count (spec §9). A count of the total compares it with the app balance; a count by
   * source compares each source with what the app has in it. With an adjustment category, every
   * difference becomes an IN or OUT adjustment (in that source), so the app matches the count.
   */
  app.post('/reconciliations', async (req, reply) => {
    const body = req.body as Record<string, unknown> | null;
    const result =
      body && typeof body === 'object' && 'counts' in body
        ? countBySource(db, parse(sourceCountInput, body))
        : countTotal(db, parse(totalCountInput, body));
    return reply.code(201).send(result);
  });
};

function insertReconciliation(
  db: Db,
  r: Omit<Reconciliation, 'id' | 'createdAt'>,
  now: string,
): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO reconciliations (id, date, counted_original, currency, rate, counted_eur, app_balance_eur,
       difference_eur, adjustment_transaction_id, lines, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    r.date,
    r.countedOriginal,
    r.currency,
    r.rate,
    r.countedEur,
    r.appBalanceEur,
    r.differenceEur,
    r.adjustmentTransactionId,
    JSON.stringify(r.lines),
    now,
  );
  saveSettings(db, { lastReconciledAt: now, reconcileSnoozedUntil: null });
  return id;
}

function countTotal(db: Db, input: z.output<typeof totalCountInput>) {
  const now = new Date().toISOString();
  const date = input.date ?? todayIso();
  return mutate(
    db,
    () => {
      const rate = input.rate ?? defaultRate(db);
      const countedEur = toEurCents(input.countedOriginal, input.currency, rate);
      const appBalance = balanceEur(db);
      const difference = countedEur - appBalance;

      let adjustmentId: string | null = null;
      if (input.adjustment && difference !== 0) {
        adjustmentId = insertTransaction(
          db,
          {
            type: difference > 0 ? 'in' : 'out',
            date,
            note: 'Reconciliation adjustment',
            amountOriginal: Math.abs(difference),
            currency: 'EUR',
            rate: defaultRate(db),
            categoryId: input.adjustment.categoryId,
            source: DEFAULT_SOURCE,
            isAdjustment: true,
          },
          now,
        );
      }
      return insertReconciliation(
        db,
        {
          date,
          countedOriginal: input.countedOriginal,
          currency: input.currency,
          rate,
          countedEur,
          appBalanceEur: appBalance,
          differenceEur: difference,
          adjustmentTransactionId: adjustmentId,
          lines: [],
        },
        now,
      );
    },
    (id) => getReconciliation(db, id),
  );
}

function countBySource(db: Db, input: z.output<typeof sourceCountInput>) {
  const now = new Date().toISOString();
  const date = input.date ?? todayIso();
  return mutate(
    db,
    () => {
      const rate = input.rate ?? defaultRate(db);
      const balances = getSourceBalances(db);
      const held = (source: string, currency: string) =>
        balances.find((b) => b.source === source && b.currency === currency)?.amountOriginal ?? 0;

      const lines: ReconciliationLine[] = input.counts.map((c) => {
        const appOriginal = held(c.source, c.currency);
        return {
          source: c.source,
          currency: c.currency,
          countedOriginal: c.countedOriginal,
          appOriginal,
          differenceOriginal: c.countedOriginal - appOriginal,
          adjustmentTransactionId: null,
        };
      });
      const signedEur = (minor: number, currency: 'EUR' | 'DZD') => {
        const eur = toEurCents(Math.abs(minor), currency, rate);
        return minor < 0 ? -eur : eur;
      };
      const differenceEur = sumMinor(lines.map((l) => signedEur(l.differenceOriginal, l.currency)));

      if (input.adjustment) {
        const { inCategoryId, outCategoryId } = input.adjustment;
        const missing: Record<string, string> = {};
        if (lines.some((l) => l.differenceOriginal > 0) && !inCategoryId)
          missing.inCategoryId = 'Choose a category for the money found';
        if (lines.some((l) => l.differenceOriginal < 0) && !outCategoryId)
          missing.outCategoryId = 'Choose a category for the money missing';
        if (Object.keys(missing).length)
          throw new ApiError(400, Object.values(missing)[0]!, missing);
        for (const l of lines) {
          if (l.differenceOriginal === 0) continue;
          l.adjustmentTransactionId = insertTransaction(
            db,
            {
              type: l.differenceOriginal > 0 ? 'in' : 'out',
              date,
              note: `Count adjustment (${sourceName(l.source)})`,
              amountOriginal: Math.abs(l.differenceOriginal),
              currency: l.currency,
              rate,
              categoryId: (l.differenceOriginal > 0 ? inCategoryId : outCategoryId)!,
              source: l.source,
              isAdjustment: true,
            },
            now,
          );
        }
      }

      const appBalance = balanceEur(db);
      // The balance after any adjustments, or the one the count implies without them.
      const countedEur = input.adjustment ? appBalance : appBalance + differenceEur;
      return insertReconciliation(
        db,
        {
          date,
          countedOriginal: Math.max(0, countedEur),
          currency: 'EUR',
          rate,
          countedEur,
          appBalanceEur: input.adjustment ? appBalance - differenceEur : appBalance,
          differenceEur,
          adjustmentTransactionId:
            lines.find((l) => l.adjustmentTransactionId)?.adjustmentTransactionId ?? null,
          lines,
        },
        now,
      );
    },
    (id) => getReconciliation(db, id),
  );
}
