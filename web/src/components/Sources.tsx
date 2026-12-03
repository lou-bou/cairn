import { useState } from 'react';
import { ArrowLeftRight, ArrowRight, Scale, Trash2 } from 'lucide-react';
import {
  formatMoney,
  formatRate,
  sourceName,
  sourceTotalIn,
  SOURCES,
  todayIso,
  type Currency,
  type SourceBalance,
  type SourceId,
  type Transfer,
} from '@cairn/shared';
import { ApiError } from '../api/client';
import {
  useCreateTransfer,
  useDeleteTransfer,
  useSettings,
  useSources,
  useTransfers,
  useUpdateTransfer,
} from '../api/hooks';
import { formatDay } from '../lib/dates';
import { useOnline } from '../lib/online';
import { safeStorage } from '../lib/storage';
import { Button } from './Button';
import { Card, CardHeader } from './Card';
import { Field, FormError, Segmented, TextInput } from './Form';
import { MoneyInputFields, useMoneyInput } from './MilestoneSheet';
import { ReconcileSheet } from './Reconcile';
import { Sheet } from './Sheet';
import { useToast } from './Toast';
import styles from './Sources.module.css';

type View = 'entered' | Currency;
const VIEW_KEY = 'cairn.sourcesView';

function savedView(): View {
  const v = safeStorage.get(VIEW_KEY);
  return v === 'EUR' || v === 'DZD' ? v : 'entered';
}

