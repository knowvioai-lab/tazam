import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import './index.css';
import { AuthProvider, useAuth } from './lib/auth.jsx';
import { ToastProvider, PageLoader } from './components/ui.jsx';
import Layout from './components/Layout.jsx';
import Home from './pages/Home.jsx';

const Discover = lazy(() => import('./pages/Discover.jsx'));
const Cinema = lazy(() => import('./pages/Cinema.jsx'));
const Title = lazy(() => import('./pages/Title.jsx'));
const Series = lazy(() => import('./pages/Series.jsx'));
const Watch = lazy(() => import('./pages/Watch.jsx'));
const Library = lazy(() => import('./pages/Library.jsx'));
const Profile = lazy(() => import('./pages/Profile.jsx'));
const Search = lazy(() => import('./pages/Search.jsx'));
const Creator = lazy(() => import('./pages/Creator.jsx'));
const Notifications = lazy(() => import('./pages/Notifications.jsx'));
const Plans = lazy(() => import('./pages/Plans.jsx'));
const Checkout = lazy(() => import('./pages/Checkout.jsx'));
const AuthPages = lazy(() => import('./pages/Auth.jsx'));
const Onboarding = lazy(() => import('./pages/Onboarding.jsx'));
const BecomeCreator = lazy(() => import('./pages/BecomeCreator.jsx'));
const Studio = lazy(() => import('./pages/studio/Studio.jsx'));
const Admin = lazy(() => import('./pages/admin/Admin.jsx'));

function RequireAuth({ children, roles }) {
  const { user, ready, has } = useAuth();
  const loc = useLocation();
  if (!ready) return <PageLoader />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (roles && !has(...roles)) return <Navigate to="/" replace />;
  return children;
}

function App() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/watch/:type/:id" element={<Watch />} />
        <Route path="/login" element={<AuthPages mode="login" />} />
        <Route path="/register" element={<AuthPages mode="register" />} />
        <Route path="/forgot-password" element={<AuthPages mode="forgot" />} />
        <Route path="/reset-password" element={<AuthPages mode="reset" />} />
        <Route path="/verify-email" element={<AuthPages mode="verify" />} />
        <Route path="/onboarding" element={<RequireAuth><Onboarding /></RequireAuth>} />
        <Route path="/checkout/sandbox/:id" element={<RequireAuth><Checkout /></RequireAuth>} />
        <Route path="/payment/return" element={<RequireAuth><Checkout returning /></RequireAuth>} />
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="discover" element={<Discover />} />
          <Route path="cinema" element={<Cinema />} />
          <Route path="title/:slug" element={<Title />} />
          <Route path="series/:slug" element={<Series />} />
          <Route path="search" element={<Search />} />
          <Route path="c/:handle" element={<Creator />} />
          <Route path="plans" element={<Plans />} />
          <Route path="library" element={<RequireAuth><Library /></RequireAuth>} />
          <Route path="profile/*" element={<RequireAuth><Profile /></RequireAuth>} />
          <Route path="notifications" element={<RequireAuth><Notifications /></RequireAuth>} />
          <Route path="become-creator" element={<RequireAuth><BecomeCreator /></RequireAuth>} />
          <Route path="studio/*" element={<RequireAuth><Studio /></RequireAuth>} />
          <Route path="admin/*" element={<RequireAuth roles={['admin', 'moderator', 'finance']}><Admin /></RequireAuth>} />
          <Route path="*" element={<div className="p-10 text-center text-fg-muted">Page not found</div>} />
        </Route>
      </Routes>
    </Suspense>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider><App /></ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
