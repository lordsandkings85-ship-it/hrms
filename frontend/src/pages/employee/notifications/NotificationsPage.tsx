import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Bell,
  BellOff,
  CalendarDays,
  CheckCheck,
  Clock,
  Info,
  Mail,
  MailOpen,
  Megaphone,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { useAuthStore } from '../../../store/useAuthStore';
import { notificationApi, type Notification } from '../../../api/client';
import { getNotificationTargetUrl } from '../../../utils/notificationRouter';
import { fmtDateShort, fmtDateTime, fmtTime12 } from '../../../utils/formatDate';
import { Spinner } from '../../../components/ui/Spinner';
import { EmptyState } from '../../../components/ui/EmptyState';
import { useToast } from '../../../components/ui/ToastProvider';

type StatusTab = 'all' | 'unread' | 'priority' | 'read';
type CategoryKey = 'all' | 'attendance' | 'leave' | 'announcements' | 'security' | 'finance' | 'general';

interface CategoryMeta {
  key: Exclude<CategoryKey, 'all'>;
  label: string;
  icon: React.ElementType;
  bgVar: string;
  colorVar: string;
  borderVar: string;
}

const CATEGORY_MAP: Record<Exclude<CategoryKey, 'all'>, CategoryMeta> = {
  attendance: {
    key: 'attendance',
    label: 'Attendance',
    icon: Clock,
    bgVar: 'var(--info-bg, rgba(37,99,235,0.1))',
    colorVar: 'var(--info-text, var(--info, #2563EB))',
    borderVar: 'var(--info-border, rgba(37,99,235,0.22))',
  },
  leave: {
    key: 'leave',
    label: 'Leave',
    icon: CalendarDays,
    bgVar: 'var(--success-bg, rgba(5,150,105,0.1))',
    colorVar: 'var(--success-text, var(--success, #059669))',
    borderVar: 'var(--success-border, rgba(5,150,105,0.22))',
  },
  announcements: {
    key: 'announcements',
    label: 'Announcements',
    icon: Megaphone,
    bgVar: 'var(--warning-bg, rgba(217,119,6,0.1))',
    colorVar: 'var(--warning-text, var(--warning, #D97706))',
    borderVar: 'var(--warning-border, rgba(217,119,6,0.22))',
  },
  security: {
    key: 'security',
    label: 'Security',
    icon: ShieldAlert,
    bgVar: 'var(--danger-bg, rgba(220,38,38,0.1))',
    colorVar: 'var(--danger-text, var(--danger, #DC2626))',
    borderVar: 'var(--danger-border, rgba(220,38,38,0.22))',
  },
  finance: {
    key: 'finance',
    label: 'Payroll & Claims',
    icon: Wallet,
    bgVar: 'var(--surface-alt)',
    colorVar: 'var(--action-primary)',
    borderVar: 'var(--border-strong)',
  },
  general: {
    key: 'general',
    label: 'General',
    icon: Info,
    bgVar: 'var(--surface-alt)',
    colorVar: 'var(--text-secondary)',
    borderVar: 'var(--border)',
  },
};

function resolveCategory(notif: Notification): CategoryMeta {
  const hay = `${notif.type || ''} ${notif.referenceType || ''} ${notif.title || ''} ${notif.message || ''}`.toLowerCase();
  if (hay.includes('security') || hay.includes('blocked') || hay.includes('device')) return CATEGORY_MAP.security;
  if (hay.includes('attendance') || hay.includes('regularization') || hay.includes('permission') || hay.includes('no work') || hay.includes('shift') || hay.includes('overtime') || hay.includes('correction')) {
    return CATEGORY_MAP.attendance;
  }
  if (hay.includes('leave') || hay.includes('compoff') || hay.includes('comp off') || hay.includes('holiday')) return CATEGORY_MAP.leave;
  if (hay.includes('announcement') || hay.includes('birthday') || hay.includes('anniversary')) return CATEGORY_MAP.announcements;
  if (hay.includes('payroll') || hay.includes('payslip') || hay.includes('loan') || hay.includes('advance') || hay.includes('travel') || hay.includes('expense')) {
    return CATEGORY_MAP.finance;
  }
  return CATEGORY_MAP.general;
}

