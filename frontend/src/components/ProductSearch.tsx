import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import * as React from 'react'
import { inputClass } from '@/components/ui/input'
import { api, type Page } from '@/lib/api'
import { fmtMoney } from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import type { Product, ProductType } from '@/lib/types'
import { cn } from '@/lib/utils'

interface Props {
  onPick: (p: Product) => void
  types?: ProductType[]
  placeholder?: string
  autoFocus?: boolean
  className?: string
  id?: string
}

/** Search by name, SKU or exact barcode. Enter picks the first match, so scanning into it works too. */
export function ProductSearch({ onPick, types, placeholder = 'Search or scan a product', autoFocus, className, id }: Props) {
  const [text, setText] = React.useState('')
  const [open, setOpen] = React.useState(false)
  const [active, setActive] = React.useState(0)
  const q = useDebounced(text.trim(), 150)
  const results = useQuery({
    queryKey: ['product-search', q],
    queryFn: () => api<Page<Product>>('products/', { query: { q, is_active: true, page_size: 12 } }),
    enabled: q.length >= 1,
  })
  const items = (results.data?.results ?? []).filter((p) => !types || types.includes(p.product_type))
  const pick = (p: Product) => {
    onPick(p)
    setText('')
    setOpen(false)
    setActive(0)
  }
  const onKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Escape') setOpen(false)
    else if (e.key === 'Enter') {
      e.preventDefault()
      const term = text.trim()
      if (!term) return
      // Exact barcode first (scanners type fast; don't wait for the debounced search).
      try {
        const exact = await api<Product>('products/lookup/', { query: { code: term } })
        if (!types || types.includes(exact.product_type)) return pick(exact)
      } catch { /* not a barcode */ }
      const first = items[active]
      if (first) pick(first)
    }
  }
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        id={id}
        data-scan="native"
        className={cn(inputClass, 'pl-8')}
        placeholder={placeholder}
        value={text}
        autoFocus={autoFocus}
        autoComplete="off"
        role="combobox"
        aria-expanded={open && items.length > 0}
        aria-controls="product-search-list"
        onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
      />
      {open && q && (
        <ul id="product-search-list" role="listbox" className="absolute z-40 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-border bg-surface p-1 shadow-md">
          {results.isPending && <li className="px-2 py-1.5 text-sm text-muted-foreground">Searching…</li>}
          {!results.isPending && items.length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">No product matches “{q}”.</li>}
          {items.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === active}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}
                className={cn('flex w-full items-center justify-between gap-3 rounded px-2 py-1.5 text-left text-sm', i === active ? 'bg-muted' : 'hover:bg-muted')}>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{[p.sku, p.barcodes[0], p.unit_symbol].filter(Boolean).join(' · ')}</span>
                </span>
                {p.product_type !== 'ingredient' && <span className="num shrink-0 text-muted-foreground">{fmtMoney(p.sale_price)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
