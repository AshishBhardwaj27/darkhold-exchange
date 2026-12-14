import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Card } from '../components/ui/Card.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import ConnectionBadge from '../components/ui/ConnectionBadge.jsx';
import MarketList from '../components/trading/MarketList.jsx';
import MarketWorkspace from '../components/trading/MarketWorkspace.jsx';
import OrdersPanel from '../components/trading/OrdersPanel.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { getMarketSummaries } from '../api/markets.js';
import { getInstrument } from '../api/instruments.js';

function SelectedMarket({ instrumentId }) {
  const instrument = useAsync(() => getInstrument(instrumentId), []);
  if (instrument.loading && !instrument.data) {
    return <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading market…</Card>;
  }
  if (instrument.error && !instrument.data) return <ErrorState error={instrument.error} onRetry={instrument.reload} />;
  return <MarketWorkspace instrument={instrument.data} />;
}

/** The main trading dashboard: market list | depth chart, trades, order book and order form | my orders. */
export default function Dashboard() {
  const [params, setParams] = useSearchParams();
  const markets = useAsync(() => getMarketSummaries(), []);

  // Keep the list's prices fresh.
  useEffect(() => {
    const timer = setInterval(markets.reload, 20_000);
    return () => clearInterval(timer);
  }, [markets.reload]);

  const items = markets.data?.items ?? [];
  const requested = params.get('market');
  const selectedId = items.some((market) => market.instrumentId === requested) ? requested : items[0]?.instrumentId;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Trading dashboard</h1>
        <ConnectionBadge />
      </div>

      {!markets.data && markets.error ? (
        <ErrorState error={markets.error} onRetry={markets.reload} />
      ) : !markets.data ? (
        <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading markets…</Card>
      ) : items.length === 0 ? (
        <EmptyState
          title="No markets yet"
          description="Markets appear here once an administrator has listed them."
          action={<Link to="/marketplace" className="text-sm text-accent-hover hover:underline">Open the marketplace</Link>}
        />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <MarketList markets={markets} selectedId={selectedId} onSelect={(id) => setParams({ market: id }, { replace: true })} />
            <SelectedMarket key={selectedId} instrumentId={selectedId} />
          </div>
          <OrdersPanel />
        </>
      )}
    </div>
  );
}