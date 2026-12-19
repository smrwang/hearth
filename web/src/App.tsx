import { lazy, useEffect, useRef, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { PUBLIC_BASE, publicAsset } from './lib/api';
import { useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { CallProvider } from './context/CallContext';
import { ConfirmProvider } from './components/ConfirmProvider';
import { AppShell } from './layout/AppShell';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { ChatPage } from './pages/ChatPage';
import { Button } from './components/Button';
import { isStaffRole } from './lib/format';

const FeedbackListPage = lazy(() => import('./pages/FeedbackPages').then((module) => ({ default: module.FeedbackListPage })));
const FeedbackDetailPage = lazy(() => import('./pages/FeedbackPages').then((module) => ({ default: module.FeedbackDetailPage })));
const ForumListPage = lazy(() => import('./pages/ForumPages').then((module) => ({ default: module.ForumListPage })));
const ForumThreadPage = lazy(() => import('./pages/ForumPages').then((module) => ({ default: module.ForumThreadPage })));
const ProjectsListPage = lazy(() => import('./pages/ProjectPages').then((module) => ({ default: module.ProjectsListPage })));
const ProjectDetailPage = lazy(() => import('./pages/ProjectPages').then((module) => ({ default: module.ProjectDetailPage })));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage').then((module) => ({ default: module.NotificationsPage })));
const AgentsPage = lazy(() => import('./pages/AgentsPage').then((module) => ({ default: module.AgentsPage })));
const GroupDirectoryPage = lazy(() => import('./pages/GroupDirectoryPage').then((module) => ({ default: module.GroupDirectoryPage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then((module) => ({ default: module.AdminPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })));
const OnboardingPage = lazy(() => import('./pages/OnboardingPage').then((module) => ({ default: module.OnboardingPage })));
const GuidePage = lazy(() => import('./pages/GuidePage').then((module) => ({ default: module.GuidePage })));
const AboutPage = lazy(() => import('./pages/AboutPage').then((module) => ({ default: module.AboutPage })));

function LoadingScreen() {
  return (
    <div className="app-loading" role="status">
      <img src={publicAsset('brand/hearth-icon.svg')} alt="" />
      <span className="spinner" aria-hidden="true" />
      <span>正在连接 Hearth…</span>
    </div>
  );
}

function ProtectedShell() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <LoadingScreen />;
  if (!user) {
    const from = `${location.pathname}${location.search}`;
    return <Navigate to="/login" replace state={{ from }} />;
  }

  return (
    <SocketProvider>
      <CallProvider>
        <ConfirmProvider>
          <AppShell />
        </ConfirmProvider>
      </CallProvider>
    </SocketProvider>
  );
}

function StaffGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!isStaffRole(user?.role)) return <Navigate to="/chat" replace />;
  return <>{children}</>;
}

function AdminGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== 'admin') return <Navigate to="/chat" replace />;
  return <>{children}</>;
}

function NotFoundPage() {
  return (
    <div className="not-found-page">
      <div className="not-found-mark">
        <img src={publicAsset('brand/hearth-icon.svg')} alt="" />
      </div>
      <p className="not-found-code">404</p>
      <h1>这个页面不存在</h1>
      <p>它可能已经移动，或者链接输入有误。</p>
      <Button variant="primary" onClick={() => window.location.assign(import.meta.env.BASE_URL)}>
        回到 Hearth
      </Button>
    </div>
  );
}

function routeFromNotificationLink(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.startsWith('#/')) return value.slice(1);
  if (value.startsWith('/')) return value;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return `/${value}`;
  try {
    const target = new URL(value);
    const server = new URL(PUBLIC_BASE);
    if (target.origin !== server.origin) return null;
    const prefix = server.pathname.replace(/\/+$/, '');
    let pathname = target.pathname;
    if (prefix) {
      if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;
      pathname = pathname.slice(prefix.length) || '/';
    }
    if (target.hash.startsWith('#/')) return target.hash.slice(1);
    return `${pathname}${target.search}${target.hash}`;
  } catch {
    return null;
  }
}

export function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const backDepthRef = useRef(0);

  // 原生外壳的返回键无法感知 SPA 路由栈；把 PUSH/POP 深度上报给 bridge。
  useEffect(() => {
    if (navigationType === 'PUSH') backDepthRef.current += 1;
    else if (navigationType === 'POP') backDepthRef.current = Math.max(0, backDepthRef.current - 1);
    const bridge = window.hearthShell || window.HearthShell;
    bridge?.setBackDepth?.(backDepthRef.current);
  }, [location.key, navigationType]);

  useEffect(() => {
    window.__hearthOpenLink = (link: string) => {
      const route = routeFromNotificationLink(link);
      if (route) navigate(route);
    };
    window.__hearthGoBack = () => navigate(-1);
    // 鸿蒙壳把启动时收到的通知链接暂存，SPA 挂载后主动拉取，避免 2 秒轮询窗口。
    const bridge = window.hearthShell || window.HearthShell;
    const pending = bridge?.takePendingLink?.();
    if (pending) window.__hearthOpenLink(pending);
    return () => {
      delete window.__hearthOpenLink;
      delete window.__hearthGoBack;
    };
  }, [navigate]);

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />

      <Route element={<ProtectedShell />}>
        <Route index element={<Navigate to="/chat" replace />} />
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/guide/cloudflare" element={<GuidePage />} />
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/feedback" element={<FeedbackListPage />} />
        <Route path="/feedback/:id" element={<FeedbackDetailPage />} />
        <Route path="/forum" element={<ForumListPage />} />
        <Route path="/forum/:id" element={<ForumThreadPage />} />
        <Route path="/groups" element={<GroupDirectoryPage />} />
        <Route path="/projects" element={<StaffGate><ProjectsListPage /></StaffGate>} />
        <Route path="/projects/:id" element={<StaffGate><ProjectDetailPage /></StaffGate>} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/bots" element={<AgentsPage />} />
        <Route path="/agents" element={<Navigate to="/bots" replace />} />
        <Route
          path="/admin"
          element={
            <AdminGate>
              <AdminPage />
            </AdminGate>
          }
        />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
