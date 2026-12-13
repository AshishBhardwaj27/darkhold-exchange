import { ButtonLink } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import MarketsPreview from '../components/MarketsPreview.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const FEATURES = [
  {
    title: 'Anti-scalping price collars',
    text: 'Every item has a maximum resale price, a fixed multiple of its face value, enforced by the server on every order.',
  },
  {
    title: 'A live order book',
    text: 'Watch bids and asks change in real time, with depth, spread and the latest trades.',
  },
  {
    title: 'Fair matching',
    text: 'Best price first, then first come first served. Limit and market orders, with partial fills.',
  },
  {
    title: 'Money you can trust',
    text: 'Every payment is a double-entry ledger entry, settled atomically together with ticket ownership.',
  },
];

export default function Landing() {
  const { status } = useAuth();
  const signedIn = status === 'authenticated';

  return (
    <div className="space-y-16">
      <section className="space-y-6 py-8 text-center">
        <p className="text-sm font-medium uppercase tracking-widest text-accent-hover">Secondary marketplace</p>
        <h1 className="mx-auto max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
          A fair market for festival passes and collectibles
        </h1>
        <p className="mx-auto max-w-2xl text-muted">
          Buy and sell limited-edition tickets on a live order book. Price collars cap resale at a fixed multiple of
          face value, so fans are not priced out by scalpers.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          {signedIn ? (
            <ButtonLink to="/dashboard">Open dashboard</ButtonLink>
          ) : (
            <>
              <ButtonLink to="/register">Create account</ButtonLink>
              <ButtonLink to="/login" variant="secondary">Sign in</ButtonLink>
            </>
          )}
        </div>
      </section>

      <section aria-labelledby="markets-heading" className="space-y-4">
        <div>
          <h2 id="markets-heading" className="text-xl font-semibold">Markets</h2>
          <p className="text-sm text-muted">Live from the exchange. Items marked Demo are sample data.</p>
        </div>
        <MarketsPreview />
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        {FEATURES.map((feature) => (
          <Card key={feature.title} className="transition hover:border-accent/60 hover:shadow-glow">
            <h3 className="font-medium">{feature.title}</h3>
            <p className="mt-1 text-sm text-muted">{feature.text}</p>
          </Card>
        ))}
      </section>
    </div>
  );
}