import { useAsync } from '../hooks/useAsync.js';
import { getMarketSummaries } from '../api/markets.js';
import { Card } from './ui/Card.jsx';
import { Badge } from './ui/Badge.jsx';
import { Spinner } from './ui/Spinner.jsx';
import { EmptyState, ErrorState } from './ui/States.jsx';
import { formatPaise, formatChangeBps } from '../utils/money.js';

function Change({ bps }) {
  const tone = bps > 0 ? 'text-buy' : bps < 0 ? 'text-sell' : 'text-muted';
  return <span className={`font-mono tabular-nums ${tone}`}>{formatChangeBps(bps)}</span>;
}

/** A live table of markets, straight from the API. */
export default function MarketsPreview() {
  const { data, error, loading, reload } = useAsync(() => getMarketSummaries(), []);

  if (loading) {
    return (
      <Card className="flex items-center gap-3 text-sm text-muted">
        <Spinner /> Loading markets…
      </Card>
    );
  }
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (data.items.length === 0) {
    return <EmptyState title="No markets yet" description="Markets appear here once an admin has listed them." />;
  }

  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full min-w-[32rem] text-left text-sm">
        <thead className="border-b border-line text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="px-4 py-3 font-medium">Market</th>
            <th className="px-4 py-3 text-right font-medium">Last price</th>
            <th className="px-4 py-3 text-right font-medium">24h change</th>
            <th className="px-4 py-3 text-right font-medium">24h volume</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((market) => (
            <tr key={market.instrumentId} className="border-b border-line/60 last:border-0">
              <td className="px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{market.name}</span>
                  {market.isSeed && <Badge tone="warn">Demo</Badge>}
                  {market.status === 'HALTED' && <Badge tone="sell">Halted</Badge>}
                </div>
                <div className="font-mono text-xs text-muted">{market.code}</div>
              </td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">{formatPaise(market.lastPricePaise)}</td>
              <td className="px-4 py-3 text-right"><Change bps={market.change24hBps} /></td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">{market.volume24hUnits}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}