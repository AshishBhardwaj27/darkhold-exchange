import { useState } from 'react';
import { Card } from '../ui/Card.jsx';
import { Spinner } from '../ui/Spinner.jsx';
import { Badge } from '../ui/Badge.jsx';
import { EmptyState, ErrorState } from '../ui/States.jsx';
import { formatPaise, formatChangeBps } from '../../utils/money.js';

/** The market selector. `markets` is the state of a useAsync call for /markets/summary. */
export default function MarketList({ markets, selectedId, onSelect }) {
  const [query, setQuery] = useState('');

  if (markets.loading && !markets.data) {
    return <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading markets…</Card>;
  }
  if (markets.error && !markets.data) return <ErrorState error={markets.error} onRetry={markets.reload} />;

  const needle = query.trim().toLowerCase();
  const items = markets.data.items.filter(
    (market) => !needle || market.name.toLowerCase().includes(needle) || market.code.toLowerCase().includes(needle)
  );

  return (
    <Card className="space-y-3 p-3">
      <input
        type="search"
        aria-label="Search markets"
        placeholder="Search markets…"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm placeholder:text-muted/60 focus:border-accent focus:outline-none"
      />
      {items.length === 0 ? (
        <EmptyState title="No matches" />
      ) : (
        <ul className="max-h-[32rem] space-y-1 overflow-y-auto">
          {items.map((market) => {
            const selected = market.instrumentId === selectedId;
            const tone = market.change24hBps > 0 ? 'text-buy' : market.change24hBps < 0 ? 'text-sell' : 'text-muted';
            return (
              <li key={market.instrumentId}>
                <button
                  type="button"
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => onSelect(market.instrumentId)}
                  className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                    selected ? 'border-accent bg-accent/10 shadow-glow' : 'border-transparent hover:bg-raised'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">{market.name}</span>
                    {market.isSeed && <Badge tone="warn">Demo</Badge>}
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-xs tabular-nums">
                    <span>{formatPaise(market.lastPricePaise)}</span>
                    <span className={tone}>{formatChangeBps(market.change24hBps)}</span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}