import { useState } from 'react';
import { Card } from '../ui/Card.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { Spinner } from '../ui/Spinner.jsx';
import { Segmented } from '../ui/Segmented.jsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.jsx';
import { EmptyState, ErrorState } from '../ui/States.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useSocketEvent } from '../../context/SocketContext.jsx';
import { useCursorList } from '../../hooks/useCursorList.js';
import { useDebouncedCallback } from '../../hooks/useDebounce.js';
import { listOrders, cancelOrder } from '../../api/orders.js';
import { formatPaise, averagePricePaise } from '../../utils/money.js';
import { formatDateTime } from '../../utils/format.js';

const STATUS_TONE = { OPEN: 'accent', PARTIALLY_FILLED: 'warn', FILLED: 'buy', CANCELLED: 'neutral', ACCEPTED: 'neutral' };
const STATUS_LABEL = { OPEN: 'Open', PARTIALLY_FILLED: 'Partly filled', FILLED: 'Filled', CANCELLED: 'Cancelled', ACCEPTED: 'Processing' };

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
      <OrdersTable key={`${tab}:${instrumentId}`} view={tab} instrumentId={instrumentId} />
    </Card>
  );
}

function OrdersTable({ view, instrumentId }) {
  const toast = useToast();
  const list = useCursorList((cursor) =>
    listOrders({ view, instrumentId: instrumentId ?? undefined, limit: 20, cursor: cursor ?? undefined })
  );
  const refresh = useDebouncedCallback(list.reload, 300);
  useSocketEvent('order:update', refresh);

  const [target, setTarget] = useState(null); // the order we are asking to cancel
  const [cancelling, setCancelling] = useState(false);

  async function onCancel() {
    setCancelling(true);
    try {
      await cancelOrder(target.id);
      toast.success('Order cancelled. Any unused funds or tickets were released.');
      list.reload();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setCancelling(false);
      setTarget(null);
    }
  }

  if (list.loading) return <div className="flex items-center gap-3 p-4 text-sm text-muted"><Spinner /> Loading orders…</div>;
  if (list.error && list.items.length === 0) return <div className="p-4"><ErrorState error={list.error} onRetry={list.reload} /></div>;
  if (list.items.length === 0) {
    return (
      <div className="p-4">
        <EmptyState
          title={view === 'open' ? 'No open orders' : 'No orders yet'}
          description={view === 'open' ? 'Orders waiting in the order book appear here.' : 'Your finished orders appear here.'}
        />
      </div>
    );
  }

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Placed</th>
              {!instrumentId && <th className="px-4 py-2 font-medium">Market</th>}
              <th className="px-4 py-2 font-medium">Side</th>
              <th className="px-4 py-2 font-medium">Type</th>
              <th className="px-4 py-2 text-right font-medium">{view === 'open' ? 'Price' : 'Avg fill'}</th>
              <th className="px-4 py-2 text-right font-medium">Filled</th>
              <th className="px-4 py-2 font-medium">Status</th>
              {view === 'open' && <th className="px-4 py-2" />}
            </tr>
          </thead>
          <tbody>
            {list.items.map((order) => {
              const price =
                view === 'open'
                  ? order.type === 'MARKET' ? 'Market' : formatPaise(order.pricePaise)
                  : formatPaise(averagePricePaise(order.filledValuePaise, order.filledQuantity));
              return (
                <tr key={order.id} className="border-t border-line/50">
                  <td className="px-4 py-2 text-muted">{formatDateTime(order.createdAt)}</td>
                  {!instrumentId && <td className="px-4 py-2 font-mono text-xs">{order.instrument?.code}</td>}
                  <td className={`px-4 py-2 font-medium ${order.side === 'BUY' ? 'text-buy' : 'text-sell'}`}>{order.side === 'BUY' ? 'Buy' : 'Sell'}</td>
                  <td className="px-4 py-2 text-muted">{order.type === 'LIMIT' ? 'Limit' : 'Market'}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{price}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{order.filledQuantity}/{order.quantity}</td>
                  <td className="px-4 py-2"><Badge tone={STATUS_TONE[order.status]}>{STATUS_LABEL[order.status]}</Badge></td>
                  {view === 'open' && (
                    <td className="px-4 py-2 text-right">
                      <Button variant="ghost" onClick={() => setTarget(order)}>Cancel</Button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {list.nextCursor && (
        <div className="border-t border-line p-3 text-center">
          <Button variant="secondary" loading={list.loadingMore} onClick={list.loadMore}>Load more</Button>
        </div>
      )}

      <ConfirmDialog
        open={target !== null}
        title="Cancel this order?"
        confirmLabel="Yes, cancel order"
        cancelLabel="Keep order"
        tone="danger"
        loading={cancelling}
        onConfirm={onCancel}
        onCancel={() => setTarget(null)}
      >
        Any funds or tickets held by the unfilled part of the order are released straight away.
      </ConfirmDialog>
    </div>
  );
}