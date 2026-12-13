import { Card } from '../components/ui/Card.jsx';
import { ButtonLink } from '../components/ui/Button.jsx';

export default function Forbidden() {
  return (
    <Card className="mx-auto max-w-md space-y-3 py-10 text-center">
      <h1 className="text-xl font-semibold">You do not have access to this page</h1>
      <p className="text-sm text-muted">This area is for administrators only.</p>
      <ButtonLink to="/dashboard" variant="secondary">Back to dashboard</ButtonLink>
    </Card>
  );
}