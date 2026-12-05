'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import type { Notification } from '@r13/shared';
import { useMarkAllRead, useMarkRead, useNotifications } from '@/features/notifications/api';
import { useI18n } from '@/providers/i18n-provider';
import { Button } from '@/components/ui/button';
import { Pagination, Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { cn, formatRelative } from '@/lib/utils';

const TONE: Record<string, string> = {
  booking_confirmed: 'bg-success-600',
  booking_refused: 'bg-danger-600',
  booking_cancelled: 'bg-danger-600',
  arbitration_required: 'bg-warning-600',
  arbitration_opened: 'bg-warning-600',
  arbitration_resolved: 'bg-warning-600',
  booking_affected_by_maintenance: 'bg-warning-500',
  maintenance_reported: 'bg-warning-500',
  maintenance_updated: 'bg-warning-500',
  maintenance_reminder: 'bg-warning-600',
};

function NotificationItem({ n }: { n: Notification }) {
  const markRead = useMarkRead();
  const unread = !n.readAt;
  const content = (
    <div className="flex gap-3">
      <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', unread ? (TONE[n.type] ?? 'bg-brand-500') : 'bg-line')} />
      <div className="min-w-0 flex-1">
        <p className={cn('text-sm', unread ? 'font-semibold text-ink' : 'text-ink-2')}>{n.title}</p>
        <p className="mt-0.5 text-[13px] text-muted">{n.body}</p>
        <p className="mt-1 text-[11px] text-faint">{formatRelative(n.createdAt)}</p>
      </div>
    </div>
  );
  return (
    <li className={cn('transition-colors', unread && 'bg-brand-50/40')}>
      {n.link ? (
        <Link href={n.link} onClick={() => unread && markRead.mutate(n.id)} className="block px-4 py-3 hover:bg-subtle/60">
          {content}
        </Link>
      ) : (
        <button onClick={() => unread && markRead.mutate(n.id)} className="block w-full px-4 py-3 text-start hover:bg-subtle/60">
          {content}
        </button>
      )}
    </li>
  );
}

export default function NotificationsPage() {
  const { m, t } = useI18n();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [page, setPage] = useState(1);
  const list = useNotifications({ unread: filter === 'unread' || undefined, page, pageSize: 20 });
  const markAll = useMarkAllRead();
  const unread = (list.data?.meta?.unread as number | undefined) ?? 0;

  return (
    <>
      <PageHeader
        title={m.nav.notifications}
        description={t({
          fr: 'Décisions sur vos demandes, arbitrages, impacts de maintenance et suivi de vos signalements — en temps réel.',
          en: 'Decisions on your requests, arbitration, maintenance impacts and progress on your reports — in real time.',
          ar: 'القرارات المتعلقة بطلباتك والتحكيم وآثار الصيانة ومتابعة بلاغاتك — في الوقت الحقيقي.',
        })}
        actions={
          <Button icon={<CheckCheck className="size-4" />} disabled={!unread} loading={markAll.isPending} onClick={() => markAll.mutate()}>
            {t({ fr: 'Tout marquer comme lu', en: 'Mark all as read', ar: 'تعليم الكل كمقروء' })}
          </Button>
        }
      />
      <div className="mb-4">
        <Segmented
          value={filter}
          onChange={(f) => {
            setFilter(f);
            setPage(1);
          }}
          options={[
            { value: 'all', label: t({ fr: 'Toutes', en: 'All', ar: 'الكل' }) },
            { value: 'unread', label: t({ fr: 'Non lues', en: 'Unread', ar: 'غير المقروءة' }), count: unread },
          ]}
        />
      </div>
      <Panel flush className="max-w-3xl">
        {list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <LoadingBlock />
        ) : !list.data?.data.length ? (
          <EmptyState
            icon={<Bell className="size-5" />}
            title={
              filter === 'unread'
                ? t({ fr: 'Tout est lu', en: 'You’re all caught up', ar: 'تمت قراءة الكل' })
                : t({ fr: 'Aucune notification', en: 'No notifications', ar: 'لا توجد إشعارات' })
            }
          />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {list.data.data.map((n) => (
                <NotificationItem key={n.id} n={n} />
              ))}
            </ul>
            <Pagination meta={list.data.meta} onPage={setPage} />
          </>
        )}
      </Panel>
    </>
  );
}
