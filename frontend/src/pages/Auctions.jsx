import { useMemo, useState } from 'react';
import { Card } from '../components/ui/Card.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Segmented } from '../components/ui/Segmented.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import AuctionCard from '../components/auctions/AuctionCard.jsx';
import CreateAuctionForm from '../components/auctions/CreateAuctionForm.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { useCursorList } from '../hooks/useCursorList.js';
import { useIdempotentAction } from '../hooks/useIdempotentAction.js';
import { useLiveAuctions } from '../hooks/useLiveAuctions.js';
import { useServerNow } from '../hooks/useServerNow.js';
import { useSocket, useSocketEvent } from '../context/SocketContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { acceptAuction, cancelAuction, listMyAuctions } from '../api/auctions.js';
import { getWallet } from '../api/wallet.js';
import { formatPaise } from '../utils/money.js';
import { formatDateTime } from '../utils/format.js';
import { priceAt } from '../utils/auctionMath.js';

const STATUS_TEXT = { ACTIVE: 'Active', SOLD: 'Sold', EXPIRED: 'Ended unsold', CANCELLED: 'Cancelled' };
const ticketsText = (n) => `${n} ticket${n === 1 ? '' : 's'}`;
const Mono = ({ children }) => <span className="font-mono text-ink">{children}</span>;

function LiveAuctions({ live, nowMs, myIds, onBuy, onCancel, onStart }) {
  if (live.phase === 'loading') return <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading auctions&hellip;</Card>;
  if (live.phase === 'error') return <ErrorState error={live.error} onRetry={live.retry} />;
  if (live.items.length === 0) {
    return (
      <EmptyState
        title="No live auctions right now"
        description="New auctions appear here the moment a seller starts one."
        action={<Button onClick={onStart}>Start an auction</Button>}
      />
    );
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {live.items.map((auction) => (
          <AuctionCard key={auction.id} auction={auction} nowMs={nowMs} mine={myIds.has(auction.id)} onBuy={onBuy} onCancel={onCancel} />
        ))}
      </div>
      {live.nextCursor && (
        <div className="text-center">
          <Button variant="secondary" loading={live.loadingMore} onClick={live.loadMore}>Load more</Button>
        </div>
      )}
    </div>
  );
}

