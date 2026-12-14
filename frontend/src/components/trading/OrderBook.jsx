import { Card } from '../ui/Card.jsx';
import { formatPaise } from '../../utils/money.js';

function Level({ level, tone, maxTotal, onPick }) {
  const width = Math.round((level.cumulative / maxTotal) * 100); // the depth bar is decoration only
  const bar = tone === 'sell' ? 'bg-sell/15' : 'bg-buy/15';
  const text = tone === 'sell' ? 'text-sell' : 'text-buy';
  return (
    <button
      type="button"
      onClick={() => onPick?.(level.price)}
      title="Click to use this price"
      className="relative grid w-full grid-cols-3 px-4 py-1 text-right font-mono text-xs tabular-nums hover:bg-raised"
    >
      <span aria-hidden="true" className={`absolute inset-y-0 right-0 ${bar}`} style={{ width: `${width}%` }} />
      <span className={`relative text-left ${text}`}>{formatPaise(level.price)}</span>
      <span className="relative">{level.quantity}</span>
      <span className="relative text-muted">{level.cumulative}</span>
    </button>
  );
}

/** The Level 2 ladder: offers (asks) above, bids below, the spread between them. Click a price to use it. */
export default function OrderBook({ ladder, loading = false, onPickPrice, rows = 10 }) {
  if (!ladder) {
    return <Card className="text-sm text-muted">{loading ? 'Loading order book…' : 'The order book is unavailable.'}</Card>;
  }

  const asks = ladder.asks.slice(0, rows);
  const bids = ladder.bids.slice(0, rows);
  const maxTotal = Math.max(1, asks.at(-1)?.cumulative ?? 0, bids.at(-1)?.cumulative ?? 0);

  return (
    <Card className="p-0">
      <h3 className="border-b border-line px-4 py-3 text-sm font-medium">Order book</h3>
      <div className="grid grid-cols-3 px-4 py-2 text-right text-xs uppercase tracking-wide text-muted">
        <span className="text-left">Price</span>
        <span>Qty</span>
        <span>Total</span>
      </div>

      <div>
        {asks.length === 0 ? (
          <p className="px-4 py-2 text-xs text-muted">No offers to buy yet</p>
        ) : (
          [...asks].reverse().map((level) => (
            <Level key={level.price} level={level} tone="sell" maxTotal={maxTotal} onPick={onPickPrice} />
          ))
        )}
      </div>

      <div className="border-y border-line bg-raised px-4 py-2 text-center text-xs text-muted">
        Spread <span className="font-mono text-ink">{formatPaise(ladder.spread)}</span>
      </div>

      <div className="pb-1">
        {bids.length === 0 ? (
          <p className="px-4 py-2 text-xs text-muted">No bids yet</p>
        ) : (
          bids.map((level) => <Level key={level.price} level={level} tone="buy" maxTotal={maxTotal} onPick={onPickPrice} />)
        )}
      </div>
    </Card>
  );
}