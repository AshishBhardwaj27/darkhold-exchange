import { useState } from 'react';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { Spinner } from '../ui/Spinner.jsx';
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
const ACTIVE = new Set(['OPEN', 'PARTIALLY_FILLED']);
const PRICE_HEADER = { open: 'Price', history: 'Avg fill', all: 'Price / avg fill' };

// Orders still waiting show their limit price; finished ones show what they actually traded at.
function priceOf(order) {
  if (ACTIVE.has(order.status)) return order.type === 'MARKET' ? 'Market' : formatPaise(order.pricePaise);
  return formatPaise(averagePricePaise(order.filledValuePaise, order.filledQuantity));
}

/**
 * My orders, page by page. view: 'open' | 'history' | 'all'. To change the filters, give this a new `key`.
 * Open orders can be cancelled (after a confirmation).
 */
export default function OrdersTable({ view = 'all', status, side, instrumentId = null, showMarket = true }) {
  const toast = useToast();
  const list = useCursorList((cursor) =>
    listOrders({
      view,
      status: status || undefined,
      side: side || undefined,
      instrumentId: instrumentId ?? undefined,
      limit: 20,
      cursor: cursor ?? undefined,
    })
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
          description={view === 'open' ? 'Orders waiting in the order book appear here.' : 'Your orders appear here once you place them.'}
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
              {showMarket && <th className="px-4 py-2 font-medium">Market</th>}
              <th className="px-4 py-2 font-medium">Side</th>
              <th className="px-4 py-2 font-medium">Type</th>
              <th className="px-4 py-2 text-right font-medium">{PRICE_HEADER[view]}</th>
              <th className="px-4 py-2 text-right font-medium">Filled</th>
              <th className="px-4 py-2 font-medium">Status</th>
              {view !== 'history' && <th className="px-4 py-2" />}
            </tr>
          </thead>
          <tbody>
            {list.items.map((order) => (
              <tr key={order.id} className="border-t border-line/50">
                <td className="px-4 py-2 text-muted">{formatDateTime(order.createdAt)}</td>
                {showMarket && <td className="px-4 py-2 font-mono text-xs">{order.instrument?.code}</td>}
                <td className={`px-4 py-2 font-medium ${order.side === 'BUY' ? 'text-buy' : 'text-sell'}`}>{order.side === 'BUY' ? 'Buy' : 'Sell'}</td>
                <td className="px-4 py-2 text-muted">{order.type === 'LIMIT' ? 'Limit' : 'Market'}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{priceOf(order)}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{order.filledQuantity}/{order.quantity}</td>
                <td className="px-4 py-2"><Badge tone={STATUS_TONE[order.status]}>{STATUS_LABEL[order.status]}</Badge></td>
                {view !== 'history' && (
                  <td className="px-4 py-2 text-right">
                    {ACTIVE.has(order.status) && <Button variant="ghost" onClick={() => setTarget(order)}>Cancel</Button>}
                  </td>
                )}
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