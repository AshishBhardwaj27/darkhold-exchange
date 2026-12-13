import { Card } from '../components/ui/Card.jsx';

// A placeholder: the real admin dashboard arrives in Milestone 10.
export default function AdminHome() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Admin</h1>
      <Card className="border-dashed text-sm text-muted">
        You are signed in as an administrator. The admin dashboard (users, collars, markets, audit logs and ledger
        checks) is built in Milestone 10.
      </Card>
    </div>
  );
}