import { useState, useEffect, useMemo, useRef } from 'react';
import {
  ChevronUp, ChevronDown, ChevronsUpDown, ChevronLeft, ChevronRight,
  Search, SlidersHorizontal, Download, X,
} from 'lucide-react';
import { useAnimatedSort } from './MotionPrimitives';

export interface Column<T> {
  key: keyof T | string;
  header: string | React.ReactNode;
  render?: (row: T) => React.ReactNode;
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  width?: string;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  keyField: keyof T;
  loading?: boolean;
  emptyTitle?: string;
  emptyMessage?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  showToolbar?: boolean;
  selectable?: boolean;
  bulkActions?: { label: string; icon?: React.ElementType; danger?: boolean; onClick: (selected: T[]) => void }[];
  pageSize?: number;
  toolbar?: React.ReactNode;
  onRowClick?: (row: T) => void;
  rowClassName?: (row: T) => string;
  // Server-side support
  serverPagination?: boolean;
  totalRecords?: number;
  currentPage?: number;
  onPageChange?: (page: number) => void;
  onSearchChange?: (search: string) => void;
  exportable?: boolean;
  exportFilename?: string;
}

type SortDir = 'asc' | 'desc' | null;

const SKELETON_ROWS = 6;

function SkeletonRow({ cols }: { cols: number }) {
  return (
    <tr>
      <td className="py-3.5 px-4 border-b border-line dark:border-white/5">
        <div className="skeleton h-4 w-4 rounded" />
      </td>
      {Array.from({ length: cols }).map((_, i) => (
        <td key={i} className="py-3.5 px-4 border-b border-line dark:border-white/5">
          <div className={`skeleton h-3.5 rounded ${i === 0 ? 'w-32' : 'w-20'}`} />
        </td>
      ))}
    </tr>
  );
}

