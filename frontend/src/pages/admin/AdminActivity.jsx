import { useState } from 'react';
import { Card } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Select } from '../../components/ui/Select.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { Segmented } from '../../components/ui/Segmented.jsx';
import { EmptyState, ErrorState } from '../../components/ui/States.jsx';
import { useCursorList } from '../../hooks/useCursorList.js';
import { listAuditLogs, listRejectedOrders } from '../../api/admin.js';
import { formatPaise } from '../../utils/money.js';
import { formatDateTime } from '../../utils/format.js';

const AUDIT_ACTIONS = [
  'WALLET_DEPOSIT', 'WALLET_WITHDRAWAL', 'UNITS_GRANTED', 'USER_STATUS_CHANGED', 'CATEGORY_CREATED', 'CATEGORY_UPDATED',
  'INSTRUMENT_CREATED', 'INSTRUMENT_UPDATED', 'MARKET_HALTED', 'MARKET_RESUMED', 'MARKET_AUTO_HALTED',
];
const REJECTION_REASONS = [
  'PRICE_ABOVE_COLLAR', 'PRICE_BELOW_MINIMUM', 'INVALID_PRICE_TICK', 'INSUFFICIENT_FUNDS', 'INSUFFICIENT_UNITS', 'UNITS_UNAVAILABLE', 'MARKET_HALTED',
];
const asOptions = (values, anyLabel) => [{ value: '', label: anyLabel }, ...values.map((v) => ({ value: v, label: v }))];
const shortId = (id) => (id ? `…${id.slice(-6)}` : 'system');

function Shell({ list, empty, children }) {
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

function AuditTable({ action }) {
  const list = useCursorList((cursor) => listAuditLogs({ action: action || undefined, limit: 20, cursor: cursor ?? undefined }));
  return (
    <Shell list={list} empty={<EmptyState title="No audit entries" />}>
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="px-4 py-2 font-medium">When</th>
            <th className="px-4 py-2 font-medium">Action</th>
            <th className="px-4 py-2 font-medium">Subject</th>
            <th className="px-4 py-2 font-medium">By</th>
            <th className="px-4 py-2 font-medium">Details</th>
          </tr>
        </thead>
        <tbody>
          {list.items.map((entry) => (
            <tr key={entry.id} className="border-t border-line/50 align-top">
              <td className="px-4 py-2 text-muted">{formatDateTime(entry.createdAt)}</td>
              <td className="px-4 py-2 font-mono text-xs">{entry.action}</td>
              <td className="px-4 py-2 text-xs text-muted">{entry.entityType} {shortId(entry.entityId)}</td>
              <td className="px-4 py-2 font-mono text-xs text-muted">{shortId(entry.actorId)}</td>
              <td className="px-4 py-2">
                {entry.meta ? (
                  <details>
                    <summary className="cursor-pointer text-xs text-accent-hover">View</summary>
                    <pre className="mt-1 max-w-xs overflow-x-auto whitespace-pre-wrap text-xs text-muted">{JSON.stringify(entry.meta, null, 2)}</pre>
                  </details>
                ) : <span className="text-xs text-muted">—</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Shell>
  );
}

function RejectedTable({ reasonCode }) {
  const list = useCursorList((cursor) => listRejectedOrders({ reasonCode: reasonCode || undefined, limit: 20, cursor: cursor ?? undefined }));
  return (
    <Shell list={list} empty={<EmptyState title="No rejected orders" />}>
      <table className="w-full min-w-[44rem] text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="px-4 py-2 font-medium">When</th>
            <th className="px-4 py-2 font-medium">Reason</th>
            <th className="px-4 py-2 font-medium">Order</th>
            <th className="px-4 py-2 font-medium">Message</th>
          </tr>
        </thead>
        <tbody>
          {list.items.map((row) => (
            <tr key={row.id} className="border-t border-line/50 align-top">
              <td className="px-4 py-2 text-muted">{formatDateTime(row.createdAt)}</td>
              <td className="px-4 py-2 font-mono text-xs">{row.reasonCode}</td>
              <td className="px-4 py-2 text-xs">
                {row.side} {row.type} {row.quantity ?? ''} {row.pricePaise ? `@ ${formatPaise(row.pricePaise)}` : ''}
              </td>
              <td className="px-4 py-2 text-xs text-muted">{row.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Shell>
  );
}

export default function AdminActivity() {
  const [tab, setTab] = useState('audit');
  const [action, setAction] = useState('');
  const [reason, setReason] = useState('');

  return (
    <Card className="p-0">
      <div className="grid gap-4 border-b border-line p-4 sm:grid-cols-2">
        <Segmented
          label="Activity type"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'audit', label: 'Audit log' },
            { value: 'rejected', label: 'Rejected orders' },
          ]}
        />
        {tab === 'audit' ? (
          <Select label="Action" value={action} onChange={(e) => setAction(e.target.value)} options={asOptions(AUDIT_ACTIONS, 'All actions')} />
        ) : (
          <Select label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} options={asOptions(REJECTION_REASONS, 'All reasons')} />
        )}
      </div>
      {tab === 'audit' ? <AuditTable key={`a:${action}`} action={action} /> : <RejectedTable key={`r:${reason}`} reasonCode={reason} />}
    </Card>
  );
}