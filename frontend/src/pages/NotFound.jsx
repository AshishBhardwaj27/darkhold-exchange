import { ButtonLink } from '../components/ui/Button.jsx';

export default function NotFound() {
  return (
    <div className="space-y-4 py-16 text-center">
      <p className="font-mono text-5xl text-accent-hover">404</p>
      <h1 className="text-xl font-semibold">This page does not exist</h1>
      <ButtonLink to="/">Back to the home page</ButtonLink>
    </div>
  );
}