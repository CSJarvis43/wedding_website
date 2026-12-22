import type { RouteObject } from 'react-router'

import { GuestLayout } from './components/layout/GuestLayout'
import { AddressPage } from './pages/AddressPage'
import { HomePage } from './pages/HomePage'
import { NotFoundPage } from './pages/NotFoundPage'
import { OpenLinkPage } from './pages/OpenLinkPage'
import { RegistryPage } from './pages/RegistryPage'
import { WelcomePage } from './pages/WelcomePage'
import { HouseholdPage } from './pages/admin/HouseholdPage'
import { HouseholdsPage } from './pages/admin/HouseholdsPage'
import { ImportGuestsPage } from './pages/admin/ImportGuestsPage'
import { ImportPostablePage } from './pages/admin/ImportPostablePage'
import { LoginPage } from './pages/admin/LoginPage'
import { RegistryAdminPage } from './pages/admin/RegistryAdminPage'
import { RemovedPage } from './pages/admin/RemovedPage'
import { RequireAdmin } from './pages/admin/RequireAdmin'

export const routes: RouteObject[] = [
  // Guest pages share the guest layout (header, collage panes on desktop, footer).
  {
    element: <GuestLayout />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/welcome', element: <WelcomePage /> },
      { path: '/address', element: <AddressPage /> },
      { path: '/registry', element: <RegistryPage /> },
      // Unknown URLs (and pages linked before they exist) keep the guest frame.
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  // A household's personal link. Outside the guest layout, so the collage, header and footer
  // load nothing while the token is in the URL. /h/<token>/<page> opens the same way, then
  // goes to its page.
  { path: '/h/:token', element: <OpenLinkPage /> },
  { path: '/h/:token/:page', element: <OpenLinkPage /> },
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
    path: '/admin/households/:id',
    element: (
      <RequireAdmin>
        <HouseholdPage />
      </RequireAdmin>
    ),
  },
  {
    path: '/admin/removed',
    element: (
      <RequireAdmin>
        <RemovedPage />
      </RequireAdmin>
    ),
  },
  {
    path: '/admin/registry',
    element: (
      <RequireAdmin>
        <RegistryAdminPage />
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
  {
    path: '/admin/import/postable',
    element: (
      <RequireAdmin>
        <ImportPostablePage />
      </RequireAdmin>
    ),
  },
]
