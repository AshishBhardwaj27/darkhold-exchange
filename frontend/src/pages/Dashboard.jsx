import { Card } from '../components/ui/Card.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { ErrorState } from '../components/ui/States.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { getWallet } from '../api/wallet.js';
import { formatPaise } from '../utils/money.js';

// A placeholder shell: the real trading dashboard arrives in Milestone 9.
export default function Dashboard() {
  const { user } = useAuth();
  const wallet = useAsync(() => getWallet(), []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Welcome, {user.fullName.split(' ')[0]}</h1>
        <p className="text-sm text-muted">Your account is connected to the live exchange.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-2">
          <h2 className="text-sm font-medium text-muted">Account</h2>
          <p className="text-lg font-medium">{user.fullName}</p>
          <p className="text-sm text-muted">{user.email}</p>
          <div className="flex gap-2 pt-1">
            <Badge tone="neutral">@{user.username}</Badge>
            <Badge tone={user.role === 'ADMIN' ? 'accent' : 'neutral'}>{user.role}</Badge>
          </div>
        </Card>

        {wallet.loading ? (
          <Card className="flex items-center gap-3 text-sm text-muted"><Spinner /> Loading wallet…</Card>
        ) : wallet.error ? (
          <ErrorState error={wallet.error} onRetry={wallet.reload} />
        ) : (
          <Card className="space-y-3">
            <h2 className="text-sm font-medium text-muted">Wallet</h2>
            <div>
              <p className="text-xs text-muted">Available</p>
              <p className="font-mono text-2xl tabular-nums">{formatPaise(wallet.data.availablePaise)}</p>
            </div>
            <div>
              <p className="text-xs text-muted">Locked in open buy orders</p>
              <p className="font-mono tabular-nums text-muted">{formatPaise(wallet.data.lockedPaise)}</p>
            </div>
          </Card>
        )}
      </div>

      <Card className="border-dashed text-center text-sm text-muted">
        The trading dashboard (markets, order book, depth chart and order entry) is built in the next milestone.
      </Card>
    </div>
  );
}