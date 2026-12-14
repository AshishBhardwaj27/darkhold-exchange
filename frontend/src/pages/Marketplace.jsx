import { useMemo, useState } from 'react';
import { Card } from '../components/ui/Card.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Select } from '../components/ui/Select.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import InstrumentCard from '../components/trading/InstrumentCard.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { useCursorList } from '../hooks/useCursorList.js';
import { useDebouncedValue } from '../hooks/useDebounce.js';
import { listCategories, listInstruments } from '../api/instruments.js';
import { getMarketSummaries } from '../api/markets.js';

// Remounted (via `key`) whenever the filters change, so it starts again from page one.
function InstrumentGrid({ filters, summariesById }) {
  const list = useCursorList((cursor) =>
    listInstruments({
      q: filters.q || undefined,
      category: filters.category || undefined,
      status: filters.status || undefined,
      limit: 12,
      cursor: cursor ?? undefined,
    })
  );

  if (list.loading) return <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading markets…</Card>;
  if (list.error && list.items.length === 0) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (list.items.length === 0) {
    return <EmptyState title="No markets match your filters" description="Try a different search, or clear the filters." />;
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {list.items.map((instrument) => (
          <InstrumentCard key={instrument.id} instrument={instrument} summary={summariesById.get(instrument.id)} />
        ))}
      </div>
      {list.nextCursor && (
        <div className="text-center">
          <Button variant="secondary" loading={list.loadingMore} onClick={list.loadMore}>Load more</Button>
        </div>
      )}
    </div>
  );
}

export default function Marketplace() {
  const categories = useAsync(() => listCategories(), []);
  const summaries = useAsync(() => getMarketSummaries(), []);
  const [filters, setFilters] = useState({ q: '', category: '', status: '' });
  const debouncedQuery = useDebouncedValue(filters.q, 300);

  const applied = { q: debouncedQuery.trim(), category: filters.category, status: filters.status };
  const summariesById = useMemo(
    () => new Map((summaries.data?.items ?? []).map((summary) => [summary.instrumentId, summary])),
    [summaries.data]
  );
  const update = (field) => (event) => setFilters((current) => ({ ...current, [field]: event.target.value }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Marketplace</h1>
        <p className="text-sm text-muted">Browse festival passes, event tickets and collectibles. Every item has a maximum resale price.</p>
      </div>

      <Card className="grid gap-4 sm:grid-cols-[1fr_12rem_10rem_auto] sm:items-end">
        <div className="space-y-1.5">
          <label htmlFor="market-search" className="block text-xs font-medium text-muted">Search</label>
          <input
            id="market-search"
            type="search"
            placeholder="Name or code…"
            value={filters.q}
            onChange={update('q')}
            className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm placeholder:text-muted/60 focus:border-accent focus:outline-none"
          />
        </div>
        <Select
          label="Category"
          value={filters.category}
          onChange={update('category')}
          options={[{ value: '', label: 'All categories' }, ...(categories.data ?? []).map((c) => ({ value: c.slug, label: c.name }))]}
        />
        <Select
          label="Status"
          value={filters.status}
          onChange={update('status')}
          options={[
            { value: '', label: 'Any status' },
            { value: 'ACTIVE', label: 'Trading' },
            { value: 'HALTED', label: 'Halted' },
          ]}
        />
        <Button variant="ghost" onClick={() => setFilters({ q: '', category: '', status: '' })}>Clear</Button>
      </Card>

      <InstrumentGrid key={`${applied.q}|${applied.category}|${applied.status}`} filters={applied} summariesById={summariesById} />
    </div>
  );
}