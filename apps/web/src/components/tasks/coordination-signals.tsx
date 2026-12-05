'use client';

import Link from 'next/link';
import { ArrowUpRight, CalendarDays, CircleAlert, DoorOpen, Plus, Scale, TriangleAlert, Wrench } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { DashboardSummary } from '@r13/shared';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { can } from '@/features/auth/permissions';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/spinner';
import { Alert } from '@/components/ui/states';
import type { CoordinationTaskCategory, CoordinationTaskPriority, TaskDraft } from '@/features/tasks/model';

interface Signal {
  id: string;
  count: number;
  label: string;
  description: string;
  href: string;
  icon: LucideIcon;
  tone: 'danger' | 'warning' | 'neutral';
  category: CoordinationTaskCategory;
  priority: CoordinationTaskPriority;
  draftTitle: string;
  draftDescription: string;
}

const TONES = {
  danger: { icon: 'bg-danger-50 text-danger-700', count: 'text-danger-700' },
  warning: { icon: 'bg-warning-50 text-warning-700', count: 'text-warning-700' },
  neutral: { icon: 'bg-subtle text-ink-2', count: 'text-ink' },
} as const;

export function CoordinationSignals({
  summary,
  loading,
  onCreate,
}: {
  summary?: DashboardSummary;
  loading: boolean;
  onCreate: (draft: TaskDraft) => void;
}) {
  const { t } = useI18n();
  const user = useCurrentUser();

  const signals: Signal[] = summary
    ? [
        ...(summary.maintenance.critical > 0
          ? [
              {
                id: 'critical',
                count: summary.maintenance.critical,
                label: t({ fr: 'Pannes critiques', en: 'Critical faults', ar: 'أعطال حرجة' }),
                description: t({
                  fr: 'Interventions prioritaires à suivre avec la maintenance.',
                  en: 'Priority interventions to follow with maintenance.',
                  ar: 'تدخلات ذات أولوية يجب متابعتها مع الصيانة.',
                }),
                href: '/maintenance',
                icon: TriangleAlert,
                tone: 'danger' as const,
                category: 'maintenance' as const,
                priority: 'high' as const,
                draftTitle: t({
                  fr: 'Suivre les pannes critiques ouvertes',
                  en: 'Follow up on open critical faults',
                  ar: 'متابعة الأعطال الحرجة المفتوحة',
                }),
                draftDescription: t({
                  fr: 'Faire le point avec la maintenance sur les interventions critiques et confirmer les salles de repli.',
                  en: 'Review critical interventions with maintenance and confirm backup rooms.',
                  ar: 'مراجعة التدخلات الحرجة مع الصيانة وتأكيد القاعات البديلة.',
                }),
              },
            ]
          : []),
        ...(summary.maintenance.overdue > 0
          ? [
              {
                id: 'overdue-maintenance',
                count: summary.maintenance.overdue,
                label: t({ fr: 'Tickets en retard', en: 'Overdue tickets', ar: 'تذاكر متأخرة' }),
                description: t({
                  fr: 'Délais dépassés dans le circuit de maintenance.',
                  en: 'Deadlines exceeded in the maintenance workflow.',
                  ar: 'آجال متجاوزة في مسار الصيانة.',
                }),
                href: '/maintenance',
                icon: Wrench,
                tone: 'warning' as const,
                category: 'maintenance' as const,
                priority: 'high' as const,
                draftTitle: t({
                  fr: 'Débloquer les tickets de maintenance en retard',
                  en: 'Unblock overdue maintenance tickets',
                  ar: 'معالجة تذاكر الصيانة المتأخرة',
                }),
                draftDescription: t({
                  fr: 'Identifier les blocages et fixer une échéance avec le responsable maintenance.',
                  en: 'Identify blockers and agree on a deadline with the maintenance manager.',
                  ar: 'تحديد العوائق والاتفاق على أجل مع مسؤول الصيانة.',
                }),
              },
            ]
          : []),
        ...(can.manageBookings(user) && summary.bookings.pendingRequests > 0
          ? [
              {
                id: 'requests',
                count: summary.bookings.pendingRequests,
                label: t({ fr: 'Demandes à traiter', en: 'Requests to review', ar: 'طلبات للمعالجة' }),
                description: t({
                  fr: 'Réservations en attente de validation.',
                  en: 'Bookings waiting for approval.',
                  ar: 'حجوزات في انتظار الموافقة.',
                }),
                href: '/bookings/manage',
                icon: CalendarDays,
                tone: 'warning' as const,
                category: 'bookings' as const,
                priority: 'normal' as const,
                draftTitle: t({
                  fr: 'Traiter les demandes de réservation en attente',
                  en: 'Process pending booking requests',
                  ar: 'معالجة طلبات الحجز المعلقة',
                }),
                draftDescription: t({
                  fr: 'Répartir les demandes entre les responsables et statuer avant la fin de la semaine.',
                  en: 'Assign requests to managers and decide before the end of the week.',
                  ar: 'توزيع الطلبات على المسؤولين والبت فيها قبل نهاية الأسبوع.',
                }),
              },
            ]
          : []),
        ...(can.arbitrate(user) && summary.bookings.pendingArbitrations > 0
          ? [
              {
                id: 'arbitrations',
                count: summary.bookings.pendingArbitrations,
                label: t({ fr: 'Arbitrages en attente', en: 'Pending arbitrations', ar: 'تحكيمات معلقة' }),
                description: t({
                  fr: 'Conflits de priorité à trancher.',
                  en: 'Priority conflicts to settle.',
                  ar: 'تعارضات أولوية يجب حلها.',
                }),
                href: '/bookings/arbitration',
                icon: Scale,
                tone: 'danger' as const,
                category: 'bookings' as const,
                priority: 'high' as const,
                draftTitle: t({
                  fr: 'Arbitrer les conflits de réservation',
                  en: 'Arbitrate booking conflicts',
                  ar: 'البت في تعارضات الحجز',
                }),
                draftDescription: t({
                  fr: 'Consulter les demandes concernées et proposer une décision commune.',
                  en: 'Review the relevant requests and propose a joint decision.',
                  ar: 'مراجعة الطلبات المعنية واقتراح قرار مشترك.',
                }),
              },
            ]
          : []),
        ...(summary.rooms.maintenance > 0
          ? [
              {
                id: 'rooms',
                count: summary.rooms.maintenance,
                label: t({ fr: 'Salles indisponibles', en: 'Unavailable rooms', ar: 'قاعات غير متاحة' }),
                description: t({
                  fr: 'Salles bloquées pour maintenance.',
                  en: 'Rooms blocked for maintenance.',
                  ar: 'قاعات محجوبة لأغراض الصيانة.',
                }),
                href: '/rooms',
                icon: DoorOpen,
                tone: 'neutral' as const,
                category: 'rooms' as const,
                priority: 'normal' as const,
                draftTitle: t({
                  fr: 'Vérifier les salles bloquées pour maintenance',
                  en: 'Check rooms blocked for maintenance',
                  ar: 'التحقق من القاعات المحجوبة للصيانة',
                }),
                draftDescription: t({
                  fr: 'Confirmer les salles de remplacement pour les cours concernés.',
                  en: 'Confirm replacement rooms for the affected classes.',
                  ar: 'تأكيد القاعات البديلة للدروس المعنية.',
                }),
              },
            ]
          : []),
      ]
    : [];

  return (
    <Panel
      title={t({ fr: 'Signaux du terrain', en: 'Field signals', ar: 'مؤشرات الميدان' })}
      description={t({
        fr: 'Données partagées, actualisées automatiquement.',
        en: 'Shared data, refreshed automatically.',
        ar: 'بيانات مشتركة تُحدَّث تلقائيًا.',
      })}
      actions={<CircleAlert className="size-4 text-muted" aria-hidden />}
    >
      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : !summary ? (
        <Alert
          tone="warning"
          title={t({ fr: 'Signaux indisponibles', en: 'Signals unavailable', ar: 'المؤشرات غير متاحة' })}
        >
          {t({
            fr: 'Les indicateurs partagés n’ont pas pu être chargés. Les tâches restent disponibles.',
            en: 'Shared indicators could not be loaded. Tasks remain available.',
            ar: 'تعذّر تحميل المؤشرات المشتركة. تبقى المهام متاحة.',
          })}
        </Alert>
      ) : signals.length === 0 ? (
        <Alert tone="success" title={t({ fr: 'Aucun signal bloquant', en: 'No blocking signal', ar: 'لا توجد مؤشرات معيقة' })}>
          {t({
            fr: 'Les indicateurs partagés sont au vert. Les tâches ci-contre restent le fil de coordination.',
            en: 'Shared indicators are clear. The tasks beside this panel remain the coordination thread.',
            ar: 'المؤشرات المشتركة جيدة. تبقى المهام في الجانب هي خيط التنسيق.',
          })}
        </Alert>
      ) : (
        <ul className="space-y-2">
          {signals.map((signal) => {
            const Icon = signal.icon;
            const tone = TONES[signal.tone];
            return (
              <li key={signal.id} className="rounded-lg border border-line bg-surface p-3">
                <div className="flex items-start gap-2.5">
                  <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${tone.icon}`}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-baseline gap-1.5">
                      <span className={`text-lg font-semibold leading-none tabular ${tone.count}`}>{signal.count}</span>
                      <span className="text-[13px] font-medium text-ink">{signal.label}</span>
                    </p>
                    <p className="mt-1 text-[11px] leading-snug text-muted">{signal.description}</p>
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-2">
                  <Link
                    href={signal.href}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-700 hover:underline"
                  >
                    {t({ fr: 'Ouvrir', en: 'Open', ar: 'فتح' })}
                    <ArrowUpRight className="size-3 rtl:-scale-x-100" aria-hidden />
                  </Link>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Plus className="size-3" aria-hidden />}
                    onClick={() =>
                      onCreate({
                        title: signal.draftTitle,
                        description: signal.draftDescription,
                        status: 'todo',
                        priority: signal.priority,
                        category: signal.category,
                        owner: '',
                        dueAt: null,
                        link: {
                          href: signal.href,
                          label:
                            signal.id === 'rooms'
                              ? { fr: 'Consulter les salles', en: 'View rooms', ar: 'عرض القاعات' }
                              : signal.id === 'requests'
                                ? { fr: 'Ouvrir les demandes', en: 'Open requests', ar: 'فتح الطلبات' }
                                : signal.id === 'arbitrations'
                                  ? { fr: 'Ouvrir les arbitrages', en: 'Open arbitrations', ar: 'فتح التحكيمات' }
                                  : { fr: 'Ouvrir la maintenance', en: 'Open maintenance', ar: 'فتح الصيانة' },
                        },
                      })
                    }
                  >
                    {t({ fr: 'Créer une tâche', en: 'Create task', ar: 'إنشاء مهمة' })}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
