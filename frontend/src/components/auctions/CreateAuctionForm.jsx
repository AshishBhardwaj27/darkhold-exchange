import { useEffect, useMemo, useState } from 'react';
import { Card } from '../ui/Card.jsx';
import { Input } from '../ui/Input.jsx';
import { Select } from '../ui/Select.jsx';
import { Button, ButtonLink } from '../ui/Button.jsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.jsx';
import { Spinner } from '../ui/Spinner.jsx';
import { EmptyState, ErrorState } from '../ui/States.jsx';
import { useAsync } from '../../hooks/useAsync.js';
import { useIdempotentAction } from '../../hooks/useIdempotentAction.js';
import { useToast } from '../../context/ToastContext.jsx';
import { getPortfolio } from '../../api/portfolio.js';
import { getInstrument } from '../../api/instruments.js';
import { createAuction } from '../../api/auctions.js';
import { formatPaise, formatMultiplier, paiseToRupeesInput } from '../../utils/money.js';
import { formatDuration, previewSchedule, suggestTerms, validateAuctionForm } from '../../utils/auctionMath.js';

const INTERVAL_CHOICES = [
  { label: '10 s', value: '10' },
  { label: '30 s', value: '30' },
  { label: '1 min', value: '60' },
  { label: '5 min', value: '300' },
];
const EMPTY = { quantity: '1', start: '', min: '', decrement: '', interval: '30' };
const ticketsText = (n) => `${n} ticket${n === 1 ? '' : 's'}`;
const Mono = ({ children }) => <span className="font-mono text-ink">{children}</span>;

