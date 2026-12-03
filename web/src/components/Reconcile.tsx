import { Fragment, useState } from 'react';
import { BellRing, Check, Scale } from 'lucide-react';
import {
  addDays,
  formatMoney,
  isReconcileDue,
  MoneyError,
  parseAmount,
  sourceName,
  SOURCES,
  todayIso,
  toEurCents,
  type Currency,
  type SourceId,
  type TxType,
} from '@cairn/shared';
import { ApiError } from '../api/client';
import {
  useCategories,
  useCreateReconciliation,
  useSettings,
  useSources,
  useUpdateSettings,
} from '../api/hooks';
import { categoryColor } from '../lib/categories';
import { localDateOf } from '../lib/dates';
import { useMoney } from '../lib/money';
import { useOnline } from '../lib/online';
import { Button } from './Button';
import { ChipGroup, Field, FormError, TextInput } from './Form';
import { Sheet } from './Sheet';
import { useToast } from './Toast';
import styles from './Reconcile.module.css';

/** Dashboard banner when a count is due (spec §9). */
export function ReconcileBanner() {
  const { data: settings } = useSettings();
  const update = useUpdateSettings();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const today = todayIso();

  if (!settings) return null;
  const last = settings.lastReconciledAt ? localDateOf(settings.lastReconciledAt) : null;
  if (!isReconcileDue(settings, today, last) && !open) return null;

  return (
    <>
      <section className={styles.banner} aria-label="Count reminder">
        <BellRing className={styles.bannerIcon} aria-hidden="true" />
        <p className={styles.bannerText}>
          Count what each source holds and compare it with the app.
        </p>
        <div className={styles.bannerActions}>
          <Button size="sm" variant="primary" onClick={() => setOpen(true)} disabled={!online}>
            Count now
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => update.mutate({ reconcileSnoozedUntil: addDays(today, 1) })}
            disabled={!online}
          >
            Snooze 1 day
          </Button>
        </div>
      </section>
      {open && <ReconcileSheet onClose={() => setOpen(false)} />}
    </>
  );
}

interface CountRow {
  source: SourceId;
  currency: Currency;
  /** What the app has in this source and currency. */
  app: number;
}

interface CountedLine extends CountRow {
  counted: number;
  diff: number;
}

