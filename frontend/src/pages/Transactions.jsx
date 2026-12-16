import { useState } from 'react';
import { Card } from '../components/ui/Card.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { Segmented } from '../components/ui/Segmented.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { useCursorList } from '../hooks/useCursorList.js';
import { listTransactions } from '../api/wallet.js';
import { listMyTrades } from '../api/trades.js';
import { formatPaise } from '../utils/money.js';
import { formatDateTime } from '../utils/format.js';

export const LEDGER_TYPE_LABEL = {
  DEPOSIT: 'Deposit',
  WITHDRAWAL: 'Withdrawal',
  RESERVE: 'Reserved for an order',
  RELEASE: 'Released from an order',
  TRADE_SETTLEMENT: 'Trade settlement',
};
const BUCKET_LABEL = { AVAILABLE: 'Available', LOCKED: 'Locked for orders' };

function TableShell({ list, empty, children }) {
  if (list.loading) return <div className="flex items-center gap-3 p-4 text-sm text-muted"><Spinner /> Loading…</div>;
  if (list.error && list.items.length === 0) return <div className="p-4"><ErrorState error={list.error} onRetry={list.reload} /></div>;
  if (list.items.length === 0) return <div className="p-4">{empty}</div>;
  return (
    <div>
      <div className="overflow-x-auto">{children}</div>
      {list.nextCursor && (
        <div className="border-t border-line p-3 text-center">
          <Button variant="secondary" loading={list.loadingMore} onClick={list.loadMore}>Load more</Button>
        </div>
      )}
    </div>
  );
}

function LedgerTable() {
  const list = useCursorList((cursor) => listTransactions({ limit: 20, cursor: cursor ?? undefined }));
  return (
    <TableShell list={list} empty={<EmptyState title="No wallet activity yet" description="Deposits, withdrawals and trade payments appear here." />}>
      <table className="w-full min-w-[34rem] text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="px-4 py-2 font-medium">Date</th>
            <th className="px-4 py-2 font-medium">What happened</th>
            <th className="px-4 py-2 font-medium">Balance</th>
            <th className="px-4 py-2 text-right font-medium">Change</th>
          </tr>
        </thead>
        <tbody>
          {list.items.map((entry) => (
            <tr key={entry.id} className="border-t border-line/50">
              <td className="px-4 py-2 text-muted">{formatDateTime(entry.createdAt)}</td>
              <td className="px-4 py-2">{LEDGER_TYPE_LABEL[entry.type] ?? entry.type}</td>
              <td className="px-4 py-2 text-muted">{BUCKET_LABEL[entry.bucket]}</td>
              <td className={`px-4 py-2 text-right font-mono tabular-nums ${entry.deltaPaise > 0 ? 'text-buy' : 'text-sell'}`}>
                {entry.deltaPaise > 0 ? '+' : ''}{formatPaise(entry.deltaPaise)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableShell>
  );
}

function TradesTable() {
  const list = useCursorList((cursor) => listMyTrades({ limit: 20, cursor: cursor ?? undefined }));
  return (
    <TableShell list={list} empty={<EmptyState title="No trades yet" description="Tickets you buy or sell appear here." />}>
      <table className="w-full min-w-[38rem] text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="px-4 py-2 font-medium">Date</th>
            <th className="px-4 py-2 font-medium">Market</th>
            <th className="px-4 py-2 font-medium">You</th>
            <th className="px-4 py-2 text-right font-medium">Qty</th>
            <th className="px-4 py-2 text-right font-medium">Price</th>
            <th className="px-4 py-2 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody>
          {list.items.map((trade) => (
            <tr key={trade.id} className="border-t border-line/50">
              <td className="px-4 py-2 text-muted">{formatDateTime(trade.executedAt)}</td>
              <td className="px-4 py-2 font-mono text-xs">{trade.instrument?.code}</td>
              <td className="px-4 py-2">
                <span className={trade.side === 'BUY' ? 'text-buy' : 'text-sell'}>{trade.side === 'BUY' ? 'Bought' : 'Sold'}</span>
                <span className="ml-2 text-xs text-muted">{trade.role === 'TAKER' ? 'Taker' : 'Maker'}</span>
                {trade.source === 'SIMULATED' && <span className="ml-2"><Badge tone="warn">SIM</Badge></span>}
              </td>
              <td className="px-4 py-2 text-right font-mono tabular-nums">{trade.quantity}</td>
              <td className="px-4 py-2 text-right font-mono tabular-nums">{formatPaise(trade.pricePaise)}</td>
              <td className="px-4 py-2 text-right font-mono tabular-nums">{formatPaise(trade.totalPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableShell>
  );
}

export default function Transactions() {
  const [tab, setTab] = useState('wallet');
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Transactions</h1>
        <p className="text-sm text-muted">
          Every movement of money, and every ticket you bought or sold. Moving money between Available and Locked shows as two lines.
        </p>
      </div>
      <Card className="p-0">
        <div className="border-b border-line px-4 py-3">
          <div className="max-w-sm">
            <Segmented
              label="Transaction type"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'wallet', label: 'Wallet transactions' },
                { value: 'trades', label: 'Trades' },
              ]}
            />
          </div>
        </div>
        {tab === 'wallet' ? <LedgerTable key="wallet" /> : <TradesTable key="trades" />}
      </Card>
    </div>
  );
}