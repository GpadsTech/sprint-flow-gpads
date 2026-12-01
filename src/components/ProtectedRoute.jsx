import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { safeReturnPath } from '@/lib/authReturnTo';

const DefaultFallback = () => (
  <div className="fixed inset-0 flex items-center justify-center">
    <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin"></div>
  </div>
);

export default function ProtectedRoute({ fallback = <DefaultFallback /> }) {
  const { isAuthenticated, isLoadingAuth, authChecked, authError, checkUserAuth } = useAuth();
  const location = useLocation();

  if (isLoadingAuth || !authChecked) {
    return fallback;
  }

  if (authError) {
    return (
      <div className="fixed inset-0 flex items-center justify-center p-6">
        <div className="max-w-md text-center">
          <p className="text-sm text-destructive mb-3">
            {authError.message || 'Não foi possível verificar a sessão.'}
          </p>
          <button
            type="button"
            onClick={checkUserAuth}
            className="rounded-lg border border-border bg-white px-4 py-2 text-sm font-medium hover:bg-muted"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    const returnTo = safeReturnPath(
      `${location.pathname}${location.search}${location.hash}`,
    );
    const destination = `/login?returnTo=${encodeURIComponent(returnTo)}`;
    return <Navigate to={destination} replace />;
  }

  return <Outlet />;
}
