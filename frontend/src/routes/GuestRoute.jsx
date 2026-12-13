import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { PageSpinner } from '../components/ui/Spinner.jsx';

/** Login and register pages: people who are already signed in are sent onwards. */
export default function GuestRoute() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <PageSpinner />;
  if (status === 'authenticated') return <Navigate to={location.state?.from?.pathname ?? '/dashboard'} replace />;
  return <Outlet />;
}