function MyAuctions({ nowMs, onCancel }) {
  const list = useCursorList((cursor) => listMyAuctions({ limit: 20, cursor: cursor ?? undefined }));
  useSocketEvent('auction:closed', list.reload); // a sale, expiry or cancellation changes this list

  if (list.loading) return <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading your auctions&hellip;</Card>;
  if (list.error && list.items.length === 0) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (list.items.length === 0) return <EmptyState title="You have no auctions yet" description="Auctions you start or buy from appear here." />;

  return (
    <Card className="space-y-4 overflow-x-auto p-0">
      <table className="w-full min-w-[40rem] text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            <th className="px-4 py-3 font-normal">Item</th>
            <th className="px-4 py-3 font-normal">You</th>
            <th className="px-4 py-3 font-normal">Status</th>
            <th className="px-4 py-3 text-right font-normal">Price each</th>
            <th className="px-4 py-3 font-normal">When</th>
            <th className="px-4 py-3" />
          </tr>
        </thead>
        <tbody>
          {list.items.map((auction) => (
            <tr key={auction.id} className="border-b border-line/60 last:border-0">
              <td className="px-4 py-3">
                <p className="font-medium">{auction.instrument?.name ?? 'Auction'}</p>
                <p className="text-xs text-muted">{ticketsText(auction.quantity)}</p>
              </td>
              <td className="px-4 py-3">{auction.role === 'SELLER' ? 'Seller' : 'Buyer'}</td>
              <td className="px-4 py-3">{STATUS_TEXT[auction.status]}</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">
                {auction.status === 'ACTIVE' ? formatPaise(priceAt(auction, nowMs)) : auction.status === 'SOLD' ? formatPaise(auction.soldPricePaise) : '\u2014'}
              </td>
              <td className="px-4 py-3 text-muted">
                {auction.status === 'ACTIVE' ? `Ends ${formatDateTime(auction.endsAt)}` : auction.closedAt ? formatDateTime(auction.closedAt) : '\u2014'}
              </td>
              <td className="px-4 py-3 text-right">
                {auction.role === 'SELLER' && auction.status === 'ACTIVE' && (
                  <Button variant="ghost" onClick={() => onCancel(auction)}>Cancel</Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.nextCursor && (
        <div className="pb-4 text-center">
          <Button variant="secondary" loading={list.loadingMore} onClick={list.loadMore}>Load more</Button>
        </div>
      )}
    </Card>
  );
}

export default function Auctions() {
  const toast = useToast();
  const { socket, connected } = useSocket();
  const [tab, setTab] = useState('live');
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelling, setCancelling] = useState(false);

  const wallet = useAsync(() => getWallet(), []);
  const mineActive = useAsync(() => listMyAuctions({ role: 'seller', status: 'ACTIVE', limit: 100 }), []);
  const myIds = useMemo(() => new Set((mineActive.data?.items ?? []).map((auction) => auction.id)), [mineActive.data]);

  const live = useLiveAuctions();
  const nowMs = useServerNow(live.offsetMs);
  const buy = useIdempotentAction((auction, key) => acceptAuction(auction.id, key));

  // A sale, expiry or cancellation can change my money, my tickets and which auctions are mine.
  useSocketEvent('auction:closed', () => {
    wallet.reload();
    mineActive.reload();
  });

  const reviewed = buy.review?.payload ?? null;
  const reviewPrice = reviewed ? priceAt(reviewed, nowMs) : 0;
  const reviewTotal = reviewPrice * (reviewed?.quantity ?? 0);
  const available = wallet.data?.availablePaise;
  const cannotAfford = reviewed !== null && available !== undefined && available < reviewTotal;

  async function onConfirmBuy() {
    const outcome = await buy.confirm();
    if (!outcome.ok) return;
    const { purchase } = outcome.result;
    toast.success(`Bought ${ticketsText(purchase.quantity)} for ${formatPaise(purchase.totalPaise)} (${formatPaise(purchase.pricePaise)} each)`);
    wallet.reload();
  }

  async function onConfirmCancel() {
    setCancelling(true);
    try {
      await cancelAuction(cancelTarget.id);
      toast.info('Auction cancelled. Your tickets are back in your portfolio.');
      mineActive.reload();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setCancelling(false);
      setCancelTarget(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Dutch auctions</h1>
        <p className="text-sm text-muted">
          The price starts high and falls on a schedule. The first buyer to accept pays the price at that moment, so waiting can save
          money, but someone else may buy first.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Auction view"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'live', label: 'Live auctions' },
            { value: 'mine', label: 'My auctions' },
            { value: 'sell', label: 'Start an auction' },
          ]}
        />
        {socket && !connected && <span className="text-xs text-warn">Live updates paused. Reconnecting&hellip;</span>}
      </div>

      {buy.failure && (
        <p role="alert" className="rounded-lg border border-sell/40 bg-sell/10 px-3 py-2 text-sm text-sell">{buy.failure}</p>
      )}

      {tab === 'live' && (
        <LiveAuctions live={live} nowMs={nowMs} myIds={myIds} onBuy={buy.begin} onCancel={setCancelTarget} onStart={() => setTab('sell')} />
      )}
      {tab === 'mine' && <MyAuctions nowMs={nowMs} onCancel={setCancelTarget} />}
      {tab === 'sell' && (
        <CreateAuctionForm
          onCreated={() => {
            mineActive.reload();
            setTab('live');
          }}
        />
      )}

      <ConfirmDialog
        open={buy.review !== null}
        title="Buy this lot?"
        confirmLabel="Confirm purchase"
        loading={buy.submitting}
        confirmDisabled={cannotAfford}
        onConfirm={onConfirmBuy}
        onCancel={buy.cancel}
      >
        {reviewed && (
          <div className="space-y-2">
            <p>
              {ticketsText(reviewed.quantity)} of <Mono>{reviewed.instrument?.name ?? 'this item'}</Mono> at the current price of{' '}
              <Mono>{formatPaise(reviewPrice)}</Mono> each: <Mono>{formatPaise(reviewTotal)}</Mono> in total.
            </p>
            <p>The price keeps falling. You pay the price at the moment the server processes your purchase, never more than this.</p>
            {cannotAfford && (
              <p role="alert" className="text-sell">
                This lot costs {formatPaise(reviewTotal)} but you have {formatPaise(available)} available.
              </p>
            )}
          </div>
        )}
        {buy.retryMessage && <p role="alert" className="mt-3 text-warn">{buy.retryMessage}</p>}
      </ConfirmDialog>

      <ConfirmDialog
        open={cancelTarget !== null}
        title="Cancel this auction?"
        confirmLabel="Cancel auction"
        cancelLabel="Keep auction"
        tone="danger"
        loading={cancelling}
        onConfirm={onConfirmCancel}
        onCancel={() => setCancelTarget(null)}
      >
        {cancelTarget && (
          <p>Your {ticketsText(cancelTarget.quantity)} go back to your portfolio and nobody can buy them from this auction any more.</p>
        )}
      </ConfirmDialog>
    </div>
  );
}
