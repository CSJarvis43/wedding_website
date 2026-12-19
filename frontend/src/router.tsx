import type { RouteObject } from 'react-router'

import { GuestLayout } from './components/layout/GuestLayout'
import { HomePage } from './pages/HomePage'
import { HouseholdsPage } from './pages/admin/HouseholdsPage'
import { ImportGuestsPage } from './pages/admin/ImportGuestsPage'
import { LoginPage } from './pages/admin/LoginPage'
import { RequireAdmin } from './pages/admin/RequireAdmin'

export const routes: RouteObject[] = [
  // Guest pages share the guest layout (header, collage panes on desktop, footer).
  {
    element: <GuestLayout />,
    children: [{ path: '/', element: <HomePage /> }],
  },
  // Admin pages use their own denser AdminLayout and never get the collage.
  { path: '/admin/login', element: <LoginPage /> },
  {
    path: '/admin',
    element: (
      <RequireAdmin>
        <HouseholdsPage />
      </RequireAdmin>
    ),
  },
  {
    path: '/admin/import',
    element: (
      <RequireAdmin>
        <ImportGuestsPage />
      </RequireAdmin>
    ),
  },
]
