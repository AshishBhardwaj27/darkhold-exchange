import { Outlet } from 'react-router-dom';
import Logo from './Logo.jsx';
import { ButtonLink } from '../ui/Button.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

export default function PublicLayout() {
  const { status } = useAuth();
  const signedIn = status === 'authenticated';

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-line bg-canvas/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
          <Logo />
          <nav className="flex items-center gap-2">
            {signedIn ? (
              <ButtonLink to="/dashboard">Open dashboard</ButtonLink>
            ) : (
              <>
                <ButtonLink to="/login" variant="ghost">Sign in</ButtonLink>
                <ButtonLink to="/register">Create account</ButtonLink>
              </>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10">
        <Outlet />
      </main>

      <footer className="border-t border-line py-6 text-center text-xs text-muted">
        Darkhold Exchange is a portfolio project. Money and tickets are simulated.
      </footer>
    </div>
  );
}