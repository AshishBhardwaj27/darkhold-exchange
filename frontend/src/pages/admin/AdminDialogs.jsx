import { useMemo, useState } from 'react';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { Select } from '../../components/ui/Select.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAsync } from '../../hooks/useAsync.js';
import { useDebouncedValue } from '../../hooks/useDebounce.js';
import {
  createCategory, updateCategory, createInstrument, updateInstrument,
  grantUnits, listUsers, getMarketInvariants, rebuildMarket,
} from '../../api/admin.js';
import { parseMultiplierToBps, bpsToMultiplierInput, validateInstrumentForm, MULTIPLIER_HELP } from '../../utils/adminMath.js';
import { paiseToRupeesInput } from '../../utils/money.js';
import { fieldErrorsOf } from '../../api/errors.js';
import { newIdempotencyKey } from '../../utils/idempotency.js';

const Banner = ({ children }) =>
  children ? <p role="alert" className="rounded-lg border border-sell/40 bg-sell/10 px-3 py-2 text-sm text-sell">{children}</p> : null;

/** Create a category, or (when `category` is given) change its collar multiplier. */
export function CategoryDialog({ category, onClose, onSaved }) {
  const toast = useToast();
  const editing = Boolean(category);
  const [form, setForm] = useState({
    name: category?.name ?? '',
    slug: category?.slug ?? '',
    multiplier: category ? bpsToMultiplierInput(category.maxResaleBps) : '1.20',
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setErrors((current) => ({ ...current, [field]: null }));
  };

  async function save() {
    const found = {};
    const bps = parseMultiplierToBps(form.multiplier);
    if (bps === null) found.multiplier = MULTIPLIER_HELP;
    if (!editing) {
      if (form.name.trim().length < 2) found.name = 'Enter a name (at least 2 characters)';
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(form.slug.trim().toLowerCase())) found.slug = 'Use lowercase letters, numbers and single hyphens';
    }
    if (Object.keys(found).length > 0) {
      setErrors(found);
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      if (editing) await updateCategory(category.id, { maxResaleBps: bps });
      else await createCategory({ name: form.name.trim(), slug: form.slug.trim().toLowerCase(), maxResaleBps: bps });
      toast.success(editing ? 'Multiplier updated' : 'Category created');
      onSaved();
    } catch (error) {
      setFormError(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ConfirmDialog
      open
      title={editing ? `Edit ${category.name}` : 'New category'}
      confirmLabel={editing ? 'Save multiplier' : 'Create category'}
      loading={saving}
      onConfirm={save}
      onCancel={onClose}
    >
      <div className="space-y-3">
        <Banner>{formError}</Banner>
        {!editing && (
          <>
            <Input label="Name" value={form.name} onChange={set('name')} error={errors.name} />
            <Input label="Slug" value={form.slug} onChange={set('slug')} error={errors.slug} hint="Used in links, for example event-tickets" />
          </>
        )}
        <Input
          label="Multiplier"
          value={form.multiplier}
          onChange={set('multiplier')}
          error={errors.multiplier}
          hint="The most a ticket can be resold for, as a multiple of its face value (1.20 = 120%)."
        />
        {editing && (
          <p className="text-xs text-muted">
            This applies to every item in the category that has no multiplier of its own, immediately. Orders already waiting in the
            book are not cancelled.
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}

/** Create a market, or edit its name, description and own multiplier. */
export function InstrumentDialog({ instrument, categories, onClose, onSaved }) {
  const toast = useToast();
  const editing = Boolean(instrument);
  const [form, setForm] = useState({
    code: instrument?.code ?? '',
    name: instrument?.name ?? '',
    description: instrument?.description ?? '',
    categoryId: instrument?.category.id ?? categories[0]?.id ?? '',
    face: instrument ? paiseToRupeesInput(instrument.faceValuePaise) : '',
    tick: instrument ? paiseToRupeesInput(instrument.tickSizePaise) : '1',
    override: instrument?.pricing.multiplierSource === 'INSTRUMENT' ? bpsToMultiplierInput(instrument.pricing.multiplierBps) : '',
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setErrors((current) => ({ ...current, [field]: null }));
  };

  async function save() {
    const result = validateInstrumentForm(form, { editing });
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      if (editing) await updateInstrument(instrument.id, result.payload);
      else await createInstrument(result.payload);
      toast.success(editing ? 'Market updated' : 'Market created');
      onSaved();
    } catch (error) {
      if (error.code === 'INSTRUMENT_CODE_TAKEN') setErrors({ code: error.message });
      else {
        const fields = fieldErrorsOf(error);
        if (Object.keys(fields).length > 0) setErrors(fields);
        setFormError(error.message);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <ConfirmDialog
      open
      title={editing ? `Edit ${instrument.name}` : 'New market'}
      confirmLabel={editing ? 'Save changes' : 'Create market'}
      loading={saving}
      onConfirm={save}
      onCancel={onClose}
    >
      <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
        <Banner>{formError}</Banner>
        {!editing && <Input label="Code" value={form.code} onChange={set('code')} error={errors.code} hint="For example ARENA-27-FINAL. Used as the prefix of every ticket serial number." />}
        <Input label="Name" value={form.name} onChange={set('name')} error={errors.name} />
        <Input label="Description" value={form.description} onChange={set('description')} error={errors.description} />
        {!editing && (
          <>
            <Select
              label="Category"
              value={form.categoryId}
              onChange={set('categoryId')}
              options={categories.map((c) => ({ value: c.id, label: c.name }))}
            />
            {errors.categoryId && <p role="alert" className="text-xs text-sell">{errors.categoryId}</p>}
            <Input label="Face value (₹)" inputMode="decimal" value={form.face} onChange={set('face')} error={errors.face} hint="Cannot be changed later" />
            <Input label="Price step (₹)" inputMode="decimal" value={form.tick} onChange={set('tick')} error={errors.tick} hint="Prices must be multiples of this. Cannot be changed later." />
          </>
        )}
        <Input
          label="Own multiplier (optional)"
          value={form.override}
          onChange={set('override')}
          error={errors.override}
          hint="Leave blank to use the category's multiplier."
        />
      </div>
    </ConfirmDialog>
  );
}

/** Mint tickets for a user. The request key is tied to the exact request, so a retry can never mint twice. */
export function GrantUnitsDialog({ instrument, onClose, onSaved }) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const query = useDebouncedValue(search.trim(), 300);
  const users = useAsync(() => listUsers({ q: query || undefined, limit: 5 }), [query]);
  const [recipient, setRecipient] = useState(null);
  const [quantityInput, setQuantityInput] = useState('1');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const key = useMemo(() => newIdempotencyKey(), [recipient?.id, quantityInput]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    const quantity = /^\d{1,4}$/.test(quantityInput.trim()) ? Number(quantityInput) : 0;
    if (!recipient) return setError('Choose who receives the tickets');
    if (quantity < 1 || quantity > 1000) return setError('Enter a quantity from 1 to 1000');

    setSaving(true);
    setError('');
    try {
      const grant = await grantUnits(instrument.id, { userId: recipient.id, quantity }, key);
      toast.success(`Granted ${grant.quantity} ticket${grant.quantity === 1 ? '' : 's'} (${grant.firstSerial} to ${grant.lastSerial})`);
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
    return undefined;
  }

  return (
    <ConfirmDialog open title={`Grant tickets: ${instrument.name}`} confirmLabel="Grant tickets" loading={saving} onConfirm={save} onCancel={onClose}>
      <div className="space-y-3">
        <Banner>{error}</Banner>
        <Input label="Find a user" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Username, name or email" />
        <ul className="max-h-40 space-y-1 overflow-y-auto">
          {users.loading && !users.data && <li className="flex items-center gap-2 text-xs"><Spinner size="sm" /> Searching…</li>}
          {users.data?.items.map((user) => (
            <li key={user.id}>
              <button
                type="button"
                aria-pressed={recipient?.id === user.id}
                onClick={() => { setRecipient(user); setError(''); }}
                className={`flex w-full items-center justify-between rounded-md border px-3 py-1.5 text-left text-sm ${
                  recipient?.id === user.id ? 'border-accent bg-accent/10 text-ink' : 'border-line hover:bg-raised'
                }`}
              >
                <span>{user.fullName} <span className="text-muted">@{user.username}</span></span>
                {user.status === 'SUSPENDED' && <Badge tone="sell">Suspended</Badge>}
              </button>
            </li>
          ))}
        </ul>
        <Input label="Quantity" inputMode="numeric" value={quantityInput} onChange={(event) => setQuantityInput(event.target.value)} hint="1 to 1000 per grant" />
        <p className="text-xs text-muted">This creates new tickets with new serial numbers. It is recorded in the audit log.</p>
      </div>
    </ConfirmDialog>
  );
}

/** Runs the consistency checks for one market and offers to rebuild its in-memory order book from the database. */
export function ConsistencyDialog({ instrument, onClose }) {
  const toast = useToast();
  const check = useAsync(() => getMarketInvariants(instrument.id), []);
  const [rebuilt, setRebuilt] = useState(null);
  const [busy, setBusy] = useState(false);
  const report = rebuilt ?? check.data;

  async function rebuild() {
    setBusy(true);
    try {
      setRebuilt(await rebuildMarket(instrument.id));
      toast.success('The order book was rebuilt from the database');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      title={`Consistency: ${instrument.name}`}
      confirmLabel="Rebuild from database"
      cancelLabel="Close"
      loading={busy}
      onConfirm={rebuild}
      onCancel={onClose}
    >
      {check.loading && !report && <div className="flex items-center gap-2"><Spinner size="sm" /> Checking…</div>}
      {check.error && !report && <p role="alert" className="text-sell">{check.error.message}</p>}
      {report && (
        <div className="space-y-2">
          {report.ok ? <Badge tone="buy">Consistent</Badge> : <Badge tone="sell">Problems found</Badge>}
          <p className="text-xs">
            {report.stats.orders} orders ({report.stats.activeOrders} active), {report.stats.trades} trades checked: the order book against the
            database, locked tickets, settlements and ticket ownership.
          </p>
          {!report.ok && (
            <ul className="list-disc space-y-1 pl-5 text-sell">
              {report.problems.slice(0, 8).map((problem) => <li key={problem}>{problem}</li>)}
            </ul>
          )}
          <p className="text-xs text-muted">Rebuilding throws away the in-memory order book and reloads it from the database. It never changes money or tickets.</p>
        </div>
      )}
    </ConfirmDialog>
  );
}