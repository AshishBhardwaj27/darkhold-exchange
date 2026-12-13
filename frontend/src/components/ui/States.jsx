import { Card } from './Card.jsx';
import { Button } from './Button.jsx';

export function EmptyState({ title, description, action }) {
  return (
    <Card className="py-10 text-center">
      <p className="text-base font-medium">{title}</p>
      {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </Card>
  );
}

export function ErrorState({ error, onRetry }) {
  return (
    <Card role="alert" className="border-sell/40 py-8 text-center">
      <p className="text-base font-medium">Something went wrong</p>
      <p className="mt-1 text-sm text-muted">{error?.message ?? 'Please try again.'}</p>
      {onRetry && (
        <Button variant="secondary" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </Card>
  );
}