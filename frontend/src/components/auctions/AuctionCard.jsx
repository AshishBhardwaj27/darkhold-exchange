import { Link } from 'react-router-dom';
import { Card } from '../ui/Card.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { formatPaise } from '../../utils/money.js';
import { formatCountdown, formatDuration, nextDropAtMs, phaseOf, priceAt, progressOf } from '../../utils/auctionMath.js';

const PHASES = {
  FALLING: { label: 'Price falling', tone: 'accent' },
  LAST_CALL: { label: 'Last call', tone: 'warn' },
  ENDING: { label: 'Ending', tone: 'warn' },
  SOLD: { label: 'Sold', tone: 'buy' },
  EXPIRED: { label: 'Ended unsold', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

/** One auction. `nowMs` is SERVER time, so every card on the page agrees with the server about the price. */
export default function AuctionCard({ auction, nowMs, mine = false, onBuy, onCancel }) {
  const phase = phaseOf(auction, nowMs);
  const active = auction.status === 'ACTIVE';
  const price = active ? priceAt(auction, nowMs) : auction.soldPricePaise;
  const nextDrop = active ? nextDropAtMs(auction, nowMs) : null;
  const meta = PHASES[phase];
  const percent = progressOf(auction, nowMs);

  let note = null;
  if (active && nextDrop !== null) note = `Drops to ${formatPaise(priceAt(auction, nextDrop))} in ${formatCountdown(nextDrop - nowMs)}`;
  else if (phase === 'LAST_CALL') note = `Minimum price reached. Ends in ${formatCountdown(Date.parse(auction.endsAt) - nowMs)}`;
  else if (phase === 'ENDING') note = 'Ending\u2026';
  else if (auction.status === 'SOLD') note = 'This lot has been sold.';

  const lot = `${auction.quantity} ticket${auction.quantity === 1 ? '' : 's'}`;

  return (
    <Card className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">
            <Link to={`/markets/${auction.instrumentId}`} className="hover:text-accent-hover">
              {auction.instrument?.name ?? 'Auction'}
            </Link>
          </h3>
          <p className="font-mono text-xs text-muted">{auction.instrument?.code}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          {mine && <Badge tone="accent">Yours</Badge>}
          <Badge tone={meta.tone}>{meta.label}</Badge>
        </div>
      </div>

      <div>
        <p className="text-xs text-muted">{auction.status === 'SOLD' ? 'Sold at' : 'Price now'} (each)</p>
        <p data-testid="current-price" className="font-mono text-3xl tabular-nums">{formatPaise(price)}</p>
        <p className="text-sm text-muted">{lot} &middot; {formatPaise((price ?? 0) * auction.quantity)} for the lot</p>
      </div>

      {active && (
        <div
          role="progressbar"
          aria-label="Price fallen so far"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1.5 overflow-hidden rounded-full bg-line"
        >
          <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${percent}%` }} />
        </div>
      )}

      {note && <p className="text-sm text-warn">{note}</p>}

      <p className="text-xs text-muted">
        Start {formatPaise(auction.startPricePaise)} &middot; minimum {formatPaise(auction.minPricePaise)} &middot; drops by{' '}
        {formatPaise(auction.decrementPaise)} every {formatDuration(auction.intervalSeconds * 1000)}
      </p>

      {active && (
        <div className="flex gap-2">
          {mine ? (
            <Button variant="secondary" className="w-full" onClick={() => onCancel(auction)}>Cancel auction</Button>
          ) : (
            <Button className="w-full" disabled={phase === 'ENDING'} onClick={() => onBuy(auction)}>Buy now</Button>
          )}
        </div>
      )}
    </Card>
  );
}
