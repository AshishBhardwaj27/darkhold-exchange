import { useState } from 'react';
import { Card } from '../ui/Card.jsx';
import { Input } from '../ui/Input.jsx';
import { Button } from '../ui/Button.jsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useIdempotentAction } from '../../hooks/useIdempotentAction.js';
import { deposit, withdraw } from '../../api/wallet.js';
import { validateWalletAmount } from '../../utils/walletMath.js';
import { formatPaise } from '../../utils/money.js';

const QUICK_AMOUNTS = ['1000', '5000', '10000'];

/** A deposit or withdrawal form. kind is 'deposit' or 'withdraw'. */
export default function AmountCard({ kind, availablePaise, ready, onDone }) {
  const toast = useToast();
  const isDeposit = kind === 'deposit';
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const action = useIdempotentAction((paise, key) => (isDeposit ? deposit(paise, key) : withdraw(paise, key)));

  function onReview(event) {
    event.preventDefault();
    const result = validateWalletAmount({ input, kind, availablePaise });
    if (result.error) {
      setError(result.error);
      return;
    }
    setError('');
    action.begin(result.paise);
  }

  async function onConfirm() {
    const outcome = await action.confirm();
    if (!outcome.ok) return;
    const { amountPaise } = outcome.result.transaction;
    toast.success(isDeposit ? `Added ${formatPaise(amountPaise)} to your wallet` : `Withdrew ${formatPaise(amountPaise)} from your wallet`);
    setInput('');
    onDone();
  }

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-base font-medium">{isDeposit ? 'Add money' : 'Withdraw money'}</h2>
        <p className="text-xs text-muted">
          {isDeposit
            ? 'This is simulated money. No real payment is made.'
            : 'Only your available balance can be withdrawn. Money reserved by open buy orders is locked.'}
        </p>
      </div>

      <form onSubmit={onReview} noValidate className="space-y-3">
        <Input
          label={`${isDeposit ? 'Deposit' : 'Withdraw'} amount (₹)`}
          inputMode="decimal"
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setError('');
          }}
          error={error}
          hint="From ₹1 to ₹10,00,000 per transaction"
        />
        {isDeposit && (
          <div className="flex gap-2">
            {QUICK_AMOUNTS.map((amount) => (
              <button
                key={amount}
                type="button"
                onClick={() => {
                  setInput(amount);
                  setError('');
                }}
                className="rounded-md border border-line px-2.5 py-1 text-xs text-muted hover:border-accent hover:text-ink"
              >
                ₹{Number(amount).toLocaleString('en-IN')}
              </button>
            ))}
          </div>
        )}
        {action.failure && (
          <p role="alert" className="rounded-lg border border-sell/40 bg-sell/10 px-3 py-2 text-sm text-sell">{action.failure}</p>
        )}
        <Button type="submit" disabled={!ready} className="w-full">
          {isDeposit ? 'Review deposit' : 'Review withdrawal'}
        </Button>
      </form>

      <ConfirmDialog
        open={action.review !== null}
        title={isDeposit ? 'Confirm deposit' : 'Confirm withdrawal'}
        confirmLabel={isDeposit ? 'Confirm deposit' : 'Confirm withdrawal'}
        loading={action.submitting}
        onConfirm={onConfirm}
        onCancel={action.cancel}
      >
        {action.review && (
          <p>
            {isDeposit ? 'Add' : 'Withdraw'} <span className="font-mono text-ink">{formatPaise(action.review.payload)}</span>
            {isDeposit ? ' to' : ' from'} your wallet?
          </p>
        )}
        {action.retryMessage && <p role="alert" className="mt-3 text-warn">{action.retryMessage}</p>}
      </ConfirmDialog>
    </Card>
  );
}