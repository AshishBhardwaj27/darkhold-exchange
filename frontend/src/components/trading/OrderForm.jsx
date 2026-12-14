import { useEffect, useMemo, useState } from 'react';
import { Card } from '../ui/Card.jsx';
import { Input } from '../ui/Input.jsx';
import { Button } from '../ui/Button.jsx';
import { Segmented } from '../ui/Segmented.jsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { placeOrder } from '../../api/orders.js';
import { fieldErrorsOf } from '../../api/errors.js';
import { formatPaise, formatMultiplier, paiseToRupeesInput } from '../../utils/money.js';
import { validateOrder, estimateOrder, parseRupeesToPaise, parseQuantity, describeOrderOutcome } from '../../utils/orderMath.js';
import { newIdempotencyKey } from '../../utils/idempotency.js';

// After these errors we cannot know whether the server got the order, so retrying must reuse the SAME key.
const RETRY_SAFE_CODES = new Set(['NETWORK_ERROR', 'TIMEOUT']);

export default function OrderForm({ instrument, account, marketStatus, pickedPrice, onPlaced }) {
  const toast = useToast();
  const rules = useMemo(
    () => ({
      minPricePaise: instrument.pricing.minPricePaise,
      maxResalePricePaise: instrument.pricing.maxResalePricePaise,
      tickSizePaise: instrument.tickSizePaise,
      multiplierBps: instrument.pricing.multiplierBps,
    }),
    [instrument]
  );

  const [side, setSide] = useState('BUY');
  const [type, setType] = useState('LIMIT');
  const [priceInput, setPriceInput] = useState('');
  const [quantityInput, setQuantityInput] = useState('1');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [review, setReview] = useState(null); // { values, side, type, key } while the confirmation dialog is open
  const [reviewError, setReviewError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Clicking a price in the order book fills the price box.
  useEffect(() => {
    if (!pickedPrice) return;
    setPriceInput(paiseToRupeesInput(pickedPrice.price));
    setType('LIMIT');
    setErrors((current) => ({ ...current, price: null }));
  }, [pickedPrice]);

  const halted = marketStatus === 'HALTED';
  const preview = estimateOrder({
    side,
    type,
    pricePaise: type === 'LIMIT' ? parseRupeesToPaise(priceInput) : null,
    quantity: parseQuantity(quantityInput),
    rules,
  });

  function onReview(event) {
    event.preventDefault();
    setFormError('');
    if (!account.ready) {
      setFormError('Your balances are still loading. Try again in a moment.');
      return;
    }
    const result = validateOrder({
      side,
      type,
      priceInput,
      quantityInput,
      rules,
      availablePaise: account.availablePaise,
      freeUnits: account.ownedFree,
    });
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setReviewError('');
    setReview({ values: result.values, side, type, key: newIdempotencyKey() });
  }

  async function onConfirm() {
    setSubmitting(true);
    setReviewError('');
    const { values, side: reviewSide, type: reviewType, key } = review;
    try {
      const { order, trades } = await placeOrder(
        {
          instrumentId: instrument.id,
          side: reviewSide,
          type: reviewType,
          quantity: values.quantity,
          ...(reviewType === 'LIMIT' && { pricePaise: values.pricePaise }),
        },
        key
      );
      setReview(null);
      const outcome = describeOrderOutcome(order, trades);
      if (outcome.tone === 'success') toast.success(outcome.message);
      else toast.info(outcome.message);
      onPlaced?.(order, trades);
    } catch (error) {
      if (RETRY_SAFE_CODES.has(error.code)) {
        // Keep the dialog (and its key) open: pressing Confirm again cannot create a second order.
        setReviewError(`${error.message} It is safe to try again: the same request key is reused, so the order cannot be placed twice.`);
      } else {
        setReview(null);
        setFormError(error.message);
        const fields = fieldErrorsOf(error);
        if (fields.pricePaise || fields.quantity) setErrors({ price: fields.pricePaise, quantity: fields.quantity });
      }
    } finally {
      setSubmitting(false);
    }
  }

  const tone = side === 'BUY' ? 'bg-buy text-canvas hover:bg-buy/90' : 'bg-sell text-white hover:bg-sell/90';
  const banner = formError || errors.funds;

  return (
    <Card className="space-y-4">
      <h3 className="text-sm font-medium">Place an order</h3>

      <form onSubmit={onReview} noValidate className="space-y-4">
        <Segmented
          label="Side"
          value={side}
          onChange={setSide}
          options={[
            { value: 'BUY', label: 'Buy', activeClass: 'bg-buy text-canvas' },
            { value: 'SELL', label: 'Sell', activeClass: 'bg-sell text-white' },
          ]}
        />
        <Segmented
          label="Order type"
          value={type}
          onChange={setType}
          options={[
            { value: 'LIMIT', label: 'Limit' },
            { value: 'MARKET', label: 'Market' },
          ]}
        />

        {type === 'LIMIT' && (
          <Input
            label="Price (₹)"
            inputMode="decimal"
            value={priceInput}
            onChange={(event) => {
              setPriceInput(event.target.value);
              setErrors((current) => ({ ...current, price: null, funds: null }));
            }}
            error={errors.price}
            hint={`Up to ${formatPaise(rules.maxResalePricePaise)} (${formatMultiplier(rules.multiplierBps)} face value)`}
          />
        )}
        <Input
          label="Quantity"
          inputMode="numeric"
          value={quantityInput}
          onChange={(event) => {
            setQuantityInput(event.target.value);
            setErrors((current) => ({ ...current, quantity: null, funds: null }));
          }}
          error={errors.quantity}
        />

        {type === 'MARKET' && (
          <p className="text-xs text-muted">
            A market order trades immediately at the best available prices. Anything that cannot be filled is cancelled.
          </p>
        )}

        {preview && (
          <div className="flex items-center justify-between rounded-lg bg-raised px-3 py-2 text-sm">
            <span className="text-muted">{preview.label}</span>
            <span className="font-mono tabular-nums">{formatPaise(preview.amountPaise)}</span>
          </div>
        )}

        <div className="space-y-1 text-xs text-muted">
          {account.ready ? (
            side === 'BUY' ? (
              <p>Available: <span className="font-mono text-ink">{formatPaise(account.availablePaise)}</span></p>
            ) : (
              <p>
                You own <span className="font-mono text-ink">{account.ownedFree}</span> available
                {account.listedUnits > 0 && <> ({account.listedUnits} already listed)</>}
              </p>
            )
          ) : account.error ? (
            <p>
              Could not load your balances.{' '}
              <button type="button" onClick={account.reload} className="text-accent-hover underline">Retry</button>
            </p>
          ) : (
            <p>Loading your balances…</p>
          )}
        </div>

        {banner && (
          <p role="alert" className="rounded-lg border border-sell/40 bg-sell/10 px-3 py-2 text-sm text-sell">{banner}</p>
        )}
        {halted && <p className="text-sm text-warn">Trading in this market is halted. You can still cancel open orders.</p>}

        <Button type="submit" disabled={halted} className={`w-full ${tone}`}>
          {side === 'BUY' ? 'Review buy order' : 'Review sell order'}
        </Button>
      </form>

      <ConfirmDialog
        open={review !== null}
        title="Confirm your order"
        confirmLabel={review?.side === 'SELL' ? 'Confirm sell' : 'Confirm buy'}
        loading={submitting}
        onConfirm={onConfirm}
        onCancel={() => setReview(null)}
      >
        {review && <ReviewSummary instrument={instrument} review={review} rules={rules} />}
        {reviewError && <p role="alert" className="mt-3 text-sm text-warn">{reviewError}</p>}
      </ConfirmDialog>
    </Card>
  );
}

function ReviewSummary({ instrument, review, rules }) {
  const estimate = estimateOrder({ side: review.side, type: review.type, pricePaise: review.values.pricePaise, quantity: review.values.quantity, rules });
  const rows = [
    ['Market', instrument.name],
    ['Action', `${review.side === 'BUY' ? 'Buy' : 'Sell'} (${review.type === 'LIMIT' ? 'limit' : 'market'} order)`],
    ['Quantity', `${review.values.quantity} ticket${review.values.quantity === 1 ? '' : 's'}`],
    ['Price per ticket', review.type === 'LIMIT' ? formatPaise(review.values.pricePaise) : 'Best available'],
  ];
  return (
    <dl className="space-y-2">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4">
          <dt>{label}</dt>
          <dd className="text-right text-ink">{value}</dd>
        </div>
      ))}
      {estimate && (
        <div className="flex justify-between gap-4 border-t border-line pt-2">
          <dt>{estimate.label}</dt>
          <dd className="font-mono text-ink">{formatPaise(estimate.amountPaise)}</dd>
        </div>
      )}
    </dl>
  );
}