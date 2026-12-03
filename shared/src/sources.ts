import { eurToDzdCentimes, sumMinor, toEurCents, type Currency } from './money.js';

/** Where money came from or went out of. Fixed list; ids are stable keys. */
export const SOURCES = [
  { id: 'cash', name: 'Cash' },
  { id: 'ccp', name: 'CCP' },
  { id: 'bna', name: 'BNA' },
  { id: 'check', name: 'Check' },
  { id: 'other', name: 'Other' },
] as const;

export type SourceId = (typeof SOURCES)[number]['id'];

export const SOURCE_IDS = SOURCES.map((s) => s.id) as [SourceId, ...SourceId[]];

/** Entries from before sources existed, and imports of older exports, get this. */
export const DEFAULT_SOURCE: SourceId = 'other';

export function sourceName(id: string): string {
  return SOURCES.find((s) => s.id === id)?.name ?? id;
}

/** Money held in one source in one currency, in that currency's minor units. */
export interface SourceBalance {
  source: SourceId;
  currency: Currency;
  amountOriginal: number;
}

interface Movement {
  source: string;
  currency: Currency;
  /** Signed: positive adds to the source. */
  amount: number;
}

/**
 * Each source's balance per currency, from entries (in adds, out takes away) and transfers
 * (taken from one source, added to the other). Kept in the currency the money was entered in.
 * Every source appears, at least once; zero balances in a second currency are left out.
 */
export function sourceBalances(
  transactions: readonly {
    type: 'in' | 'out';
    source: string;
    currency: Currency;
    amountOriginal: number;
  }[],
  transfers: readonly {
    fromSource: string;
    toSource: string;
    currency: Currency;
    amountOriginal: number;
  }[],
): SourceBalance[] {
  const moves: Movement[] = [
    ...transactions.map((t) => ({
      source: t.source,
      currency: t.currency,
      amount: t.type === 'in' ? t.amountOriginal : -t.amountOriginal,
    })),
    ...transfers.flatMap((t) => [
      { source: t.fromSource, currency: t.currency, amount: -t.amountOriginal },
      { source: t.toSource, currency: t.currency, amount: t.amountOriginal },
    ]),
  ];
  const out: SourceBalance[] = [];
  for (const s of SOURCES) {
    const mine = moves.filter((m) => m.source === s.id);
    const rows = (['DZD', 'EUR'] as const).map((currency) => ({
      source: s.id,
      currency,
      amountOriginal: sumMinor(mine.filter((m) => m.currency === currency).map((m) => m.amount)),
      used: mine.some((m) => m.currency === currency),
    }));
    const kept = rows.filter((r) => r.used && r.amountOriginal !== 0);
    // A source with nothing in it still shows, in DZD (or the currency it last held).
    const show = kept.length ? kept : [rows.find((r) => r.used) ?? rows[0]!];
    for (const r of show)
      out.push({ source: r.source, currency: r.currency, amountOriginal: r.amountOriginal });
  }
  return out;
}

/** One source's balances as a single amount in [currency], converted at [rateMilli]. */
export function sourceTotalIn(
  balances: readonly SourceBalance[],
  currency: Currency,
  rateMilli: number,
): number {
  return sumMinor(
    balances.map((b) => {
      if (b.currency === currency) return b.amountOriginal;
      if (currency === 'EUR') {
        const eur = toEurCents(Math.abs(b.amountOriginal), b.currency, rateMilli);
        return b.amountOriginal < 0 ? -eur : eur;
      }
      const dzd = eurToDzdCentimes(Math.abs(b.amountOriginal), rateMilli);
      return b.amountOriginal < 0 ? -dzd : dzd;
    }),
  );
}
