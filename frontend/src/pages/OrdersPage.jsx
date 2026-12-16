import { useState } from 'react';
import { Card } from '../components/ui/Card.jsx';
import { Select } from '../components/ui/Select.jsx';
import OrdersTable from '../components/trading/OrdersTable.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { getMarketSummaries } from '../api/markets.js';

export default function OrdersPage() {
  const markets = useAsync(() => getMarketSummaries(), []);
  const [filters, setFilters] = useState({ view: 'all', status: '', side: '', instrumentId: '' });
  const update = (field) => (event) => setFilters((current) => ({ ...current, [field]: event.target.value }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Orders</h1>
        <p className="text-sm text-muted">All the orders you have placed, newest first.</p>
      </div>

      <Card className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Select
          label="Show"
          value={filters.view}
          onChange={update('view')}
          options={[
            { value: 'all', label: 'All orders' },
            { value: 'open', label: 'Open orders' },
            { value: 'history', label: 'Finished orders' },
          ]}
        />
        <Select
          label="Status"
          value={filters.status}
          onChange={update('status')}
          options={[
            { value: '', label: 'Any status' },
            { value: 'OPEN', label: 'Open' },
            { value: 'PARTIALLY_FILLED', label: 'Partly filled' },
            { value: 'FILLED', label: 'Filled' },
            { value: 'CANCELLED', label: 'Cancelled' },
          ]}
        />
        <Select
          label="Side"
          value={filters.side}
          onChange={update('side')}
          options={[
            { value: '', label: 'Buy and sell' },
            { value: 'BUY', label: 'Buy' },
            { value: 'SELL', label: 'Sell' },
          ]}
        />
        <Select
          label="Market"
          value={filters.instrumentId}
          onChange={update('instrumentId')}
          options={[
            { value: '', label: 'All markets' },
            ...(markets.data?.items ?? []).map((m) => ({ value: m.instrumentId, label: m.name })),
          ]}
        />
      </Card>

      <Card className="p-0">
        <OrdersTable
          key={JSON.stringify(filters)}
          view={filters.view}
          status={filters.status}
          side={filters.side}
          instrumentId={filters.instrumentId || null}
          showMarket={!filters.instrumentId}
        />
      </Card>
    </div>
  );
}