/** Count each source (blank ones are skipped), compare, then finish as-is or with adjustments. */
export function ReconcileSheet({ onClose }: { onClose: () => void }) {
  const { data: balances } = useSources();
  const { data: categories = [] } = useCategories();
  const { data: settings } = useSettings();
  const create = useCreateReconciliation();
  const online = useOnline();
  const toast = useToast();
  const money = useMoney();
  const rate = settings?.defaultRate ?? 275000;

  const [extra, setExtra] = useState<CountRow[]>([]);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<CountedLine[] | null>(null);
  const [inCategoryId, setInCategoryId] = useState('other');
  const [outCategoryId, setOutCategoryId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const rows: CountRow[] = SOURCES.flatMap((s) => [
    ...(balances ?? [])
      .filter((b) => b.source === s.id)
      .map((b) => ({ source: b.source, currency: b.currency, app: b.amountOriginal })),
    ...extra.filter((e) => e.source === s.id),
  ]);
  const keyOf = (r: { source: string; currency: string }) => `${r.source}:${r.currency}`;

  const compare = (e: React.FormEvent) => {
    e.preventDefault();
    const fieldErrors: Record<string, string> = {};
    const counted: CountedLine[] = [];
    for (const r of rows) {
      const raw = (inputs[keyOf(r)] ?? '').trim();
      if (!raw) continue;
      try {
        const amount = parseAmount(raw, r.currency);
        counted.push({ ...r, counted: amount, diff: amount - r.app });
      } catch (err) {
        fieldErrors[keyOf(r)] = err instanceof MoneyError ? err.message : 'Invalid amount';
      }
    }
    if (!counted.length && !Object.keys(fieldErrors).length)
      setFormError('Enter what at least one source holds.');
    else setFormError(null);
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length || !counted.length) return;
    setLines(counted);
  };

  const eurOf = (minor: number, currency: Currency) => {
    const eur = toEurCents(Math.abs(minor), currency, rate);
    return minor < 0 ? -eur : eur;
  };
  const totalDiff = lines ? lines.reduce((s, l) => s + eurOf(l.diff, l.currency), 0) : 0;
  const found = lines?.some((l) => l.diff > 0) ?? false;
  const missing = lines?.some((l) => l.diff < 0) ?? false;

  const finish = async (adjust: boolean) => {
    if (!lines) return;
    const fieldErrors: Record<string, string> = {};
    if (adjust && found && !inCategoryId) fieldErrors.inCategoryId = 'Choose a category';
    if (adjust && missing && !outCategoryId) fieldErrors.outCategoryId = 'Choose a category';
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length) return;
    try {
      await create.mutateAsync({
        rate,
        counts: lines.map((l) => ({
          source: l.source,
          currency: l.currency,
          countedOriginal: l.counted,
        })),
        adjustment: adjust
          ? {
              inCategoryId: found ? inCategoryId : undefined,
              outCategoryId: missing ? outCategoryId : undefined,
            }
          : undefined,
      });
      toast.show(adjust ? 'Sources adjusted to your count' : 'Count saved');
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fields);
        setFormError(err.message);
      } else setFormError('Something went wrong. Try again.');
    }
  };

  const chips = (type: TxType) =>
    categories
      .filter((c) => c.type === type)
      .map((c) => ({ value: c.id, label: c.name, swatch: categoryColor(c.id) }));

  return (
    <Sheet open onClose={onClose} title="Count your money">
      {!lines ? (
        <form className={styles.form} onSubmit={compare} noValidate>
          <p className="muted">Enter what each source holds. Leave a source blank to skip it.</p>
          {SOURCES.map((s) => {
            const mine = rows.filter((r) => r.source === s.id);
            const other: Currency | null =
              mine.length === 1 ? (mine[0]!.currency === 'DZD' ? 'EUR' : 'DZD') : null;
            return (
              <div key={s.id} className={styles.source}>
                {mine.map((r) => (
                  <Field
                    key={keyOf(r)}
                    label={`${s.name}${mine.length > 1 || r.currency === 'EUR' ? ` (${r.currency})` : ''}`}
                    htmlFor={`count-${keyOf(r)}`}
                    error={errors[keyOf(r)]}
                    hint={<span className="num">In the app: {formatMoney(r.app, r.currency)}</span>}
                  >
                    <div className={styles.countRow}>
                      <TextInput
                        id={`count-${keyOf(r)}`}
                        className="num"
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder={r.currency === 'EUR' ? '0.00' : '0'}
                        value={inputs[keyOf(r)] ?? ''}
                        onChange={(e) => setInputs({ ...inputs, [keyOf(r)]: e.target.value })}
                        invalid={!!errors[keyOf(r)]}
                      />
                      <span className={styles.currency}>{r.currency === 'EUR' ? '€' : 'DA'}</span>
                    </div>
                  </Field>
                ))}
                {other && (
                  <button
                    type="button"
                    className={styles.addCurrency}
                    onClick={() => setExtra([...extra, { source: s.id, currency: other, app: 0 }])}
                  >
                    + {s.name} in {other}
                  </button>
                )}
              </div>
            );
          })}
          <FormError message={formError} />
          <Button type="submit" variant="primary" block disabled={!balances}>
            Compare
          </Button>
        </form>
      ) : (
        <div className={styles.form}>
          <dl className={styles.compare}>
            {lines.map((l) => (
              <Fragment key={keyOf(l)}>
                <dt>
                  {sourceName(l.source)}
                  <span className={styles.original}> app {formatMoney(l.app, l.currency)}</span>
                </dt>
                <dd className={`num ${l.diff === 0 ? 'in' : l.diff < 0 ? 'out' : ''}`}>
                  {formatMoney(l.counted, l.currency)}
                  <span className={styles.original}>
                    {l.diff === 0 ? 'matches' : formatMoney(l.diff, l.currency, { signed: true })}
                  </span>
                </dd>
              </Fragment>
            ))}
            <dt>Difference</dt>
            <dd className={`num ${totalDiff === 0 ? 'in' : ''}`}>
              {money.total(totalDiff, { signed: true })}
            </dd>
          </dl>

          {!found && !missing ? (
            <>
              <p className={styles.match}>
                <Check aria-hidden="true" /> It matches.
              </p>
              <Button
                variant="primary"
                block
                onClick={() => finish(false)}
                busy={create.isPending}
                disabled={!online}
              >
                Done
              </Button>
            </>
          ) : (
            <>
              <p className="muted">
                <Scale className={styles.inlineIcon} aria-hidden="true" /> Adjust adds a money in or
                out entry to each source that differs, so the app matches your count.
              </p>
              {found && (
                <Field label="Category for money found" error={errors.inCategoryId}>
                  <ChipGroup
                    label="Category for money found"
                    value={inCategoryId}
                    onChange={setInCategoryId}
                    options={chips('in')}
                  />
                </Field>
              )}
              {missing && (
                <Field label="Category for money missing" error={errors.outCategoryId}>
                  <ChipGroup
                    label="Category for money missing"
                    value={outCategoryId}
                    onChange={setOutCategoryId}
                    options={chips('out')}
                  />
                </Field>
              )}
              <div className={styles.actions}>
                <Button
                  variant="primary"
                  block
                  onClick={() => finish(true)}
                  busy={create.isPending}
                  disabled={!online}
                >
                  Adjust
                </Button>
                <Button
                  variant="secondary"
                  block
                  onClick={() => finish(false)}
                  disabled={!online || create.isPending}
                >
                  Done without adjusting
                </Button>
              </div>
            </>
          )}
          <Button variant="ghost" size="sm" onClick={() => setLines(null)}>
            Change count
          </Button>
          <FormError message={formError} />
        </div>
      )}
    </Sheet>
  );
}
