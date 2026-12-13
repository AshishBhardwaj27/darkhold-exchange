import { Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import Forbidden from '../pages/Forbidden.jsx';

// Hiding the link is only cosmetic. The backend independently refuses non-admins on every admin endpoint.
export default function AdminRoute() {
  const { isAdmin } = useAuth();
  return isAdmin ? <Outlet /> : <Forbidden />;
}