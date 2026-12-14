import { Link } from 'react-router-dom';
import { Card } from '../ui/Card.jsx';
import { Badge } from '../ui/Badge.jsx';
import { formatPaise, formatChangeBps, formatMultiplier } from '../../utils/money.js';

function Fact({ label, children }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-mono text-sm tabular-nums">{children}</dd>
    </div>
  );
}

export default function InstrumentCard({ instrument, summary }) {
  const { pricing, supply } = instrument;
  const change = summary?.change24hBps ?? null;
  const tone = change > 0 ? 'text-buy' : change < 0 ? 'text-sell' : 'text-muted';

  return (
    <Link to={`/markets/${instrument.id}`} className="block rounded-xl">
      <Card className="h-full space-y-3 transition hover:border-accent/60 hover:shadow-glow">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-medium">{instrument.name}</h3>
            <p className="font-mono text-xs text-muted">{instrument.code}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-1">
            <Badge tone="accent">{instrument.category.name}</Badge>
            {instrument.isSeed && <Badge tone="warn">Demo</Badge>}
            {instrument.status === 'HALTED' && <Badge tone="sell">Halted</Badge>}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          <Fact label="Face value">{formatPaise(instrument.faceValuePaise)}</Fact>
          <Fact label={`Max resale (${formatMultiplier(pricing.multiplierBps)})`}>{formatPaise(pricing.maxResalePricePaise)}</Fact>
          <Fact label="Last price">{formatPaise(summary?.lastPricePaise)}</Fact>
          <Fact label="24h change"><span className={tone}>{formatChangeBps(change)}</span></Fact>
        </dl>
        <p className="text-xs text-muted">{supply.listedUnits} of {supply.totalUnits} tickets currently listed</p>
      </Card>
    </Link>
  );
}