/** Start an auction: pick a ticket you own, set the terms, review, confirm. */
export default function CreateAuctionForm({ onCreated }) {
  const toast = useToast();
  const holdings = useAsync(() => getPortfolio(), []);
  const [instrumentId, setInstrumentId] = useState('');
  const [fields, setFields] = useState(EMPTY);
  const [attempted, setAttempted] = useState(false);

  const sellable = useMemo(() => (holdings.data?.holdings ?? []).filter((entry) => entry.ownedUnits > 0), [holdings.data]);
  const selected = sellable.find((entry) => entry.instrument.id === instrumentId) ?? null;

  useEffect(() => {
    if (!instrumentId && sellable.length > 0) setInstrumentId(sellable[0].instrument.id); // start with the first item you can sell
  }, [instrumentId, sellable]);

  const detail = useAsync(() => (instrumentId ? getInstrument(instrumentId) : Promise.resolve(null)), [instrumentId]);
  const instrument = detail.data && detail.data.id === instrumentId ? detail.data : null; // ignore a stale answer while switching
  const rules = instrument
    ? {
        tickSizePaise: instrument.tickSizePaise,
        minPricePaise: instrument.pricing.minPricePaise,
        maxResalePricePaise: instrument.pricing.maxResalePricePaise,
        multiplierBps: instrument.pricing.multiplierBps,
      }
    : null;

  // When an item's details arrive, fill in terms that make sense for it.
  useEffect(() => {
    if (!instrument) return;
    const suggestion = suggestTerms({
      faceValuePaise: instrument.faceValuePaise,
      rules: { tickSizePaise: instrument.tickSizePaise, minPricePaise: instrument.pricing.minPricePaise, maxResalePricePaise: instrument.pricing.maxResalePricePaise },
    });
    setFields((current) => ({
      ...current,
      start: paiseToRupeesInput(suggestion.start),
      min: paiseToRupeesInput(suggestion.min),
      decrement: paiseToRupeesInput(suggestion.decrement),
      interval: String(suggestion.interval),
    }));
    setAttempted(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrument?.id]);

  const result = useMemo(
    () =>
      rules && selected
        ? validateAuctionForm({
            quantityInput: fields.quantity,
            startInput: fields.start,
            minInput: fields.min,
            decrementInput: fields.decrement,
            intervalInput: fields.interval,
            rules,
            freeUnits: selected.ownedUnits,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fields, instrument, selected]
  );
  const errors = attempted && result ? result.errors : {};
  const preview = result?.ok ? previewSchedule(result.values) : null;

  const action = useIdempotentAction((payload, key) => createAuction(payload, key));
  const set = (name) => (event) => {
    setFields((current) => ({ ...current, [name]: event.target.value }));
    setAttempted(false);
  };

  function onReview(event) {
    event.preventDefault();
    setAttempted(true);
    if (!result?.ok) return;
    action.begin({ instrumentId, ...result.values });
  }

  async function onConfirm() {
    const outcome = await action.confirm();
    if (!outcome.ok) return;
    toast.success(`Auction started for ${ticketsText(outcome.result.auction.quantity)} of ${instrument.name}`);
    onCreated?.(outcome.result.auction);
  }

  if (holdings.loading && !holdings.data) return <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading your tickets&hellip;</Card>;
  if (holdings.error) return <ErrorState error={holdings.error} onRetry={holdings.reload} />;
  if (sellable.length === 0) {
    return (
      <EmptyState
        title="You have no free tickets to auction"
        description="Buy tickets in the marketplace first. Tickets already listed in a sell order or another auction are not available."
        action={<ButtonLink to="/marketplace">Browse the marketplace</ButtonLink>}
      />
    );
  }

  return (
    <Card className="space-y-5">
      <div>
        <h2 className="text-base font-medium">Start a Dutch auction</h2>
        <p className="text-xs text-muted">
          The price starts high and falls on a schedule. The first buyer to accept pays the price at that moment. Your tickets are
          locked while it runs, and you can cancel before anyone buys.
        </p>
      </div>

      <form onSubmit={onReview} noValidate className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Item"
            value={instrumentId}
            onChange={(event) => setInstrumentId(event.target.value)}
            options={sellable.map((entry) => ({ value: entry.instrument.id, label: `${entry.instrument.name} (${entry.ownedUnits} free)` }))}
          />
          <Input
            label="Tickets in the lot"
            inputMode="numeric"
            value={fields.quantity}
            onChange={set('quantity')}
            error={errors.quantity}
            hint={selected ? `You have ${selected.ownedUnits} free` : undefined}
          />
          <Input
            label="Starting price (₹)"
            inputMode="decimal"
            value={fields.start}
            onChange={set('start')}
            error={errors.start}
            hint={rules ? `Up to ${formatPaise(rules.maxResalePricePaise)} (${formatMultiplier(rules.multiplierBps)} face value)` : undefined}
          />
          <Input
            label="Minimum price (₹)"
            inputMode="decimal"
            value={fields.min}
            onChange={set('min')}
            error={errors.min}
            hint={rules ? `From ${formatPaise(rules.minPricePaise)}` : undefined}
          />
          <Input
            label="Price drop each step (₹)"
            inputMode="decimal"
            value={fields.decrement}
            onChange={set('decrement')}
            error={errors.decrement}
            hint={rules ? `In steps of ${formatPaise(rules.tickSizePaise)}` : undefined}
          />
          <div className="space-y-2">
            <Input label="Time between drops (seconds)" inputMode="numeric" value={fields.interval} onChange={set('interval')} error={errors.interval} hint="From 5 seconds to 24 hours" />
            <div className="flex gap-2">
              {INTERVAL_CHOICES.map((choice) => (
                <button
                  key={choice.value}
                  type="button"
                  onClick={() => { setFields((current) => ({ ...current, interval: choice.value })); setAttempted(false); }}
                  className="rounded-md border border-line px-2.5 py-1 text-xs text-muted hover:border-accent hover:text-ink"
                >
                  {choice.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {preview && (
          <div className="rounded-lg border border-line bg-canvas p-3">
            <p className="mb-2 text-sm font-medium">Price schedule</p>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted"><th className="pb-1 font-normal">After</th><th className="pb-1 text-right font-normal">Price each</th></tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {preview.rows.map((row, index) => (
                  <tr key={row.afterMs}>
                    <td className="py-0.5 text-muted">
                      {preview.hidden > 0 && index === preview.rows.length - 1 ? `\u2026 ${preview.hidden} more steps` : null}
                      {preview.hidden > 0 && index === preview.rows.length - 1 ? <br /> : null}
                      {row.afterMs === 0 ? 'Start' : formatDuration(row.afterMs)}
                    </td>
                    <td className="py-0.5 text-right">{formatPaise(row.pricePaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted">
              Runs for {formatDuration(result.summary.durationMs)} in total ({result.summary.drops} price drops), including one last interval at the minimum price.
            </p>
          </div>
        )}

        {action.failure && (
          <p role="alert" className="rounded-lg border border-sell/40 bg-sell/10 px-3 py-2 text-sm text-sell">{action.failure}</p>
        )}
        <Button type="submit" disabled={!rules} className="w-full">Review auction</Button>
      </form>

      <ConfirmDialog
        open={action.review !== null}
        title="Start this auction?"
        confirmLabel="Start auction"
        loading={action.submitting}
        onConfirm={onConfirm}
        onCancel={action.cancel}
      >
        {action.review && instrument && (
          <div className="space-y-2">
            <p>Sell <Mono>{ticketsText(action.review.payload.quantity)}</Mono> of <Mono>{instrument.name}</Mono>.</p>
            <p>
              The price starts at <Mono>{formatPaise(action.review.payload.startPricePaise)}</Mono> and drops by{' '}
              <Mono>{formatPaise(action.review.payload.decrementPaise)}</Mono> every {formatDuration(action.review.payload.intervalSeconds * 1000)}{' '}
              until it reaches <Mono>{formatPaise(action.review.payload.minPricePaise)}</Mono>.
            </p>
            <p>These tickets are locked while the auction runs. You can cancel any time before someone buys.</p>
          </div>
        )}
        {action.retryMessage && <p role="alert" className="mt-3 text-warn">{action.retryMessage}</p>}
      </ConfirmDialog>
    </Card>
  );
}
