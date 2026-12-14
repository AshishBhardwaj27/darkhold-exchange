import { Link } from 'react-router-dom';
import { Spinner } from './Spinner.jsx';

const VARIANTS = {
  primary: 'bg-accent text-white hover:bg-accent-hover shadow-glow',
  secondary: 'border border-line bg-raised text-ink hover:border-accent',
  ghost: 'text-muted hover:bg-raised hover:text-ink',
  danger: 'bg-sell/90 text-white hover:bg-sell',
};

export const buttonClasses = (variant = 'primary', extra = '') =>
  `inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${extra}`;

export function Button({ variant = 'primary', loading = false, disabled, className = '', type = 'button', ref, children, ...props }) {
  return (
    <button ref={ref} type={type} disabled={disabled || loading} className={buttonClasses(variant, className)} {...props}>
      {loading && <Spinner size="sm" />}
      {children}
    </button>
  );
}

/** A link that looks like a button. */
export function ButtonLink({ to, variant = 'primary', className = '', children }) {
  return (
    <Link to={to} className={buttonClasses(variant, className)}>
      {children}
    </Link>
  );
}