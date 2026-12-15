import { useState } from 'react';
import { Card } from '../ui/Card.jsx';
import { Segmented } from '../ui/Segmented.jsx';
import OrdersTable from './OrdersTable.jsx';

/** My open orders and order history. Pass an instrumentId to show only one market. */
export default function OrdersPanel({ instrumentId = null }) {
  const [tab, setTab] = useState('open');
  return (
    <Card className="p-0">
      <div className="border-b border-line px-4 py-3">
        <div className="max-w-xs">
          <Segmented
            label="Orders"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'open', label: 'Open orders' },
              { value: 'history', label: 'Order history' },
            ]}
          />
        </div>
      </div>
      <OrdersTable key={`${tab}:${instrumentId}`} view={tab} instrumentId={instrumentId} showMarket={!instrumentId} />
    </Card>
  );
}