/** What each source holds: as entered (per currency), or all in EUR or DZD at the default rate. */
export function SourcesCard() {
  const { data: balances } = useSources();
  const { data: transfers = [] } = useTransfers();
  const { data: settings } = useSettings();
  const online = useOnline();
  const [view, setViewState] = useState<View>(savedView);
  const [sheet, setSheet] = useState<Transfer | 'new' | null>(null);
  const [counting, setCounting] = useState(false);
  const rate = settings?.defaultRate ?? 275000;

  const setView = (v: View) => {
    setViewState(v);
    safeStorage.set(VIEW_KEY, v);
  };

  const rows = SOURCES.map((s) => ({
    ...s,
    balances: (balances ?? []).filter((b) => b.source === s.id),
  }));
  const shown = rows.filter((r) => r.balances.some((b) => b.amountOriginal !== 0));
  const total = view === 'entered' ? null : sourceTotalIn(balances ?? [], view, rate);

  return (
    <Card aria-label="Where your money is">
      <CardHeader
        title="Where it is"
        action={
          <Segmented
            label="Show amounts"
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: 'entered', label: 'As entered' },
              { value: 'EUR', label: 'EUR' },
              { value: 'DZD', label: 'DZD' },
            ]}
          />
        }
      />
      {balances && shown.length === 0 ? (
        <p className="muted">
          Pick a source when you add money in or out, and its balance shows here.
        </p>
      ) : (
        <ul className={styles.list}>
          {shown.map((r) => (
            <li key={r.id} className={styles.row}>
              <span className={styles.name}>{r.name}</span>
              <Amounts balances={r.balances} view={view} rate={rate} />
            </li>
          ))}
          {total !== null && (
            <li className={`${styles.row} ${styles.total}`}>
              <span className={styles.name}>Total</span>
              <span className={`num ${total < 0 ? 'out' : ''}`}>
                {formatMoney(total, view as Currency)}
              </span>
            </li>
          )}
        </ul>
      )}
      {view !== 'entered' && shown.some((r) => r.balances.some((b) => b.currency !== view)) && (
        <p className={`${styles.hint} muted`}>At today&apos;s rate, €1 = {formatRate(rate)} DA.</p>
      )}

      <div className={styles.actions}>
        <Button
          size="sm"
          variant="secondary"
          icon={<ArrowLeftRight />}
          onClick={() => setSheet('new')}
          disabled={!online}
        >
          Move money
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={<Scale />}
          onClick={() => setCounting(true)}
          disabled={!online}
        >
          Count
        </Button>
      </div>

      {transfers.length > 0 && (
        <div className={styles.moves}>
          <p className={styles.movesTitle}>Recent moves</p>
          <ul className={styles.list}>
            {transfers.slice(0, 4).map((t) => (
              <li key={t.id}>
                <button type="button" className={styles.move} onClick={() => setSheet(t)}>
                  <span className={styles.moveRoute}>
                    {sourceName(t.fromSource)}
                    <ArrowRight aria-label="to" />
                    {sourceName(t.toSource)}
                  </span>
                  <span className="muted">{formatDay(t.date)}</span>
                  <span className="num">{formatMoney(t.amountOriginal, t.currency)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {sheet && (
        <TransferSheet
          key={sheet === 'new' ? 'new' : sheet.id}
          transfer={sheet === 'new' ? null : sheet}
          onClose={() => setSheet(null)}
        />
      )}
      {counting && <ReconcileSheet onClose={() => setCounting(false)} />}
    </Card>
  );
}

function Amounts({
  balances,
  view,
  rate,
}: {
  balances: SourceBalance[];
  view: View;
  rate: number;
}) {
  if (view !== 'entered') {
    const v = sourceTotalIn(balances, view, rate);
    return <span className={`num ${v < 0 ? 'out' : ''}`}>{formatMoney(v, view)}</span>;
  }
  return (
    <span className={styles.amounts}>
      {balances
        .filter((b) => b.amountOriginal !== 0)
        .map((b) => (
          <span key={b.currency} className={`num ${b.amountOriginal < 0 ? 'out' : ''}`}>
            {formatMoney(b.amountOriginal, b.currency)}
          </span>
        ))}
    </span>
  );
}

const sourceOptions = SOURCES.map((s) => ({ value: s.id, label: s.name }));

/** Move money from one source to another. It is neither money in nor money out. */
export function TransferSheet({
  transfer,
  onClose,
}: {
  transfer: Transfer | null;
  onClose: () => void;
}) {
  const create = useCreateTransfer();
  const update = useUpdateTransfer();
  const remove = useDeleteTransfer();
  const online = useOnline();
  const toast = useToast();
  const amount = useMoneyInput(
    transfer
      ? { amount: transfer.amountOriginal, currency: transfer.currency, rate: transfer.rate }
      : null,
    'DZD',
  );
  const [fromSource, setFrom] = useState<SourceId>(transfer?.fromSource ?? 'cash');
  const [toSource, setTo] = useState<SourceId>(transfer?.toSource ?? 'ccp');
  const [date, setDate] = useState(transfer?.date ?? todayIso());
  const [note, setNote] = useState(transfer?.note ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const { values, errors: fieldErrors } = amount.parse('amountOriginal');
    if (fromSource === toSource) fieldErrors.toSource = 'Pick a different source';
    setErrors(fieldErrors);
    if (!values || Object.keys(fieldErrors).length) return;
    const body = {
      date,
      fromSource,
      toSource,
      amountOriginal: values.amount,
      currency: values.currency,
      rate: values.rate,
      note,
    };
    try {
      if (transfer) await update.mutateAsync({ id: transfer.id, ...body });
      else await create.mutateAsync(body);
      toast.show(transfer ? 'Saved' : `Moved to ${sourceName(toSource)}`);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fields);
        setFormError(Object.keys(err.fields).length ? null : err.message);
      } else setFormError('Something went wrong. Try again.');
    }
  };

  const doDelete = async () => {
    if (!transfer) return;
    try {
      await remove.mutateAsync(transfer.id);
      toast.show('Deleted');
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not delete');
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={transfer ? 'Edit move' : 'Move money'}
      footer={
        <>
          {transfer &&
            (confirmDelete ? (
              <Button
                variant="danger"
                onClick={doDelete}
                busy={remove.isPending}
                disabled={!online}
              >
                Confirm delete
              </Button>
            ) : (
              <Button variant="ghost" icon={<Trash2 />} onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            ))}
          <Button
            type="submit"
            form="transfer-form"
            variant="primary"
            block
            busy={create.isPending || update.isPending}
            disabled={!online}
          >
            {transfer ? 'Save' : 'Move'}
          </Button>
        </>
      }
    >
      <form id="transfer-form" className={styles.form} onSubmit={submit} noValidate>
        <p className="muted">
          Moving money between your sources changes what each one holds, not your balance.
        </p>
        <Field label="From" error={errors.fromSource}>
          <Segmented
            label="From"
            value={fromSource}
            onChange={setFrom}
            className={styles.sources}
            options={sourceOptions}
          />
        </Field>
        <Field label="To" error={errors.toSource}>
          <Segmented
            label="To"
            value={toSource}
            onChange={setTo}
            className={styles.sources}
            options={sourceOptions}
          />
        </Field>
        <MoneyInputFields
          state={amount}
          id="transfer"
          label="Amount"
          amountError={errors.amountOriginal}
          rateError={errors.rate}
        />
        <Field label="Date" htmlFor="transfer-date" error={errors.date}>
          <TextInput
            id="transfer-date"
            type="date"
            value={date}
            max="9999-12-31"
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <Field label="Note" htmlFor="transfer-note" error={errors.note}>
          <TextInput
            id="transfer-note"
            placeholder="Optional"
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <FormError message={formError} />
      </form>
    </Sheet>
  );
}
