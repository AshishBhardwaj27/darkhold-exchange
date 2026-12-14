import { Card } from '../ui/Card.jsx';
import { Badge } from '../ui/Badge.jsx';
import { formatPaise } from '../../utils/money.js';
import { formatTime } from '../../utils/format.js';

export default function RecentTrades({ trades }) {
  return (
    <Card className="p-0">
      <h3 className="border-b border-line px-4 py-3 text-sm font-medium">Recent trades</h3>
      {trades.length === 0 ? (
        <p className="p-4 text-sm text-muted">No trades yet. The first one will appear here.</p>
      ) : (
        <div className="max-h-64 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2 text-left font-medium">Price</th>
                <th className="px-4 py-2 text-right font-medium">Qty</th>
                <th className="px-4 py-2 text-right font-medium">Time</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {trades.map((trade) => (
                <tr key={trade.sequence} className="border-t border-line/50">
                  <td className={`px-4 py-1.5 ${trade.takerSide === 'BUY' ? 'text-buy' : 'text-sell'}`}>
                    {formatPaise(trade.pricePaise)}
                    {trade.source === 'SIMULATED' && <span className="ml-2 align-middle"><Badge tone="warn">SIM</Badge></span>}
                  </td>
                  <td className="px-4 py-1.5 text-right">{trade.quantity}</td>
                  <td className="px-4 py-1.5 text-right text-muted">{formatTime(trade.executedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