function priorityStyle(priority?: string | null): { label: string; bg: string; color: string; border: string } {
  const p = (priority || 'normal').toLowerCase();
  if (p === 'urgent' || p === 'critical') {
    return {
      label: 'Urgent',
      bg: 'var(--danger-bg, rgba(220,38,38,0.1))',
      color: 'var(--danger-text, var(--danger, #DC2626))',
      border: 'var(--danger-border, rgba(220,38,38,0.24))',
    };
  }
  if (p === 'high' || p === 'warning') {
    return {
      label: p === 'warning' ? 'Warning' : 'High',
      bg: 'var(--warning-bg, rgba(217,119,6,0.1))',
      color: 'var(--warning-text, var(--warning, #D97706))',
      border: 'var(--warning-border, rgba(217,119,6,0.24))',
    };
  }
  return {
    label: p.charAt(0).toUpperCase() + p.slice(1),
    bg: 'var(--surface-alt)',
    color: 'var(--text-secondary)',
    border: 'var(--border)',
  };
}

function isHighPriority(priority?: string | null): boolean {
  const p = (priority || '').toLowerCase();
  return p === 'urgent' || p === 'critical' || p === 'high' || p === 'warning';
}

function formatRelativeTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  const diffMins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHrs = Math.floor(diffMins / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  return `${fmtDateShort(iso)} · ${fmtTime12(iso)}`;
}

function getDateBucket(iso: string): 'Today' | 'Yesterday' | 'Earlier' {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'Earlier';
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86_400_000;
  const t = d.getTime();
  if (t >= startToday) return 'Today';
  if (t >= startYesterday) return 'Yesterday';
  return 'Earlier';
}