export function DataTable<T extends object>({
  columns, data, keyField, loading = false,
  emptyTitle = 'No records found', emptyMessage = 'No data matches your current filters.',
  searchable = true, searchPlaceholder = 'Search…', bulkActions = [],
  showToolbar = true, selectable = true,
  pageSize = 15, toolbar, onRowClick, rowClassName,
  serverPagination = false, totalRecords = 0, currentPage = 1, onPageChange, onSearchChange,
  exportable = true, exportFilename = 'export.csv'
}: DataTableProps<T>) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>(null);
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);

  const getKey = (row: T) => String(row[keyField]);

  // Filter
  const filtered = useMemo(() => {
    if (!search.trim()) return data;
    const q = search.toLowerCase();
    return data.filter(row =>
      columns.some(col => {
        const val = (row as Record<string, unknown>)[col.key as string];
        return val != null && String(val).toLowerCase().includes(q);
      })
    );
  }, [data, search, columns]);

  // Sort
  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const sorted = useMemo(() => {
    if (!sortKey || !sortDir) return filtered;
    const colDef = columns.find((c) => String(c.key) === sortKey);
    return [...filtered].sort((a, b) => {
      const av = colDef?.sortValue
        ? colDef.sortValue(a)
        : ((a as Record<string, unknown>)[sortKey] as string | number);
      const bv = colDef?.sortValue
        ? colDef.sortValue(b)
        : ((b as Record<string, unknown>)[sortKey] as string | number);
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortDir === 'asc' ? av - bv : bv - av;
      }
      const cmp = String(av ?? '').localeCompare(String(bv ?? ''), undefined, { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [filtered, sortKey, sortDir, columns]);

  // Paginate
  const isServer = serverPagination;
  const activeData = isServer ? data : sorted;
  
  const activeTotalPages = isServer 
    ? Math.max(1, Math.ceil(totalRecords / pageSize)) 
    : Math.max(1, Math.ceil(sorted.length / pageSize));
    
  const activePage = isServer ? currentPage : page;
  
  const paginated = isServer 
    ? activeData 
    : sorted.slice((page - 1) * pageSize, page * pageSize);

  const { capturePositions } = useAnimatedSort(tbodyRef, [sortKey, sortDir, activePage, search]);

  useEffect(() => { 
    if (!isServer) setPage(1); 
  }, [search, sortKey, sortDir, isServer]);
  
  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearch(e.target.value);
    if (onSearchChange) onSearchChange(e.target.value);
  };

  const toggleSort = (key: string) => {
    capturePositions();
    if (sortKey !== key) { setSortKey(key); setSortDir('asc'); return; }
    if (sortDir === 'asc') { setSortDir('desc'); return; }
    setSortKey(null); setSortDir(null);
  };

  const toggleRow = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selected.size === paginated.length) { setSelected(new Set()); }
    else { setSelected(new Set(paginated.map(getKey))); }
  };

  const selectedRows = data.filter(r => selected.has(getKey(r)));
  const hasSelection = selected.size > 0;

  const exportCsv = () => {
    const rows = sorted.length > 0 ? sorted : data;
    if (rows.length === 0) return;
    const visibleCols = columns.filter(col => col.key !== 'actions');
    const esc = (v: unknown) => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      visibleCols.map(col => esc(String(col.header ?? ''))).join(','),
      ...rows.map(row =>
        visibleCols
          .map(col => {
            const raw = (row as Record<string, unknown>)[col.key as string];
            if (col.render) {
              const rendered = col.render(row);
              if (typeof rendered === 'string' || typeof rendered === 'number') return rendered;
            }
            return raw;
          })
          .map(esc)
          .join(',')
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportFilename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const SortIcon = ({ col }: { col: Column<T> }) => {
    if (!col.sortable) return null;
    const key = String(col.key);
    const active = sortKey === key;
    if (!active) return <ChevronsUpDown size={12} className="opacity-35 ml-1 transition-opacity group-hover:opacity-70" aria-hidden="true" />;
    return (
      <span
        className="inline-flex items-center justify-center w-4 h-4 rounded ml-1 transition-transform duration-200"
        style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
      >
        {sortDir === 'asc'
          ? <ChevronUp size={11} aria-hidden="true" />
          : <ChevronDown size={11} aria-hidden="true" />}
      </span>
    );
  };

  return (
    <div className="section-card">
      {/* Toolbar */}
      {showToolbar && (
      <div className="flex items-center gap-3 px-4 py-3 border-b border-line dark:border-white/5 flex-wrap">
        {searchable && (
          <div className="relative flex-1 min-w-[140px] sm:min-w-[200px] max-w-xs">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={handleSearchChange}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder || 'Search'}
              className="input pl-10 h-8 text-xs"
            />
            {search && (
              <button onClick={() => handleSearchChange({ target: { value: '' } } as any)} aria-label="Clear search" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink dark:hover:text-white">
                <X size={13} />
              </button>
            )}
          </div>
        )}
        <div className="flex items-center gap-2 ml-auto">
          {toolbar}
          <button
            onClick={() => setShowFilters(f => !f)}
            aria-pressed={showFilters}
            aria-label={showFilters ? 'Hide filters' : 'Show filters'}
            className={`btn-ghost py-1.5 px-3 text-xs ${showFilters ? 'bg-line/50 dark:bg-white/10 text-ink dark:text-white' : ''}`}
          >
            <SlidersHorizontal size={13} />
            Filters
          </button>
          {exportable && (
          <button onClick={exportCsv} className="btn-ghost py-1.5 px-3 text-xs" aria-label="Export as CSV">
            <Download size={13} />
            Export
          </button>
          )}
        </div>
      </div>
      )}

      {/* Bulk action bar */}
      {hasSelection && bulkActions.length > 0 && (
        <div className="flex items-center gap-3 px-4 py-2.5 bg-action-primary/5 dark:bg-white/5 border-b border-action-primary/20 dark:border-white/10 animate-slideDown">
          <span className="text-xs font-semibold text-action-primary dark:text-white">{selected.size} selected</span>
          <div className="flex items-center gap-2 ml-2">
            {bulkActions.map((action, i) => (
              <button
                key={i}
                onClick={() => { action.onClick(selectedRows); setSelected(new Set()); }}
                className={`btn-ghost text-xs py-1 px-2.5 ${action.danger ? 'text-danger hover:bg-danger-light dark:hover:bg-danger/20' : ''}`}
              >
                {action.icon && <action.icon size={12} />}
                {action.label}
              </button>
            ))}
          </div>
          <button onClick={() => setSelected(new Set())} className="ml-auto btn-ghost py-1 px-2 text-xs">
            <X size={12} />
            Clear
          </button>
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              {selectable && (
              <th className="w-10">
                <input
                  type="checkbox"
                  checked={paginated.length > 0 && selected.size === paginated.length}
                  onChange={toggleAll}
                  aria-label="Select all rows"
                  className="rounded border-line dark:border-white/20 accent-action-primary cursor-pointer"
                />
              </th>
              )}
              {columns.map(col => (
                <th
                  key={String(col.key)}
                  style={col.width ? { width: col.width } : {}}
                  onClick={() => col.sortable && toggleSort(col.key as string)}
                  className={col.sortable ? 'cursor-pointer select-none hover:text-ink dark:hover:text-white' : ''}
                >
                  <span className="inline-flex items-center gap-0.5">
                    {col.header}
                    <SortIcon col={col} />
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={tbodyRef}>
            {loading
              ? Array.from({ length: SKELETON_ROWS }).map((_, i) => (
                  <SkeletonRow key={i} cols={columns.length} />
                ))
              : paginated.length === 0
              ? (
                <tr>
                  <td colSpan={columns.length + (selectable ? 1 : 0)} className="py-16 text-center">
                    <div className="text-muted dark:text-white/40">
                      <Search size={28} className="mx-auto mb-3 opacity-30" />
                      <div className="text-sm font-semibold text-ink dark:text-white mb-1">{emptyTitle}</div>
                      <div className="text-xs">{emptyMessage}</div>
                    </div>
                  </td>
                </tr>
              )
              : paginated.map(row => {
                const id = getKey(row);
                return (
                  <tr
                    key={id}
                    data-flip-id={id}
                    onClick={() => onRowClick?.(row)}
                    className={`transition-colors ${onRowClick ? 'cursor-pointer hover:bg-surface-hover' : ''} ${selected.has(id) ? 'bg-action-primary/5 dark:bg-white/5' : ''} ${rowClassName?.(row) || ''}`}
                  >
                    {selectable && (
                    <td className="bg-white dark:bg-transparent" onClick={e => { e.stopPropagation(); toggleRow(id); }}>
                      <input
                        type="checkbox"
                        checked={selected.has(id)}
                        onChange={() => toggleRow(id)}
                        aria-label={`Select row ${id}`}
                        className="rounded border-line dark:border-white/20 accent-action-primary cursor-pointer"
                      />
                    </td>
                    )}
                    {columns.map(col => (
                      <td key={String(col.key)} className="dark:bg-transparent dark:text-white/80">
                        {col.render ? col.render(row) : String(row[col.key as keyof T] ?? '—')}
                      </td>
                    ))}
                  </tr>
                );
              })
            }
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {!loading && (isServer ? totalRecords > pageSize : sorted.length > pageSize) && (
        <div className="flex flex-wrap items-center justify-between px-4 py-3 border-t border-line dark:border-white/5 text-xs text-muted dark:text-white/50 gap-2">
          <span className="whitespace-nowrap">
            Showing {((activePage - 1) * pageSize) + 1}–{Math.min(activePage * pageSize, isServer ? totalRecords : sorted.length)} of {isServer ? totalRecords : sorted.length}
          </span>
          <div className="flex items-center gap-1 flex-wrap">
            <button
              onClick={() => isServer && onPageChange ? onPageChange(Math.max(1, activePage - 1)) : setPage(p => Math.max(1, p - 1))}
              disabled={activePage === 1}
              aria-label="Previous page"
              className="btn-ghost py-1 px-2 text-xs disabled:opacity-30"
            >
              <ChevronLeft size={13} />
            </button>
            {Array.from({ length: Math.min(5, activeTotalPages) }, (_, i) => {
              const p = activePage <= 3 ? i + 1 : activePage - 2 + i;
              if (p < 1 || p > activeTotalPages) return null;
              return (
                <button
                  key={p}
                  onClick={() => isServer && onPageChange ? onPageChange(p) : setPage(p)}
                  aria-label={`Go to page ${p}`}
                  aria-current={p === activePage ? 'page' : undefined}
                  className={`w-7 h-7 rounded-md text-xs font-medium transition-colors ${
                    p === activePage ? 'bg-action-primary text-white' : 'hover:bg-line/60 dark:hover:bg-white/10 text-ink dark:text-white'
                  }`}
                >
                  {p}
                </button>
              );
            })}
            <button
              onClick={() => isServer && onPageChange ? onPageChange(Math.min(activeTotalPages, activePage + 1)) : setPage(p => Math.min(activeTotalPages, p + 1))}
              disabled={activePage === activeTotalPages}
              aria-label="Next page"
              className="btn-ghost py-1 px-2 text-xs disabled:opacity-30"
            >
              <ChevronRight size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
