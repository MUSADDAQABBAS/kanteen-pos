import * as React from 'react'
import { useAuth, useMe } from '@/auth/AuthProvider'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { titleCase } from '@/lib/format'
import { fieldErrors, useAction } from '@/lib/hooks'

export function AccountPage() {
  const me = useMe()
  const { refresh } = useAuth()
  const [pw, setPw] = React.useState({ current_password: '', new_password: '' })
  const [pin, setPin] = React.useState({ password: '', pin: '' })
  const changePw = useAction((b: typeof pw) => api('auth/me/password/', { method: 'POST', body: b }), {
    success: 'Password changed', onSuccess: () => setPw({ current_password: '', new_password: '' }),
  })
  const changePin = useAction((b: typeof pin) => api('auth/me/pin/', { method: 'POST', body: b }), {
    success: 'PIN saved', onSuccess: () => { setPin({ password: '', pin: '' }); void refresh() },
  })
  const pwErr = fieldErrors(changePw.error)
  const pinErr = fieldErrors(changePin.error)
  return (
    <>
      <PageHeader title="My account" description={`${me.name} · ${titleCase(me.role)} · ${me.role === 'owner' ? 'All outlets' : me.outlets.map((o) => o.name).join(', ')}`} />
      <div className="grid max-w-4xl gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Change password</CardTitle></CardHeader>
          <CardBody>
            <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); changePw.mutate(pw) }}>
              <Field label="Current password" htmlFor="cp" error={pwErr.current_password}>
                <Input id="cp" type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} />
              </Field>
              <Field label="New password" htmlFor="np" hint="At least 8 characters, not only digits." error={pwErr.new_password}>
                <Input id="np" type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />
              </Field>
              <Button type="submit" className="justify-self-start" loading={changePw.isPending} disabled={!pw.current_password || !pw.new_password}>Change password</Button>
            </form>
          </CardBody>
        </Card>
        {me.role !== 'cashier' && (
          <Card>
            <CardHeader><CardTitle>Approval PIN</CardTitle></CardHeader>
            <CardBody>
              <p className="mb-3 text-sm text-muted-foreground">
                Cashiers ask for your PIN to approve voids, refunds and large discounts. {me.has_pin ? 'A PIN is set.' : 'You have not set a PIN yet.'}
              </p>
              <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); changePin.mutate(pin) }}>
                <Field label="New PIN (4–6 digits)" htmlFor="pin" error={pinErr.pin}>
                  <Input id="pin" type="password" inputMode="numeric" maxLength={6} autoComplete="off" value={pin.pin} onChange={(e) => setPin({ ...pin, pin: e.target.value.replace(/\D/g, '') })} />
                </Field>
                <Field label="Your password" htmlFor="pp" error={pinErr.password}>
                  <Input id="pp" type="password" autoComplete="current-password" value={pin.password} onChange={(e) => setPin({ ...pin, password: e.target.value })} />
                </Field>
                <Button type="submit" className="justify-self-start" loading={changePin.isPending} disabled={pin.pin.length < 4 || !pin.password}>Save PIN</Button>
              </form>
            </CardBody>
          </Card>
        )}
      </div>
    </>
  )
}
