import { useState } from 'react';
import { Card } from '../../components/ui/Card.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { useAsync } from '../../hooks/useAsync.js';
import { getLedgerIntegrity, getVolume, getRejectionStats } from '../../api/admin.js';
import { formatPaise } from '../../utils/money.js';

function LedgerCheckCard() {
  const [state, setState] = useState({ status: 'idle', report: null, error: null });

  async function run() {
    setState({ status: 'running', report: null, error: null });
    try {
      setState({ status: 'done', report: await getLedgerIntegrity(), error: null });
    } catch (error) {
      setState({ status: 'failed', report: null, error });
    }
  }

  const { report } = state;
  return (
    <Card className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">Ledger integrity</h2>
          <p className="text-xs text-muted">Checks that every transaction balances and every wallet matches the ledger.</p>
        </div>
        <Button variant="secondary" loading={state.status === 'running'} onClick={run}>Run ledger check</Button>
      </div>

      {state.status === 'failed' && <p role="alert" className="text-sm text-sell">{state.error.message}</p>}
      {report && (
        <div className="space-y-3">
          {report.ok ? <Badge tone="buy">All checks passed</Badge> : <Badge tone="sell">Problems found</Badge>}
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-muted">Ledger transactions</dt><dd className="font-mono">{report.stats.ledgerTransactions}</dd></div>
            <div><dt className="text-xs text-muted">Wallets</dt><dd className="font-mono">{report.stats.wallets}</dd></div>
            <div><dt className="text-xs text-muted">Money held by users</dt><dd className="font-mono">{formatPaise(report.stats.userBalancesPaise)}</dd></div>
            <div><dt className="text-xs text-muted">Total debits</dt><dd className="font-mono">{formatPaise(report.stats.totalDebitsPaise)}</dd></div>
            <div><dt className="text-xs text-muted">Total credits</dt><dd className="font-mono">{formatPaise(report.stats.totalCreditsPaise)}</dd></div>
          </dl>
          {!report.ok && (
            <ul className="list-disc space-y-1 pl-5 text-sm text-sell">
              {report.problems.slice(0, 10).map((problem) => <li key={problem}>{problem}</li>)}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

function VolumeCard() {
  const { data, error, loading, reload } = useAsync(() => getVolume(), []);
  return (
    <Card className="space-y-3">
      <div>
        <h2 className="text-base font-medium">Trading volume</h2>
        <p className="text-xs text-muted">All time. Executed trades only; simulated trades are never counted.</p>
      </div>
      {!data && loading ? (
        <div className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading…</div>
      ) : !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : data.totals.trades === 0 ? (
        <p className="text-sm text-muted">No trades yet.</p>
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-3 text-sm">
            <div><dt className="text-xs text-muted">Trades</dt><dd className="font-mono text-lg">{data.totals.trades}</dd></div>
            <div><dt className="text-xs text-muted">Tickets</dt><dd className="font-mono text-lg">{data.totals.units}</dd></div>
            <div><dt className="text-xs text-muted">Value</dt><dd className="font-mono text-lg">{formatPaise(data.totals.valuePaise)}</dd></div>
          </dl>
          <table className="w-full text-sm">
            <thead className="text-xs uppercase tracking-wide text-muted">
              <tr><th className="py-1 text-left font-medium">Busiest markets</th><th className="py-1 text-right font-medium">Trades</th><th className="py-1 text-right font-medium">Value</th></tr>
            </thead>
            <tbody>
              {data.byInstrument.slice(0, 5).map((row) => (
                <tr key={row.instrumentId} className="border-t border-line/50">
                  <td className="py-1.5">{row.name ?? row.code}</td>
                  <td className="py-1.5 text-right font-mono">{row.trades}</td>
                  <td className="py-1.5 text-right font-mono">{formatPaise(row.valuePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Card>
  );
}

function RejectionsCard() {
  const { data, error, loading, reload } = useAsync(() => getRejectionStats(), []);
  return (
    <Card className="space-y-3">
      <div>
        <h2 className="text-base font-medium">Rejected orders</h2>
        <p className="text-xs text-muted">Orders the exchange refused, for example above the price collar or without enough funds.</p>
      </div>
      {!data && loading ? (
        <div className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading…</div>
      ) : !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : data.total === 0 ? (
        <p className="text-sm text-muted">No rejected orders.</p>
      ) : (
        <>
          <p className="text-sm">Total: <span className="font-mono">{data.total}</span></p>
          <ul className="space-y-1 text-sm">
            {data.byReason.map((row) => (
              <li key={row.reasonCode} className="flex justify-between border-t border-line/50 pt-1.5">
                <span className="font-mono text-xs">{row.reasonCode}</span>
                <span className="font-mono">{row.count}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

export default function AdminOverview() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="lg:col-span-2"><LedgerCheckCard /></div>
      <VolumeCard />
      <RejectionsCard />
    </div>
  );
}