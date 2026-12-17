import { useSearchParams } from 'react-router'
import { PageHeader } from '@/components/layout/PageHeader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/misc'
import { BusinessTab } from './BusinessTab'
import { OutletsTab } from './OutletsTab'
import { TerminalsTab } from './TerminalsTab'
import { UsersTab } from './UsersTab'

const TABS = ['business', 'outlets', 'terminals', 'users'] as const

export function SettingsPage() {
  const [params, setParams] = useSearchParams()
  const tab = TABS.find((t) => t === params.get('tab')) ?? 'business'
  return (
    <>
      <PageHeader title="Settings" description="Business details, receipts, outlets, counters and staff." />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList className="mb-4">
          <TabsTrigger value="business">Business</TabsTrigger>
          <TabsTrigger value="outlets">Outlets</TabsTrigger>
          <TabsTrigger value="terminals">Terminals</TabsTrigger>
          <TabsTrigger value="users">Users</TabsTrigger>
        </TabsList>
        <TabsContent value="business"><BusinessTab /></TabsContent>
        <TabsContent value="outlets"><OutletsTab /></TabsContent>
        <TabsContent value="terminals"><TerminalsTab /></TabsContent>
        <TabsContent value="users"><UsersTab /></TabsContent>
      </Tabs>
    </>
  )
}
