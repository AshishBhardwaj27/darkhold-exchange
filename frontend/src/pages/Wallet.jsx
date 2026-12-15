import { Link } from 'react-router-dom';
import { Card } from '../components/ui/Card.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { ErrorState } from '../components/ui/States.jsx';
import AmountCard from '../components/wallet/AmountCard.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { useDebouncedCallback } from '../hooks/useDebounce.js';
import { useSocketEvent } from '../context/SocketContext.jsx';
import { getWallet, listTransactions } from '../api/wallet.js';
import { formatPaise } from '../utils/money.js';
import { formatDateTime } from '../utils/format.js';
import { LEDGER_TYPE_LABEL } from './Transactions.jsx';

function Balance({ label, hint, value, big = false }) {
  return (
    <Card className="space-y-1">
      <p className="text-sm text-muted">{label}</p>
      <p className={`font-mono tabular-nums ${big ? 'text-3xl' : 'text-2xl'}`}>{formatPaise(value)}</p>
      <p className="text-xs text-muted">{hint}</p>
    </Card>
  );
}

export default function Wallet() {
  const wallet = useAsync(() => getWallet(), []);
  const recent = useAsync(() => listTransactions({ limit: 5 }), []);

  const refresh = () => {
    wallet.reload();
    recent.reload();
  };
  // Fills and cancellations move money between "available" and "locked", so refresh when one happens.
  const onOrderUpdate = useDebouncedCallback(refresh, 300);
  useSocketEvent('order:update', onOrderUpdate);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Wallet</h1>
        <p className="text-sm text-muted">Your balance on the exchange. Money here is simulated.</p>
      </div>

      {!wallet.data && wallet.loading ? (
        <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading your wallet…</Card>
      ) : !wallet.data ? (
        <ErrorState error={wallet.error} onRetry={wallet.reload} />
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          <Balance label="Available" hint="Free to spend or withdraw" value={wallet.data.availablePaise} big />
          <Balance label="Locked" hint="Reserved by your open buy orders" value={wallet.data.lockedPaise} />
          <Balance label="Total" hint="Available plus locked" value={wallet.data.totalPaise} />
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <AmountCard kind="deposit" ready={Boolean(wallet.data)} availablePaise={wallet.data?.availablePaise ?? 0} onDone={refresh} />
        <AmountCard kind="withdraw" ready={Boolean(wallet.data)} availablePaise={wallet.data?.availablePaise ?? 0} onDone={refresh} />
      </div>

      <Card className="space-y-3 p-0">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-medium">Recent activity</h2>
          <Link to="/transactions" className="text-sm text-accent-hover hover:underline">See all</Link>
        </div>
        {!recent.data && recent.loading ? (
          <p className="px-4 pb-4 text-sm text-muted">Loading…</p>
        ) : !recent.data ? (
          <p className="px-4 pb-4 text-sm text-muted">Could not load your activity.</p>
        ) : recent.data.items.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted">No activity yet. Add some money to get started.</p>
        ) : (
          <ul className="divide-y divide-line/50">
            {recent.data.items.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between px-4 py-2 text-sm">
                <span>
                  {LEDGER_TYPE_LABEL[entry.type] ?? entry.type}
                  <span className="ml-2 text-xs text-muted">{formatDateTime(entry.createdAt)}</span>
                </span>
                <span className={`font-mono tabular-nums ${entry.deltaPaise > 0 ? 'text-buy' : 'text-sell'}`}>
                  {entry.deltaPaise > 0 ? '+' : ''}{formatPaise(entry.deltaPaise)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}