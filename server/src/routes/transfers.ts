import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { toEurCents, transferInput, type Transfer } from '@cairn/shared';
import type { z } from 'zod';
import type { Db } from '../db/index.js';
import { mutate } from '../domain/mutate.js';
import { defaultRate, getSourceBalances, listTransfers } from '../domain/queries.js';
import { toTransfer, type TransferRow } from '../domain/rows.js';
import { notFound, parse } from '../errors.js';

type Input = z.output<typeof transferInput>;

function getTransfer(db: Db, id: string): Transfer {
  const row = db.prepare('SELECT * FROM transfers WHERE id = ?').get(id) as TransferRow | undefined;
  if (!row) throw notFound('Transfer');
  return toTransfer(row);
}

function values(db: Db, input: Input) {
  const rate = input.rate ?? defaultRate(db);
  return {
    date: input.date,
    from_source: input.fromSource,
    to_source: input.toSource,
    amount_original: input.amountOriginal,
    currency: input.currency,
    rate,
    amount_eur: toEurCents(input.amountOriginal, input.currency, rate),
    note: input.note,
  };
}

/**
 * Money moved between sources (cash paid into CCP, a withdrawal from BNA). It changes what each
 * source holds but not the balance, the goal or the in/out totals.
 */
export const transferRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app;

  app.get('/sources', async () => ({ data: getSourceBalances(db) }));

  app.get('/transfers', async () => ({ data: listTransfers(db) }));

  app.post('/transfers', async (req, reply) => {
    const input = parse(transferInput, req.body);
    const now = new Date().toISOString();
    const result = mutate(
      db,
      () => {
        const id = randomUUID();
        db.prepare(
          `INSERT INTO transfers (id, date, from_source, to_source, amount_original, currency, rate, amount_eur,
             note, created_at, updated_at)
           VALUES (@id, @date, @from_source, @to_source, @amount_original, @currency, @rate, @amount_eur,
             @note, @now, @now)`,
        ).run({ id, now, ...values(db, input) });
        return id;
      },
      (id) => getTransfer(db, id),
    );
    return reply.code(201).send(result);
  });

  app.put<{ Params: { id: string } }>('/transfers/:id', async (req) => {
    const input = parse(transferInput, req.body);
    const { id } = req.params;
    return mutate(
      db,
      () => {
        getTransfer(db, id);
        db.prepare(
          `UPDATE transfers SET date = @date, from_source = @from_source, to_source = @to_source,
             amount_original = @amount_original, currency = @currency, rate = @rate, amount_eur = @amount_eur,
             note = @note, updated_at = @now
           WHERE id = @id`,
        ).run({ id, now: new Date().toISOString(), ...values(db, input) });
      },
      () => getTransfer(db, id),
    );
  });

  app.delete<{ Params: { id: string } }>('/transfers/:id', async (req) => {
    const { id } = req.params;
    return mutate(
      db,
      () => {
        const res = db.prepare('DELETE FROM transfers WHERE id = ?').run(id);
        if (res.changes === 0) throw notFound('Transfer');
      },
      () => ({ id }),
    );
  });
};
