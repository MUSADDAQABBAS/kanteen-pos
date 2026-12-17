import { createColumnHelper, tableFeatures, useTable, type RowData } from '@tanstack/react-table'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react'
import * as React from 'react'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import { EmptyState, ErrorState, LoadingRows } from './ui/states'

export interface Col<T> {
  id: string
  header: React.ReactNode
  cell: (row: T) => React.ReactNode
  /** Numbers are right-aligned. */
  align?: 'left' | 'right' | 'center'
  /** Server ordering field; makes the header clickable. */
  sortKey?: string
  className?: string
  /** Hide below this breakpoint. */
  hideBelow?: 'sm' | 'md' | 'lg'
}

const features = tableFeatures({})

interface Props<T extends RowData> {
  columns: Col<T>[]
  data: T[] | undefined
  rowKey: (row: T) => string | number
  loading?: boolean
  error?: unknown
  onRetry?: () => void
  empty?: React.ReactNode
  onRowClick?: (row: T) => void
  rowClassName?: (row: T) => string | undefined
  ordering?: string
  onOrderingChange?: (ordering: string) => void
  page?: number
  pageSize?: number
  total?: number
  onPageChange?: (page: number) => void
  footer?: React.ReactNode
  dense?: boolean
  className?: string
}

const hide = { sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell' }
const alignCls = { left: 'text-left', right: 'text-right num', center: 'text-center' }

export function DataTable<T extends RowData>(props: Props<T>) {
  const { columns, data, rowKey, loading, error, onRetry, empty, onRowClick, rowClassName, ordering, onOrderingChange,
    page = 1, pageSize = 50, total, onPageChange, footer, dense, className } = props
  const colById = React.useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns])
  const tableColumns = React.useMemo(() => {
    const helper = createColumnHelper<typeof features, T>()
    return helper.columns(columns.map((c) => helper.display({ id: c.id, header: () => c.header, cell: (ctx) => c.cell(ctx.row.original) })))
  }, [columns])
  const rows = React.useMemo(() => data ?? [], [data])
  const table = useTable({ features, columns: tableColumns, data: rows, getRowId: (row: T) => String(rowKey(row)) })

  const sortState = (key?: string) => (!key || !ordering ? null : ordering === key ? 'asc' : ordering === `-${key}` ? 'desc' : null)
  const pages = total !== undefined ? Math.max(1, Math.ceil(total / pageSize)) : 1

  return (
    <div className={cn('min-w-0', className)}>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id} className="border-b border-border">
                {group.headers.map((header) => {
                  const col = colById.get(header.column.id)
                  const s = sortState(col?.sortKey)
                  const align = col?.align ?? 'left'
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={s === 'asc' ? 'ascending' : s === 'desc' ? 'descending' : undefined}
                      className={cn('bg-surface-2 px-3 py-2 text-[12px] font-semibold text-muted-foreground uppercase tracking-wide whitespace-nowrap', alignCls[align], col?.hideBelow && hide[col.hideBelow], col?.className)}
                    >
                      {col?.sortKey && onOrderingChange ? (
                        <button
                          type="button"
                          className={cn('inline-flex items-center gap-1 uppercase hover:text-foreground', align === 'right' && 'flex-row-reverse')}
                          onClick={() => onOrderingChange(s === 'asc' ? `-${col.sortKey}` : col.sortKey!)}
                        >
                          <table.FlexRender header={header} />
                          {s === 'asc' ? <ArrowUp className="size-3" /> : s === 'desc' ? <ArrowDown className="size-3" /> : null}
                        </button>
                      ) : (
                        <table.FlexRender header={header} />
                      )}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          {!loading && !error && rows.length > 0 && (
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  className={cn('border-b border-border last:border-0', onRowClick && 'cursor-pointer hover:bg-surface-2', rowClassName?.(row.original))}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                  onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(row.original) } : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                >
                  {row.getAllCells().map((cell) => {
                    const col = colById.get(cell.column.id)
                    return (
                      <td key={cell.id} className={cn('px-3 align-middle', dense ? 'py-1.5' : 'py-2.5', alignCls[col?.align ?? 'left'], col?.hideBelow && hide[col.hideBelow], col?.className)}>
                        <table.FlexRender cell={cell} />
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          )}
          {footer && !loading && !error && rows.length > 0 && <tfoot className="border-t-2 border-border-strong font-semibold">{footer}</tfoot>}
        </table>
      </div>
      {loading && <LoadingRows />}
      {!loading && error ? <ErrorState error={error} onRetry={onRetry} /> : null}
      {!loading && !error && rows.length === 0 && (empty ?? <EmptyState title="Nothing here yet" />)}
      {onPageChange && total !== undefined && total > pageSize && (
        <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-[13px] text-muted-foreground">
          <span className="num">
            {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
          </span>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)} aria-label="Previous page">
              <ChevronLeft />
            </Button>
            <span className="num px-1">
              Page {page} of {pages}
            </span>
            <Button variant="ghost" size="icon-sm" disabled={page >= pages} onClick={() => onPageChange(page + 1)} aria-label="Next page">
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
