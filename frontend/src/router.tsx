import type { RouteObject } from 'react-router'

import { HomePage } from './pages/HomePage'
import { LoginPage } from './pages/admin/LoginPage'

export const routes: RouteObject[] = [
  { path: '/', element: <HomePage /> },
  { path: '/admin/login', element: <LoginPage /> },
]