export default function NotificationsPage() {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const toast = useToast();
  const userId = user?.id;

  const [tab, setTab] = useState<StatusTab>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryKey>('all');
  const [search, setSearch] = useState('');

  const {
    data: notifications = [],
    isLoading,
    isFetching,
    refetch,
  } = useQuery<Notification[]>({
    queryKey: ['notifications', 'mine', userId],
    queryFn: () => notificationApi.getMine({ limit: 200 }),
    enabled: !!userId,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['notifications', 'mine', userId] });
    queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count', userId] });
  };

  const markReadMutation = useMutation({
    mutationFn: (id: string) => notificationApi.markRead(id),
    onSuccess: invalidate,
    onError: (e: any) => toast.error(e?.message || 'Failed to mark notification read'),
  });

  const markUnreadMutation = useMutation({
    mutationFn: (id: string) => notificationApi.markUnread(id),
    onSuccess: invalidate,
    onError: (e: any) => toast.error(e?.message || 'Failed to mark notification unread'),
  });

  const markAllMutation = useMutation({
    mutationFn: () => notificationApi.markAllRead(),
    onSuccess: () => {
      invalidate();
      toast.success('All notifications marked as read');
    },
    onError: (e: any) => toast.error(e?.message || 'Failed to mark all as read'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => notificationApi.delete(id),
    onSuccess: () => {
      invalidate();
      toast.success('Notification removed');
    },
    onError: (e: any) => toast.error(e?.message || 'Failed to delete notification'),
  });

  const stats = useMemo(() => {
    let unread = 0;
    let priority = 0;
    let today = 0;
    for (const n of notifications) {
      if (!n.isRead) unread++;
      if (isHighPriority(n.priority)) priority++;
      if (getDateBucket(n.createdAt) === 'Today') today++;
    }
    return { total: notifications.length, unread, priority, today };
  }, [notifications]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notifications.filter((n) => {
      if (tab === 'unread' && n.isRead) return false;
      if (tab === 'read' && !n.isRead) return false;
      if (tab === 'priority' && !isHighPriority(n.priority)) return false;

      const cat = resolveCategory(n);
      if (categoryFilter !== 'all' && cat.key !== categoryFilter) return false;

      if (!q) return true;
      return (
        (n.title || '').toLowerCase().includes(q) ||
        (n.message || '').toLowerCase().includes(q) ||
        cat.label.toLowerCase().includes(q)
      );
    });
  }, [notifications, tab, categoryFilter, search]);

  const grouped = useMemo(() => {
    const buckets: Record<'Today' | 'Yesterday' | 'Earlier', Notification[]> = {
      Today: [],
      Yesterday: [],
      Earlier: [],
    };
    for (const n of filtered) {
      buckets[getDateBucket(n.createdAt)].push(n);
    }
    return (['Today', 'Yesterday', 'Earlier'] as const)
      .map((label) => ({ label, items: buckets[label] }))
      .filter((g) => g.items.length > 0);
  }, [filtered]);

  const hasActiveFilters = tab !== 'all' || categoryFilter !== 'all' || search.trim().length > 0;

  const handleOpenNotification = (notif: Notification) => {
    if (!notif.isRead) {
      markReadMutation.mutate(notif.id);
    }
    navigate(getNotificationTargetUrl(notif, user));
  };

  const resetFilters = () => {
    setTab('all');
    setCategoryFilter('all');
    setSearch('');
  };

  return (
    <div className="page-container max-w-5xl space-y-5">
      {/* Header Card */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4 min-w-0">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'var(--border-strong)',
                color: 'var(--action-primary)',
              }}
            >
              <Bell size={22} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                  Notifications
                </h1>
                {stats.unread > 0 && (
                  <span
                    className="px-2.5 py-0.5 rounded-full text-xs font-bold"
                    style={{
                      background: 'var(--danger-bg, rgba(220,38,38,0.1))',
                      color: 'var(--danger-text, var(--danger, #DC2626))',
                      border: '1px solid var(--danger-border, rgba(220,38,38,0.22))',
                    }}
                  >
                    {stats.unread} unread
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm mt-1 opacity-80" style={{ color: 'var(--text-secondary)' }}>
                Stay on top of attendance alerts, approval requests, and company updates.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => refetch()}
              disabled={isFetching}
              aria-label="Refresh notifications"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors hover:opacity-90 disabled:opacity-50"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
            {stats.unread > 0 && (
              <button
                type="button"
                onClick={() => markAllMutation.mutate()}
                disabled={markAllMutation.isPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{
                  background: 'var(--action-primary)',
                  color: 'var(--action-primary-text)',
                }}
              >
                <CheckCheck size={14} aria-hidden="true" />
                {markAllMutation.isPending ? 'Marking…' : 'Mark all read'}
              </button>
            )}
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5 pt-4 border-t" style={{ borderColor: 'var(--border)' }}>
          <button
            type="button"
            onClick={() => setTab('all')}
            className="text-left rounded-xl px-3.5 py-2.5 border cursor-pointer transition-colors"
            style={{
              background: tab === 'all' ? 'var(--surface-active)' : 'var(--surface-alt)',
              borderColor: tab === 'all' ? 'var(--border-strong)' : 'var(--border)',
            }}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Total
            </div>
            <div className="text-lg font-bold mt-0.5 tabular-nums" style={{ color: 'var(--text-primary)' }}>
              {stats.total}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTab('unread')}
            className="text-left rounded-xl px-3.5 py-2.5 border cursor-pointer transition-colors"
            style={{
              background: tab === 'unread' ? 'var(--surface-active)' : 'var(--surface-alt)',
              borderColor: tab === 'unread' ? 'var(--border-strong)' : 'var(--border)',
            }}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Unread
            </div>
            <div className="text-lg font-bold mt-0.5 tabular-nums" style={{ color: stats.unread > 0 ? 'var(--action-primary)' : 'var(--text-primary)' }}>
              {stats.unread}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTab('priority')}
            className="text-left rounded-xl px-3.5 py-2.5 border cursor-pointer transition-colors"
            style={{
              background: tab === 'priority' ? 'var(--surface-active)' : 'var(--surface-alt)',
              borderColor: tab === 'priority' ? 'var(--border-strong)' : 'var(--border)',
            }}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              High / Urgent
            </div>
            <div
              className="text-lg font-bold mt-0.5 tabular-nums"
              style={{ color: stats.priority > 0 ? 'var(--danger-text, var(--danger, #DC2626))' : 'var(--text-primary)' }}
            >
              {stats.priority}
            </div>
          </button>

          <div
            className="rounded-xl px-3.5 py-2.5 border"
            style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Today
            </div>
            <div className="text-lg font-bold mt-0.5 tabular-nums" style={{ color: 'var(--text-primary)' }}>
              {stats.today}
            </div>
          </div>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div
        className="rounded-2xl border p-3.5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div role="tablist" aria-label="Filter notifications by status" className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { key: 'all', label: `All (${stats.total})` },
              { key: 'unread', label: `Unread (${stats.unread})` },
              { key: 'priority', label: `Urgent & High (${stats.priority})` },
              { key: 'read', label: `Read (${Math.max(0, stats.total - stats.unread)})` },
            ] as const
          ).map((t) => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.key)}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors border"
                style={{
                  background: active ? 'var(--action-primary)' : 'transparent',
                  color: active ? 'var(--action-primary-text)' : 'var(--text-secondary)',
                  borderColor: active ? 'transparent' : 'var(--border)',
                }}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <div className="relative flex-1 sm:w-60">
            <Search
              size={14}
              aria-hidden="true"
              className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60 pointer-events-none"
              style={{ color: 'var(--text-secondary)' }}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search notifications…"
              aria-label="Search notifications"
              className="w-full pl-8 pr-8 py-1.5 rounded-xl border text-xs focus:outline-none"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-70 hover:opacity-100 cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as CategoryKey)}
            aria-label="Filter by category"
            className="px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer focus:outline-none"
            style={{
              background: 'var(--surface-alt)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="all">All Categories</option>
            <option value="attendance">Attendance</option>
            <option value="leave">Leave</option>
            <option value="announcements">Announcements</option>
            <option value="security">Security</option>
            <option value="finance">Payroll &amp; Claims</option>
            <option value="general">General</option>
          </select>
        </div>
      </div>

      {/* Feed Content */}
      {isLoading ? (
        <div
          className="rounded-2xl border py-16 flex flex-col items-center justify-center gap-3"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <Spinner size="md" />
          <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Loading notifications…
          </span>
        </div>
      ) : grouped.length === 0 ? (
        <div
          className="rounded-2xl border"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <EmptyState
            icon={BellOff}
            title={hasActiveFilters ? 'No matching notifications' : "You're all caught up"}
            description={
              hasActiveFilters
                ? 'Try clearing your search or switching status filters to view more notifications.'
                : 'New attendance, approval, and company announcements will appear here.'
            }
            action={
              hasActiveFilters ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer"
                  style={{
                    background: 'var(--surface-alt)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  Reset filters
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-5">
          {grouped.map((group) => (
            <section key={group.label} aria-label={group.label} className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
                  {group.label}
                </h2>
                <span className="text-[11px] font-semibold tabular-nums opacity-70" style={{ color: 'var(--text-secondary)' }}>
                  {group.items.length} {group.items.length === 1 ? 'item' : 'items'}
                </span>
              </div>

              <div
                className="rounded-2xl border divide-y divide-[var(--border)] overflow-hidden shadow-sm"
                style={{
                  background: 'var(--surface)',
                  borderColor: 'var(--border)',
                }}
              >
                {group.items.map((n) => {
                  const cat = resolveCategory(n);
                  const CatIcon = cat.icon;
                  const pStyle = priorityStyle(n.priority);
                  const isUnread = !n.isRead;

                  return (
                    <article
                      key={n.id}
                      className="group relative flex flex-col sm:flex-row sm:items-start justify-between gap-3 px-4 py-4 transition-colors hover:bg-[var(--surface-hover)]"
                      style={{
                        borderColor: 'var(--border)',
                        background: isUnread ? 'var(--surface-elevated)' : undefined,
                      }}
                    >
                      {/* Unread left accent bar */}
                      {isUnread && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-3 bottom-3 w-1 rounded-r-full"
                          style={{ background: 'var(--action-primary)' }}
                        />
                      )}

                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => handleOpenNotification(n)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleOpenNotification(n);
                          }
                        }}
                        className="flex items-start gap-3.5 min-w-0 flex-1 cursor-pointer rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        {/* Category icon */}
                        <div
                          className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border mt-0.5"
                          style={{
                            background: cat.bgVar,
                            color: cat.colorVar,
                            borderColor: cat.borderVar,
                          }}
                        >
                          <CatIcon size={18} aria-hidden="true" />
                        </div>

                        {/* Body */}
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap min-w-0">
                              {isUnread && (
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ background: 'var(--action-primary)' }}
                                  aria-label="Unread"
                                />
                              )}
                              <h3
                                className={`text-sm leading-snug ${isUnread ? 'font-bold' : 'font-medium'}`}
                                style={{ color: 'var(--text-primary)' }}
                              >
                                {n.title}
                              </h3>
                              <ArrowUpRight
                                size={14}
                                aria-hidden="true"
                                className="opacity-0 group-hover:opacity-80 transition-opacity shrink-0"
                                style={{ color: 'var(--text-secondary)' }}
                              />
                            </div>

                            <time
                              dateTime={n.createdAt}
                              title={fmtDateTime(n.createdAt)}
                              className="text-[11px] font-medium whitespace-nowrap shrink-0 opacity-75"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {formatRelativeTime(n.createdAt)}
                            </time>
                          </div>

                          {n.message && (
                            <p
                              className="text-xs sm:text-[13px] leading-relaxed max-w-3xl break-words opacity-90"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {n.message}
                            </p>
                          )}

                          <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold border"
                              style={{
                                background: cat.bgVar,
                                color: cat.colorVar,
                                borderColor: cat.borderVar,
                              }}
                            >
                              {cat.label}
                            </span>
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold border"
                              style={{
                                background: pStyle.bg,
                                color: pStyle.color,
                                borderColor: pStyle.border,
                              }}
                            >
                              {pStyle.label}
                            </span>
                            {isUnread && (
                              <span
                                className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold"
                                style={{
                                  background: 'var(--surface-active)',
                                  color: 'var(--action-primary)',
                                }}
                              >
                                New
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Row actions — sibling to clickable body to avoid nested interactive controls */}
                      <div className="flex items-center gap-1.5 shrink-0 sm:self-center pl-13 sm:pl-0">
                        <button
                          type="button"
                          onClick={() =>
                            isUnread
                              ? markReadMutation.mutate(n.id)
                              : markUnreadMutation.mutate(n.id)
                          }
                          aria-label={isUnread ? 'Mark as read' : 'Mark as unread'}
                          title={isUnread ? 'Mark as read' : 'Mark as unread'}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors hover:opacity-85"
                          style={{
                            background: 'var(--surface-alt)',
                            borderColor: 'var(--border)',
                            color: isUnread ? 'var(--action-primary)' : 'var(--text-secondary)',
                          }}
                        >
                          {isUnread ? (
                            <>
                              <MailOpen size={12} aria-hidden="true" />
                              <span>Mark read</span>
                            </>
                          ) : (
                            <>
                              <Mail size={12} aria-hidden="true" />
                              <span>Unread</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => deleteMutation.mutate(n.id)}
                          aria-label="Delete notification"
                          title="Delete notification"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors hover:opacity-85"
                          style={{
                            background: 'var(--danger-bg, rgba(220,38,38,0.08))',
                            borderColor: 'var(--danger-border, rgba(220,38,38,0.2))',
                            color: 'var(--danger-text, var(--danger, #DC2626))',
                          }}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                          <span className="hidden sm:inline">Delete</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
