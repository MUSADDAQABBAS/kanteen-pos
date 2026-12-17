import * as React from 'react'
import { useMe } from '@/auth/AuthProvider'
import { ErrorState } from '@/components/ui/states'
import { sync } from '@/offline/sync'
import { useBinding, useBootstrap, useCatalogue } from './data'
import { pushHolds } from './dialogs'
import { PrintHost } from './Receipt'
import { SaleScreen } from './SaleScreen'
import { OpenShift, ShiftBusy, TerminalSetup } from './Setup'

function Spinner() {
  return (
    <div className="flex h-full items-center justify-center" role="status" aria-label="Loading">
      <span className="size-6 animate-spin rounded-full border-2 border-primary border-r-transparent" />
    </div>
  )
}

export function PosPage() {
  const me = useMe()
  const [binding, setBinding] = useBinding()
  const terminalId = binding?.terminalId ?? null
  const boot = useBootstrap(terminalId)
  const { catalogue, refresh } = useCatalogue(terminalId)
  React.useEffect(() => {
    sync.start()
    const t = setInterval(() => void pushHolds(), 60000)
    void pushHolds()
    return () => clearInterval(t)
  }, [])

  if (binding === undefined) return <Spinner />
  if (binding === null) return <TerminalSetup onBind={(b) => void setBinding(b)} />
  if (!me.outlets.some((o) => o.id === binding.outletId)) {
    return <TerminalSetup onBind={(b) => void setBinding(b)} />
  }
  if (boot.loading && !boot.data) return <Spinner />
  if (!boot.data) return <ErrorState error={boot.error} onRetry={() => void boot.reload()} className="h-full" />
  const data = boot.data
  const shift = data.shift
  const changeTerminal = () => void setBinding(null)
  let screen: React.ReactNode
  if (!shift) {
    screen = <OpenShift boot={data} offline={boot.offline} onChangeTerminal={changeTerminal} onOpened={(s) => void boot.update({ shift: s })} />
  } else if (shift.user !== me.id) {
    screen = <ShiftBusy shift={shift} onChangeTerminal={changeTerminal} />
  } else {
    screen = <SaleScreen boot={data} catalogue={catalogue} onRefreshCatalogue={refresh} onShiftClosed={() => void boot.reload()} />
  }
  return (
    <>
      {screen}
      <PrintHost settings={data.settings} />
    </>
  )
}
