import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '../components/ui/Card.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Select } from '../components/ui/Select.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { useCursorList } from '../hooks/useCursorList.js';
import { getPortfolio, listMyUnits } from '../api/portfolio.js';
import { formatPaise } from '../utils/money.js';

const UNIT_STATUS = {
  OWNED: { label: 'Yours', tone: 'buy' },
  LOCKED_ORDER: { label: 'Listed for sale', tone: 'accent' },
  LOCKED_AUCTION: { label: 'In an auction', tone: 'warn' },
};

function UnitsList({ filters }) {
  const list = useCursorList((cursor) =>
    listMyUnits({
      instrumentId: filters.instrumentId || undefined,
      status: filters.status || undefined,
      limit: 20,
      cursor: cursor ?? undefined,
    })
  );

  if (list.loading) return <div className="flex items-center gap-3 p-4 text-sm text-muted"><Spinner /> Loading tickets…</div>;
  if (list.error && list.items.length === 0) return <div className="p-4"><ErrorState error={list.error} onRetry={list.reload} /></div>;
  if (list.items.length === 0) return <div className="p-4"><EmptyState title="No tickets match" /></div>;

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[30rem] text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Serial number</th>
              <th className="px-4 py-2 font-medium">Market</th>
              <th className="px-4 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((unit) => (
              <tr key={unit.id} className="border-t border-line/50">
                <td className="px-4 py-2 font-mono text-xs">{unit.serialNumber}</td>
                <td className="px-4 py-2">{unit.instrument.name} {unit.isSeed && <Badge tone="warn">Demo</Badge>}</td>
                <td className="px-4 py-2"><Badge tone={UNIT_STATUS[unit.status].tone}>{UNIT_STATUS[unit.status].label}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.nextCursor && (
        <div className="border-t border-line p-3 text-center">
          <Button variant="secondary" loading={list.loadingMore} onClick={list.loadMore}>Load more</Button>
        </div>
      )}
    </div>
  );
}

export default function Portfolio() {
  const portfolio = useAsync(() => getPortfolio(), []);
  const [filters, setFilters] = useState({ instrumentId: '', status: '' });
  const update = (field) => (event) => setFilters((current) => ({ ...current, [field]: event.target.value }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Portfolio</h1>
        <p className="text-sm text-muted">The tickets and collectibles you own. Values are face values, not market prices.</p>
      </div>

      {!portfolio.data && portfolio.loading ? (
        <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading your portfolio…</Card>
      ) : !portfolio.data ? (
        <ErrorState error={portfolio.error} onRetry={portfolio.reload} />
      ) : portfolio.data.holdings.length === 0 ? (
        <EmptyState
          title="You do not own any tickets yet"
          description="Buy tickets in the marketplace and they will show up here."
          action={<Link to="/marketplace" className="text-sm text-accent-hover hover:underline">Browse the marketplace</Link>}
        />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Card className="space-y-1">
              <p className="text-sm text-muted">Tickets</p>
              <p className="font-mono text-2xl tabular-nums">{portfolio.data.totals.totalUnits}</p>
            </Card>
            <Card className="space-y-1">
              <p className="text-sm text-muted">Total face value</p>
              <p className="font-mono text-2xl tabular-nums">{formatPaise(portfolio.data.totals.faceValueTotalPaise)}</p>
            </Card>
          </div>

          <Card className="overflow-x-auto p-0">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="border-b border-line text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Market</th>
                  <th className="px-4 py-3 text-right font-medium">Available</th>
                  <th className="px-4 py-3 text-right font-medium">Listed</th>
                  <th className="px-4 py-3 text-right font-medium">Face value</th>
                  <th className="px-4 py-3 text-right font-medium">Max resale</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {portfolio.data.holdings.map((holding) => (
                  <tr key={holding.instrument.id} className="border-b border-line/50 last:border-0">
                    <td className="px-4 py-3">
                      <div className="font-medium">{holding.instrument.name}</div>
                      <div className="font-mono text-xs text-muted">{holding.instrument.code}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{holding.ownedUnits}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{holding.listedUnits}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatPaise(holding.faceValueTotalPaise)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatPaise(holding.instrument.maxResalePricePaise)}</td>
                    <td className="px-4 py-3 text-right">
                      <Link to={`/markets/${holding.instrument.id}`} className="text-accent-hover hover:underline">Trade</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card className="space-y-4 p-0">
            <div className="grid gap-4 border-b border-line p-4 sm:grid-cols-2">
              <Select
                label="Market"
                value={filters.instrumentId}
                onChange={update('instrumentId')}
                options={[{ value: '', label: 'All markets' }, ...portfolio.data.holdings.map((h) => ({ value: h.instrument.id, label: h.instrument.name }))]}
              />
              <Select
                label="Ticket status"
                value={filters.status}
                onChange={update('status')}
                options={[
                  { value: '', label: 'Any status' },
                  { value: 'OWNED', label: 'Yours (not listed)' },
                  { value: 'LOCKED_ORDER', label: 'Listed for sale' },
                ]}
              />
            </div>
            <UnitsList key={`${filters.instrumentId}|${filters.status}`} filters={filters} />
          </Card>
        </>
      )}
    </div>
  );
}