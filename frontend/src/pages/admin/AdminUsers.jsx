import { useState } from 'react';
import { Card } from '../../components/ui/Card.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Select } from '../../components/ui/Select.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.jsx';
import { EmptyState, ErrorState } from '../../components/ui/States.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useCursorList } from '../../hooks/useCursorList.js';
import { useDebouncedValue } from '../../hooks/useDebounce.js';
import { listUsers, setUserStatus } from '../../api/admin.js';
import { formatDateTime } from '../../utils/format.js';

function UsersList({ filters }) {
  const { user: me } = useAuth();
  const toast = useToast();
  const list = useCursorList((cursor) =>
    listUsers({ q: filters.q || undefined, role: filters.role || undefined, status: filters.status || undefined, limit: 20, cursor: cursor ?? undefined })
  );
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    const next = target.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    try {
      await setUserStatus(target.id, next);
      toast.success(next === 'SUSPENDED' ? `${target.username} was suspended and signed out` : `${target.username} can sign in again`);
      list.reload();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
      setTarget(null);
    }
  }

  if (list.loading) return <div className="flex items-center gap-3 p-4 text-sm text-muted"><Spinner /> Loading users…</div>;
  if (list.error && list.items.length === 0) return <div className="p-4"><ErrorState error={list.error} onRetry={list.reload} /></div>;
  if (list.items.length === 0) return <div className="p-4"><EmptyState title="No users match" /></div>;

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">User</th>
              <th className="px-4 py-2 font-medium">Role</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 font-medium">Joined</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {list.items.map((user) => {
              const isMe = user.id === me?.id;
              return (
                <tr key={user.id} className="border-t border-line/50">
                  <td className="px-4 py-2">
                    <div className="font-medium">{user.fullName} <span className="font-normal text-muted">@{user.username}</span></div>
                    <div className="text-xs text-muted">{user.email}</div>
                  </td>
                  <td className="px-4 py-2"><Badge tone={user.role === 'ADMIN' ? 'accent' : 'neutral'}>{user.role}</Badge></td>
                  <td className="px-4 py-2"><Badge tone={user.status === 'ACTIVE' ? 'buy' : 'sell'}>{user.status === 'ACTIVE' ? 'Active' : 'Suspended'}</Badge></td>
                  <td className="px-4 py-2 text-muted">{formatDateTime(user.createdAt)}</td>
                  <td className="px-4 py-2 text-right">
                    <Button
                      variant="ghost"
                      disabled={isMe}
                      title={isMe ? 'You cannot change your own status' : undefined}
                      onClick={() => setTarget(user)}
                    >
                      {user.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                    </Button>
                  </td>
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
        title={target?.status === 'ACTIVE' ? 'Suspend this user?' : 'Activate this user?'}
        confirmLabel={target?.status === 'ACTIVE' ? 'Suspend user' : 'Activate user'}
        tone={target?.status === 'ACTIVE' ? 'danger' : 'primary'}
        loading={busy}
        onConfirm={confirm}
        onCancel={() => setTarget(null)}
      >
        {target?.status === 'ACTIVE'
          ? `${target?.username} will be signed out immediately and cannot sign in until you activate them again.`
          : `${target?.username} will be able to sign in again.`}
      </ConfirmDialog>
    </div>
  );
}

export default function AdminUsers() {
  const [filters, setFilters] = useState({ q: '', role: '', status: '' });
  const debouncedQuery = useDebouncedValue(filters.q, 300);
  const update = (field) => (event) => setFilters((current) => ({ ...current, [field]: event.target.value }));
  const applied = { q: debouncedQuery.trim(), role: filters.role, status: filters.status };

  return (
    <div className="space-y-4">
      <Card className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <label htmlFor="user-search" className="block text-xs font-medium text-muted">Search</label>
          <input
            id="user-search"
            type="search"
            placeholder="Name, username or email…"
            value={filters.q}
            onChange={update('q')}
            className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm placeholder:text-muted/60 focus:border-accent focus:outline-none"
          />
        </div>
        <Select label="Role" value={filters.role} onChange={update('role')} options={[{ value: '', label: 'Any role' }, { value: 'USER', label: 'User' }, { value: 'ADMIN', label: 'Admin' }]} />
        <Select label="Status" value={filters.status} onChange={update('status')} options={[{ value: '', label: 'Any status' }, { value: 'ACTIVE', label: 'Active' }, { value: 'SUSPENDED', label: 'Suspended' }]} />
      </Card>
      <Card className="p-0">
        <UsersList key={`${applied.q}|${applied.role}|${applied.status}`} filters={applied} />
      </Card>
    </div>
  );
}