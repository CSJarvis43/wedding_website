import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useNavigate } from 'react-router'

import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ApiError, apiPost } from '@/lib/api'
import { resetHousehold } from '@/lib/household'

import { AdminLayout } from './AdminLayout'

function errorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) {
    return 'Invalid email or password.'
  }
  if (error instanceof ApiError && error.status === 429) {
    return 'Too many failed attempts. Try again in 15 minutes.'
  }
  return 'Something went wrong. Try again.'
}

export function LoginPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const login = useMutation({
    mutationFn: () => apiPost('/api/admin/login', { email, password }),
    onSuccess: async () => {
      // Claims cached from a household link in this browser must not flash on the registry.
      await resetHousehold(queryClient)
      navigate('/admin')
    },
  })

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    // The button keeps focus while pending, so Enter can still reach the form.
    if (login.isPending) return
    login.mutate()
  }

  return (
    <AdminLayout>
      <div className="mx-auto max-w-sm">
        <h1 className="text-[34px] md:text-5xl">Log in</h1>
        <form className="mt-8 flex flex-col gap-5" onSubmit={onSubmit}>
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-describedby={login.isError ? 'login-error' : undefined}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby={login.isError ? 'login-error' : undefined}
            />
          </div>
          {login.isError && (
            <ErrorNote id="login-error" role="alert">
              {errorMessage(login.error)}
            </ErrorNote>
          )}
          <Button
            type="submit"
            pending={login.isPending}
            pendingLabel="Logging in…"
          >
            Log in
          </Button>
        </form>
      </div>
    </AdminLayout>
  )
}
