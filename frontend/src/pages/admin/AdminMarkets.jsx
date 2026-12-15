import { useState } from 'react';
import { Card } from '../../components/ui/Card.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.jsx';
import { EmptyState, ErrorState } from '../../components/ui/States.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAsync } from '../../hooks/useAsync.js';
import { useCursorList } from '../../hooks/useCursorList.js';
import { listCategories, listInstruments } from '../../api/instruments.js';
import { haltMarket, resumeMarket } from '../../api/admin.js';
import { formatPaise, formatMultiplier } from '../../utils/money.js';
import { CategoryDialog, InstrumentDialog, GrantUnitsDialog, ConsistencyDialog } from './AdminDialogs.jsx';

function InstrumentsSection({ onOpenDialog }) {
  const toast = useToast();
  const list = useCursorList((cursor) => listInstruments({ limit: 20, cursor: cursor ?? undefined }));
  const [toggle, setToggle] = useState(null); // the market being halted or resumed
  const [busy, setBusy] = useState(false);

  async function confirmToggle() {
    setBusy(true);
    const halting = toggle.status === 'ACTIVE';
    try {
      if (halting) await haltMarket(toggle.id);
      else await resumeMarket(toggle.id);
      toast.success(halting ? 'Trading halted' : 'Trading resumed');
      list.reload();
    } catch (error) {
      const firstProblem = error.details?.problems?.[0];
      toast.error(firstProblem ? `${error.message}: ${firstProblem}` : error.message);
    } finally {
      setBusy(false);
      setToggle(null);
    }
  }

  if (list.loading) return <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading markets…</Card>;
  if (list.error && list.items.length === 0) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (list.items.length === 0) return <EmptyState title="No markets yet" description="Create the first market to start trading." />;

  return (
    <Card className="p-0">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[52rem] text-left text-sm">
          <thead className="border-b border-line text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Market</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 text-right font-medium">Face value</th>
              <th className="px-4 py-3 text-right font-medium">Max resale</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 text-right font-medium">Listed / total</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {list.items.map((market) => (
              <tr key={market.id} className="border-b border-line/50 last:border-0">
                <td className="px-4 py-3">
                  <div className="font-medium">{market.name} {market.isSeed && <Badge tone="warn">Demo</Badge>}</div>
                  <div className="font-mono text-xs text-muted">{market.code}</div>
                </td>
                <td className="px-4 py-3 text-muted">{market.category.name}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{formatPaise(market.faceValuePaise)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">
                  {formatPaise(market.pricing.maxResalePricePaise)}
                  <div className="text-xs text-muted">
                    {formatMultiplier(market.pricing.multiplierBps)} {market.pricing.multiplierSource === 'INSTRUMENT' ? '(own)' : '(category)'}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <Badge tone={market.status === 'ACTIVE' ? 'buy' : 'sell'}>{market.status === 'ACTIVE' ? 'Trading' : 'Halted'}</Badge>
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{market.supply.listedUnits} / {market.supply.totalUnits}</td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap justify-end gap-1">
                    <Button variant="ghost" onClick={() => setToggle(market)}>{market.status === 'ACTIVE' ? 'Halt' : 'Resume'}</Button>
                    <Button variant="ghost" onClick={() => onOpenDialog({ type: 'check', instrument: market })}>Check</Button>
                    <Button variant="ghost" onClick={() => onOpenDialog({ type: 'grant', instrument: market })}>Grant tickets</Button>
                    <Button variant="ghost" onClick={() => onOpenDialog({ type: 'instrument', instrument: market })}>Edit</Button>
                  </div>
                </td>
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
        open={toggle !== null}
        title={toggle?.status === 'ACTIVE' ? 'Halt trading?' : 'Resume trading?'}
        confirmLabel={toggle?.status === 'ACTIVE' ? 'Halt trading' : 'Resume trading'}
        tone={toggle?.status === 'ACTIVE' ? 'danger' : 'primary'}
        loading={busy}
        onConfirm={confirmToggle}
        onCancel={() => setToggle(null)}
      >
        {toggle?.status === 'ACTIVE'
          ? 'No new orders are accepted in this market. People can still cancel their open orders.'
          : 'The market is checked for consistency first. If anything is wrong, it stays halted and you will see why.'}
      </ConfirmDialog>
    </Card>
  );
}

export default function AdminMarkets() {
  const categories = useAsync(() => listCategories(), []);
  const [dialog, setDialog] = useState(null);
  const [version, setVersion] = useState(0); // changing it reloads the markets table from page one
  const close = () => setDialog(null);
  const saved = () => {
    close();
    categories.reload();
    setVersion((v) => v + 1);
  };

  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-medium">Categories and price collars</h2>
            <p className="text-sm text-muted">The multiplier caps resale prices: maximum price = face value × multiplier.</p>
          </div>
          <Button onClick={() => setDialog({ type: 'category' })}>New category</Button>
        </div>

        {!categories.data && categories.loading ? (
          <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading…</Card>
        ) : !categories.data ? (
          <ErrorState error={categories.error} onRetry={categories.reload} />
        ) : (
          <Card className="overflow-x-auto p-0">
            <table className="w-full min-w-[30rem] text-left text-sm">
              <thead className="border-b border-line text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 text-right font-medium">Multiplier</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {categories.data.map((category) => (
                  <tr key={category.id} className="border-b border-line/50 last:border-0">
                    <td className="px-4 py-3">
                      {category.name} {category.isSeed && <Badge tone="warn">Demo</Badge>}
                      <div className="font-mono text-xs text-muted">{category.slug}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatMultiplier(category.maxResaleBps)}</td>
                    <td className="px-4 py-3 text-right">
                      <Button variant="ghost" onClick={() => setDialog({ type: 'category', category })}>Edit multiplier</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-medium">Markets</h2>
            <p className="text-sm text-muted">Face value, price step and code cannot be changed after creation.</p>
          </div>
          <Button disabled={!categories.data?.length} onClick={() => setDialog({ type: 'instrument' })}>New market</Button>
        </div>
        <InstrumentsSection key={version} onOpenDialog={setDialog} />
      </section>

      {dialog?.type === 'category' && <CategoryDialog category={dialog.category} onClose={close} onSaved={saved} />}
      {dialog?.type === 'instrument' && (
        <InstrumentDialog instrument={dialog.instrument} categories={categories.data ?? []} onClose={close} onSaved={saved} />
      )}
      {dialog?.type === 'grant' && <GrantUnitsDialog instrument={dialog.instrument} onClose={close} onSaved={saved} />}
      {dialog?.type === 'check' && <ConsistencyDialog instrument={dialog.instrument} onClose={close} />}
    </div>
  );
}