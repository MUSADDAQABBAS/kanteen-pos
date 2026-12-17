import { CheckCircle2 } from 'lucide-react'
import * as React from 'react'
import { Link } from 'react-router'
import { LogoMark } from '@/components/Logo'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { Alert } from '@/components/ui/states'
import { api, errorMessage } from '@/lib/api'
import { fieldErrors } from '@/lib/hooks'

/** Public "request an account" form. The owner approves and sets the role before anyone can sign in. */
export function RegisterPage() {
  const [form, setForm] = React.useState({ display_name: '', username: '', phone: '', message: '', password: '', confirm: '' })
  const [error, setError] = React.useState<unknown>(null)
  const [busy, setBusy] = React.useState(false)
  const [done, setDone] = React.useState(false)
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value })
  const mismatch = form.confirm !== '' && form.confirm !== form.password
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (mismatch) return
    setBusy(true)
    setError(null)
    try {
      const { confirm: _c, ...body } = form
      await api('auth/register/', { method: 'POST', body })
      setDone(true)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }
  const errs = fieldErrors(error)
  return (
    <div className="flex min-h-full items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <LogoMark className="size-11" />
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Request an account</h1>
            <p className="text-sm text-muted-foreground">For CampusMart staff. The owner checks each request and sets up your access.</p>
          </div>
        </div>
        {done ? (
          <div className="space-y-4 rounded-lg border border-border bg-surface p-6 text-center">
            <CheckCircle2 className="mx-auto size-10 text-primary" aria-hidden />
            <p className="font-semibold">Request sent</p>
            <p className="text-sm text-muted-foreground">The owner will approve it and choose your outlet. Then sign in with username <strong>{form.username}</strong> and the password you chose.</p>
            <Button asChild className="w-full"><Link to="/login">Back to sign in</Link></Button>
          </div>
        ) : (
          <form onSubmit={submit} className="grid gap-4 rounded-lg border border-border bg-surface p-6" noValidate>
            {error !== null && !Object.keys(errs).length && <Alert tone="danger">{errorMessage(error)}</Alert>}
            <Field label="Full name" htmlFor="rg-n" error={errs.display_name} required><Input id="rg-n" autoFocus autoComplete="name" className="h-11" value={form.display_name} onChange={set('display_name')} /></Field>
            <Field label="Username" htmlFor="rg-u" hint="You will sign in with this. No spaces." error={errs.username} required>
              <Input id="rg-u" autoComplete="username" className="h-11" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value.trim() })} />
            </Field>
            <Field label="Phone" htmlFor="rg-p"><Input id="rg-p" type="tel" autoComplete="tel" className="h-11" value={form.phone} onChange={set('phone')} /></Field>
            <Field label="Which outlet and job?" htmlFor="rg-m" hint="Helps the owner set up your access."><Input id="rg-m" className="h-11" placeholder="e.g. Cashier at Science Block" value={form.message} onChange={set('message')} /></Field>
            <Field label="Password" htmlFor="rg-pw" hint="At least 8 characters, not only digits." error={errs.password} required>
              <Input id="rg-pw" type="password" autoComplete="new-password" className="h-11" value={form.password} onChange={set('password')} />
            </Field>
            <Field label="Repeat password" htmlFor="rg-pw2" error={mismatch ? 'Passwords do not match.' : undefined} required>
              <Input id="rg-pw2" type="password" autoComplete="new-password" className="h-11" value={form.confirm} onChange={set('confirm')} />
            </Field>
            <Button type="submit" size="lg" loading={busy} disabled={!form.display_name || !form.username || !form.password || form.confirm !== form.password}>Send request</Button>
            <p className="text-center text-sm text-muted-foreground">Already have an account? <Link to="/login" className="text-primary underline-offset-4 hover:underline">Sign in</Link></p>
          </form>
        )}
      </div>
    </div>
  )
}
