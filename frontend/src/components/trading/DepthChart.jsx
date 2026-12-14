import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { Card } from '../ui/Card.jsx';
import { buildDepthSeries } from '../../utils/depth.js';
import { formatPaise } from '../../utils/money.js';

const rupees = (paise) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`; // axis labels only

function DepthTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  const side = point.bid !== null ? 'Bids' : 'Offers';
  return (
    <div className="rounded-lg border border-line bg-raised px-3 py-2 text-xs shadow-lg">
      <p className="font-mono">{formatPaise(point.price)}</p>
      <p className="text-muted">{side}: {point.bid ?? point.ask} tickets at this price or better</p>
    </div>
  );
}

/** Cumulative quantity at each price: bids in green on the left, offers in red on the right. */
export default function DepthChart({ ladder }) {
  const data = buildDepthSeries(ladder);

  return (
    <Card className="space-y-2">
      <h3 className="text-sm font-medium">Market depth</h3>
      {data.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted">The chart appears once there are orders in the book.</p>
      ) : (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="#2a2a3b" strokeDasharray="3 3" />
              <XAxis
                dataKey="price"
                type="number"
                domain={[(min) => Math.floor(min * 0.98), (max) => Math.ceil(max * 1.02)]}
                tickFormatter={rupees}
                stroke="#9494ab"
                fontSize={11}
              />
              <YAxis stroke="#9494ab" fontSize={11} allowDecimals={false} width={36} />
              <Tooltip content={<DepthTooltip />} />
              <Area type="step" dataKey="bid" stroke="#22c55e" fill="#22c55e" fillOpacity={0.2} isAnimationActive={false} connectNulls={false} />
              <Area type="step" dataKey="ask" stroke="#ef4444" fill="#ef4444" fillOpacity={0.2} isAnimationActive={false} connectNulls={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}