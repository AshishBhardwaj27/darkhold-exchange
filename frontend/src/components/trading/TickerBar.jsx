import { Card } from '../ui/Card.jsx';
import { Badge } from '../ui/Badge.jsx';
import { formatPaise, formatChangeBps } from '../../utils/money.js';

function Stat({ label, children }) {
  return (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className="font-mono text-sm tabular-nums">{children}</p>
    </div>
  );
}

export default function TickerBar({ ticker, halted }) {
  if (!ticker) return <Card className="text-sm text-muted">Loading market statistics…</Card>;

  const tone = ticker.change24hBps > 0 ? 'text-buy' : ticker.change24hBps < 0 ? 'text-sell' : 'text-muted';
  return (
    <Card className="space-y-3">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
        <Stat label="Last price"><span className="text-lg">{formatPaise(ticker.lastPricePaise)}</span></Stat>
        <Stat label="24h change"><span className={tone}>{formatChangeBps(ticker.change24hBps)}</span></Stat>
        <Stat label="24h high">{formatPaise(ticker.high24hPaise)}</Stat>
        <Stat label="24h low">{formatPaise(ticker.low24hPaise)}</Stat>
        <Stat label="24h volume">{ticker.volume24hUnits} tickets</Stat>
        <Stat label="Best bid / ask">
          {formatPaise(ticker.bestBidPaise)} / {formatPaise(ticker.bestAskPaise)}
        </Stat>
        <Stat label="Spread">{formatPaise(ticker.spreadPaise)}</Stat>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">Statistics are calculated from executed trades only.</p>
        {halted && <Badge tone="sell">Trading halted</Badge>}
      </div>
    </Card>
  );
}