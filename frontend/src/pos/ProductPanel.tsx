import { Search, X } from 'lucide-react'
import * as React from 'react'
import { Kbd } from '@/components/ui/button'
import { fmtMoney } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Catalogue } from './data'
import type { PosProduct } from './types'

const QUICK = 'quick'
const ALL = 'all'

function Tile({ p, onAdd }: { p: PosProduct; onAdd: (p: PosProduct) => void }) {
  return (
    <button
      type="button"
      onClick={() => onAdd(p)}
      className="group flex h-[116px] flex-col overflow-hidden rounded-lg border border-border bg-surface text-left transition-colors hover:border-primary active:bg-primary-soft"
    >
      {p.image ? (
        <img src={p.image} alt="" loading="lazy" className="h-14 w-full object-cover" />
      ) : (
        <div className="flex h-14 w-full items-center justify-center bg-surface-2 text-lg font-semibold text-muted-foreground" aria-hidden>
          {p.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col justify-between px-2 py-1.5">
        <span className="line-clamp-2 text-[13px] font-medium leading-tight">{p.name}</span>
        <span className="num text-[13px] font-semibold text-primary">{fmtMoney(p.price)}</span>
      </div>
    </button>
  )
}

export function ProductPanel({ catalogue, onAdd, searchRef }: { catalogue: Catalogue | null; onAdd: (p: PosProduct) => void; searchRef: React.RefObject<HTMLInputElement | null> }) {
  const [tab, setTab] = React.useState<string>(QUICK)
  const [text, setText] = React.useState('')
  const products = React.useMemo(() => catalogue?.products ?? [], [catalogue])
  const term = text.trim().toLowerCase()
  const shown = React.useMemo(() => {
    if (term) {
      return products.filter((p) => p.name.toLowerCase().includes(term) || p.barcodes.some((b) => b.startsWith(term))).slice(0, 60)
    }
    if (tab === QUICK) return products.filter((p) => p.product_type === 'prepared')
    if (tab === ALL) return products
    return products.filter((p) => String(p.category) === tab)
  }, [products, term, tab])
  const add = (p: PosProduct) => {
    onAdd(p)
    setText('')
  }
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { setText(''); (e.target as HTMLInputElement).blur() }
    if (e.key === 'Enter') {
      e.preventDefault()
      const exact = catalogue?.byBarcode.get(text.trim())
      const pick = exact ?? shown[0]
      if (pick) add(pick)
    }
  }
  const tabs: [string, string][] = [[QUICK, 'Quick items'], ...(catalogue?.categories.map((c): [string, string] => [String(c.id), c.name]) ?? []), [ALL, 'All']]
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Products">
      <div className="flex items-center gap-2 border-b border-border bg-surface px-3 py-2.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input ref={searchRef} data-scan="native" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown}
            placeholder="Search by name or barcode" aria-label="Search products"
            className="h-12 w-full rounded-md border border-input bg-background pl-9 pr-20 text-[15px] focus-visible:outline-2 focus-visible:outline-ring" />
          <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
            {text ? <button type="button" className="rounded p-1 text-muted-foreground hover:bg-muted" onClick={() => setText('')} aria-label="Clear search"><X className="size-4" /></button> : <Kbd className="text-muted-foreground">F3</Kbd>}
          </div>
        </div>
      </div>
      {!term && (
        <div className="flex gap-1 overflow-x-auto border-b border-border bg-surface px-3" role="tablist" aria-label="Categories">
          {tabs.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={cn('-mb-px h-12 shrink-0 border-b-2 px-3 text-sm font-medium whitespace-nowrap', tab === id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto bg-background p-3">
        {!catalogue ? (
          <p className="p-6 text-center text-sm text-muted-foreground">Loading products…</p>
        ) : shown.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            {term ? <>No product matches “{text}”.</> : tab === QUICK ? <>No prepared items yet. Scan a barcode or pick a category.</> : <>No products in this category.</>}
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2">
            {shown.map((p) => <Tile key={p.id} p={p} onAdd={add} />)}
          </div>
        )}
      </div>
    </section>
  )
}
