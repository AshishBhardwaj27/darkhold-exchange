import { Link, useParams } from 'react-router-dom';
import { Card } from '../components/ui/Card.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { ErrorState } from '../components/ui/States.jsx';
import ConnectionBadge from '../components/ui/ConnectionBadge.jsx';
import MarketWorkspace from '../components/trading/MarketWorkspace.jsx';
import OrdersPanel from '../components/trading/OrdersPanel.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { getInstrument } from '../api/instruments.js';
import { formatPaise, formatMultiplier } from '../utils/money.js';

function Fact({ label, children }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-mono text-sm tabular-nums">{children}</dd>
    </div>
  );
}

function MarketPageContent({ id }) {
  const instrument = useAsync(() => getInstrument(id), []);

  if (instrument.loading && !instrument.data) {
    return <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading market…</Card>;
  }
  if (instrument.error && !instrument.data) {
    return (
      <div className="space-y-3">
        <ErrorState error={instrument.error} onRetry={instrument.reload} />
        <Link to="/marketplace" className="text-sm text-accent-hover hover:underline">Back to the marketplace</Link>
      </div>
    );
  }

  const m = instrument.data;
  return (
    <div className="space-y-4">
      <Link to="/marketplace" className="text-sm text-muted hover:text-ink">← Marketplace</Link>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold">{m.name}</h1>
              <Badge tone="accent">{m.category.name}</Badge>
              {m.isSeed && <Badge tone="warn">Demo</Badge>}
              {m.status === 'HALTED' && <Badge tone="sell">Halted</Badge>}
            </div>
            <p className="font-mono text-xs text-muted">{m.code}</p>
          </div>
          <ConnectionBadge />
        </div>
        {m.description && <p className="text-sm text-muted">{m.description}</p>}
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Fact label="Face value">{formatPaise(m.faceValuePaise)}</Fact>
          <Fact label={`Max resale (${formatMultiplier(m.pricing.multiplierBps)})`}>{formatPaise(m.pricing.maxResalePricePaise)}</Fact>
          <Fact label="Price step">{formatPaise(m.tickSizePaise)}</Fact>
          <Fact label="Tickets (listed / total)">{m.supply.listedUnits} / {m.supply.totalUnits}</Fact>
        </dl>
        <p className="text-xs text-muted">
          Resale is capped at a fixed multiple of face value ({m.pricing.multiplierSource === 'INSTRUMENT' ? 'set for this item' : 'set for its category'}).
          The server rejects any order above the cap.
        </p>
      </Card>

      <MarketWorkspace instrument={m} showHeader={false} />
      <OrdersPanel instrumentId={m.id} />
    </div>
  );
}

export default function MarketPage() {
  const { id } = useParams();
  return <MarketPageContent key={id} id={id} />; // a different id starts everything fresh
}