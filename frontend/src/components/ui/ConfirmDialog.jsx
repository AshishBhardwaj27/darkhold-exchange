import { useEffect, useId, useRef } from 'react';
import { Button } from './Button.jsx';

/** A modal "are you sure?" for actions that move money or tickets. Escape or a click outside cancels. */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  loading = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}) {
  const titleId = useId();
  const cancelRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    cancelRef.current?.focus(); // the safe choice has the focus
    const onKey = (event) => {
      if (event.key === 'Escape' && !loading) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, loading, onCancel]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70" aria-hidden="true" onClick={() => !loading && onCancel()} />
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative w-full max-w-md space-y-4 rounded-xl border border-line bg-surface p-5 shadow-glow">
        <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
        <div className="text-sm text-muted">{children}</div>
        <div className="flex justify-end gap-2">
          <Button ref={cancelRef} variant="secondary" onClick={onCancel} disabled={loading}>{cancelLabel}</Button>
          <Button variant={tone} onClick={onConfirm} loading={loading} disabled={confirmDisabled}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}