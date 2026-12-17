import * as React from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { useAuth } from '@/auth/AuthProvider'
import { LogoMark } from '@/components/Logo'
import { homePath } from '@/components/layout/nav'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { Alert } from '@/components/ui/states'
import { api, errorMessage } from '@/lib/api'
import type { Me } from '@/lib/types'

export function LoginPage() {
  const { me, setMe } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [username, setUsername] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)

  if (me) return <Navigate to={homePath(me)} replace />

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const user = await api<Me>('auth/login/', { method: 'POST', body: { username: username.trim(), password } })
      setMe(user)
      const from = (location.state as { from?: string } | null)?.from
      navigate(from && from !== '/login' ? from : homePath(user), { replace: true })
    } catch (err) {
      setError(errorMessage(err))
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <LogoMark className="size-11" />
          <div>
            <h1 className="text-xl font-semibold tracking-tight">CampusMart</h1>
            <p className="text-sm text-muted-foreground">Sign in to the point of sale</p>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-lg border border-border bg-surface p-6" noValidate>
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="Username" htmlFor="username">
            <Input id="username" autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} className="h-11" required />
          </Field>
          <Field label="Password" htmlFor="password">
            <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-11" required />
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!username || !password}>
            Sign in
          </Button>
        </form>
        <p className="mt-4 text-center text-sm text-muted-foreground">New staff member? <Link to="/register" className="font-medium text-primary underline-offset-4 hover:underline">Request an account</Link></p>
        <p className="mt-1 text-center text-[12px] text-muted-foreground">Forgot your password? Ask the owner to reset it.</p>
      </div>
    </div>
  )
}
