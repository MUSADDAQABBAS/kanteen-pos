import { Navigate, Outlet, createBrowserRouter, useLocation } from 'react-router'
import { useAuth } from '@/auth/AuthProvider'
import { AppShell } from '@/components/layout/AppShell'
import { homePath } from '@/components/layout/nav'
import { ErrorState } from '@/components/ui/states'
import type { Me } from '@/lib/types'
import { AccountPage } from '@/pages/AccountPage'
import { AuditLogPage } from '@/pages/AuditLogPage'
import { LoginPage } from '@/pages/LoginPage'
import { RegisterPage } from '@/pages/RegisterPage'
import { SettingsPage } from '@/pages/settings/SettingsPage'
import { ProductsPage } from '@/pages/products/ProductsPage'
import { PurchasesPage } from '@/pages/purchases/PurchasesPage'
import { ReceivePage } from '@/pages/purchases/ReceivePage'
import { SuppliersPage } from '@/pages/purchases/SuppliersPage'
import { StockPage } from '@/pages/stock/StockPage'
import { PosPage } from '@/pos/PosPage'
import { DashboardPage } from '@/pages/dashboard/DashboardPage'
import { CustomersPage } from '@/pages/money/CustomersPage'
import { ExpensesPage } from '@/pages/money/ExpensesPage'
import { ReportsPage } from '@/pages/money/ReportsPage'
import { SalesPage } from '@/pages/sales/SalesPage'
import { ShiftsPage } from '@/pages/sales/ShiftsPage'
import { SyncIssuesPage } from '@/pages/sales/SyncIssuesPage'

function FullScreenLoading() {
  return (
    <div className="flex h-full items-center justify-center" role="status" aria-label="Loading">
      <span className="size-6 animate-spin rounded-full border-2 border-primary border-r-transparent" />
    </div>
  )
}

function RequireAuth() {
  const { me, loading, error } = useAuth()
  const location = useLocation()
  if (loading) return <FullScreenLoading />
  if (error && !me) return <ErrorState error={error} onRetry={() => window.location.reload()} className="h-full" />
  if (!me) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  return <Outlet />
}

function Allow({ when }: { when: (me: Me) => boolean }) {
  const { me } = useAuth()
  if (!me || !when(me)) return <Navigate to={me ? homePath(me) : '/login'} replace />
  return <Outlet />
}

function Home() {
  const { me } = useAuth()
  return <Navigate to={me ? homePath(me) : '/login'} replace />
}

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  {
    element: <RequireAuth />,
    children: [
      { path: 'pos', element: <PosPage /> },
      {
        element: <AppShell />,
        children: [
          { index: true, element: <Home /> },
          { path: 'account', element: <AccountPage /> },
          { path: 'products', element: <ProductsPage /> },
          { element: <Allow when={(me) => me.permissions.back_office} />, children: [
            { path: 'dashboard', element: <DashboardPage /> },
            { path: 'stock', element: <StockPage /> },
            { path: 'purchases', element: <PurchasesPage /> },
            { path: 'purchases/new', element: <ReceivePage /> },
            { path: 'suppliers', element: <SuppliersPage /> },
            { path: 'sales', element: <SalesPage /> },
            { path: 'shifts', element: <ShiftsPage /> },
            { path: 'sync-issues', element: <SyncIssuesPage /> },
            { path: 'expenses', element: <ExpensesPage /> },
            { path: 'customers', element: <CustomersPage /> },
            { path: 'reports', element: <ReportsPage /> },
          ] },
          { element: <Allow when={(me) => me.role === 'owner'} />, children: [
            { path: 'settings', element: <SettingsPage /> },
            { path: 'audit', element: <AuditLogPage /> },
          ] },
          { path: '*', element: <Home /> },
        ],
      },
    ],
  },
])
