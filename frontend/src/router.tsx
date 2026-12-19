import type { RouteObject } from 'react-router'

import { HomePage } from './pages/HomePage'
import { HouseholdsPage } from './pages/admin/HouseholdsPage'
import { ImportGuestsPage } from './pages/admin/ImportGuestsPage'
import { LoginPage } from './pages/admin/LoginPage'
import { RequireAdmin } from './pages/admin/RequireAdmin'

export const routes: RouteObject[] = [
  { path: '/', element: <HomePage /> },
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
