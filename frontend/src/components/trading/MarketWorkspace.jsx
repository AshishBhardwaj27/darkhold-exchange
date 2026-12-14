import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '../ui/Card.jsx';
import { Badge } from '../ui/Badge.jsx';
import { ErrorState } from '../ui/States.jsx';
import ConnectionBadge from '../ui/ConnectionBadge.jsx';
import TickerBar from './TickerBar.jsx';
import DepthChart from './DepthChart.jsx';
import RecentTrades from './RecentTrades.jsx';
import OrderBook from './OrderBook.jsx';
import OrderForm from './OrderForm.jsx';
import { useMarketFeed } from '../../hooks/useMarketFeed.js';
import { useTradingAccount } from '../../hooks/useTradingAccount.js';

/** The centre and right of the trading terminal for ONE market: stats, depth chart, trades, book and order form. */
export default function MarketWorkspace({ instrument, showHeader = true }) {
  const feed = useMarketFeed(instrument.id);
  const account = useTradingAccount(instrument.id);
  const [picked, setPicked] = useState(null);

  const status = feed.status ?? instrument.status;

  return (
    <div className="space-y-4">
      {showHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Link to={`/markets/${instrument.id}`} className="text-lg font-semibold hover:text-accent-hover">{instrument.name}</Link>
            {instrument.isSeed && <Badge tone="warn">Demo</Badge>}
          </div>
          <ConnectionBadge />
        </div>
      )}

      <TickerBar ticker={feed.ticker} halted={status === 'HALTED'} />

      {feed.phase === 'error' && !feed.ladder ? (
        <ErrorState error={feed.error} onRetry={feed.retry} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="space-y-4">
            <DepthChart ladder={feed.ladder} />
            <RecentTrades trades={feed.trades} />
          </div>
          <div className="space-y-4">
            <OrderBook
              ladder={feed.ladder}
              loading={feed.phase === 'loading'}
              onPickPrice={(price) => setPicked({ price, at: Date.now() })}
            />
            <OrderForm
              instrument={instrument}
              account={account}
              marketStatus={status}
              pickedPrice={picked}
              onPlaced={account.reload}
            />
          </div>
        </div>
      )}

      {feed.phase === 'ready' && feed.error && (
        <Card className="border-warn/40 text-sm text-warn">Live updates had a problem: {feed.error.message}</Card>
      )}
    </div>
  );
}