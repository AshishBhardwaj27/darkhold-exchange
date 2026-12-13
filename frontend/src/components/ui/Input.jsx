import { useId } from 'react';

/** A labelled text field with an error or hint line. `right` is an optional element placed inside the field's right edge. */
export function Input({ label, error, hint, right, id, className = '', ...props }) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const messageId = `${inputId}-message`;

  return (
    <div className="space-y-1.5">
      <label htmlFor={inputId} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="relative">
        <input
          id={inputId}
          aria-invalid={error ? 'true' : 'false'}
          aria-describedby={error || hint ? messageId : undefined}
          className={`w-full rounded-lg border bg-canvas px-3 py-2 text-sm text-ink placeholder:text-muted/60 focus:border-accent focus:outline-none ${
            error ? 'border-sell' : 'border-line'
          } ${right ? 'pr-16' : ''} ${className}`}
          {...props}
        />
        {right && <div className="absolute inset-y-0 right-2 flex items-center">{right}</div>}
      </div>
      {error ? (
        <p id={messageId} role="alert" className="text-xs text-sell">
          {error}
        </p>
      ) : hint ? (
        <p id={messageId} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}