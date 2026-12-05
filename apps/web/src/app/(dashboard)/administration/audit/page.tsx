'use client';

import { useState } from 'react';
import { useAuditLogs } from '@/hooks/use-admin';
import { can } from '@/features/auth/permissions';
import { useI18n } from '@/providers/i18n-provider';
import { AdminTabs } from '@/components/layout/admin-tabs';
import { RequireRole } from '@/components/layout/require-role';
import { Badge } from '@/components/ui/badge';
import { Select } from '@/components/ui/input';
import { Pagination } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { formatDateTime } from '@/lib/utils';

const ACTION_LABELS: Record<string, { fr: string; en: string; ar: string }> = {
  'arbitration.resolved': { fr: 'Arbitrage rendu', en: 'Arbitration decided', ar: 'صدر قرار التحكيم' },
  'booking.approved': { fr: 'Demande validée', en: 'Request approved', ar: 'تمت الموافقة على الطلب' },
  'booking.refused': { fr: 'Demande refusée', en: 'Request refused', ar: 'تم رفض الطلب' },
  'booking.cancelled_by_manager': { fr: 'Annulation par un gestionnaire', en: 'Cancelled by a manager', ar: 'إلغاء من طرف مسيّر' },
  'booking.relocated': { fr: 'Réservation déplacée', en: 'Booking moved', ar: 'تم نقل الحجز' },
  'room.created': { fr: 'Salle créée', en: 'Room created', ar: 'تم إنشاء قاعة' },
  'room.updated': { fr: 'Salle modifiée', en: 'Room updated', ar: 'تم تعديل قاعة' },
  'room.equipment_updated': { fr: 'Équipements modifiés', en: 'Equipment updated', ar: 'تم تعديل التجهيزات' },
  'priority_rules.updated': { fr: 'Règles de priorité modifiées', en: 'Priority rules updated', ar: 'تم تعديل قواعد الأولوية' },
  'user.role_updated': { fr: 'Rôle modifié', en: 'Role updated', ar: 'تم تعديل الدور' },
  'maintenance.updated': { fr: 'Ticket mis à jour', en: 'Ticket updated', ar: 'تم تحديث التذكرة' },
  'maintenance.planned': { fr: 'Intervention planifiée', en: 'Intervention scheduled', ar: 'تمت برمجة تدخّل' },
  'maintenance.started': { fr: 'Travaux démarrés', en: 'Work started', ar: 'بدأت الأشغال' },
  'maintenance.completed': { fr: 'Travaux terminés', en: 'Work completed', ar: 'انتهت الأشغال' },
  'maintenance.accepted': { fr: 'Travaux réceptionnés', en: 'Work accepted', ar: 'تم استلام الأشغال' },
};

export default function AuditPage() {
  const { t } = useI18n();
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(1);
  const logs = useAuditLogs({ entityType: entityType || undefined, page, pageSize: 25 });

  return (
    <RequireRole allow={can.administrate}>
      <PageHeader
        title={t({ fr: 'Journal d’audit', en: 'Audit log', ar: 'سجل التدقيق' })}
        description={t({
          fr: 'Actions administratives, décisions d’arbitrage et opérations de maintenance, horodatées et attribuées.',
          en: 'Administrative actions, arbitration decisions and maintenance operations, time-stamped and attributed.',
          ar: 'الإجراءات الإدارية وقرارات التحكيم وعمليات الصيانة، موقّتة ومنسوبة إلى أصحابها.',
        })}
      />
      <AdminTabs />
      <div className="mb-4 w-56">
        <Select
          value={entityType}
          onChange={(e) => { setEntityType(e.target.value); setPage(1); }}
          aria-label={t({ fr: 'Type d’objet', en: 'Object type', ar: 'نوع الكائن' })}
        >
          <option value="">{t({ fr: 'Tous les objets', en: 'All objects', ar: 'كل الكائنات' })}</option>
          <option value="arbitration">{t({ fr: 'Arbitrages', en: 'Arbitrations', ar: 'التحكيمات' })}</option>
          <option value="booking">{t({ fr: 'Réservations', en: 'Bookings', ar: 'الحجوزات' })}</option>
          <option value="room">{t({ fr: 'Salles', en: 'Rooms', ar: 'القاعات' })}</option>
          <option value="maintenance_ticket">{t({ fr: 'Maintenance', en: 'Maintenance', ar: 'الصيانة' })}</option>
          <option value="user">{t({ fr: 'Utilisateurs', en: 'Users', ar: 'المستخدمون' })}</option>
          <option value="priority_rules">{t({ fr: 'Règles de priorité', en: 'Priority rules', ar: 'قواعد الأولوية' })}</option>
        </Select>
      </div>
      <Panel flush>
        {logs.error ? (
          <ErrorState error={logs.error} onRetry={() => logs.refetch()} />
        ) : logs.isLoading ? (
          <LoadingBlock />
        ) : !logs.data?.data.length ? (
          <EmptyState
            title={t({ fr: 'Aucune entrée', en: 'No entries', ar: 'لا توجد مدخلات' })}
            description={t({
              fr: 'Les actions sensibles effectuées dans l’application apparaîtront ici.',
              en: 'Sensitive actions performed in the application will appear here.',
              ar: 'ستظهر هنا الإجراءات الحساسة المنفذة في التطبيق.',
            })}
          />
        ) : (
          <>
            <Table>
              <THead>
                <tr>
                  <TH>{t({ fr: 'Date', en: 'Date', ar: 'التاريخ' })}</TH>
                  <TH>{t({ fr: 'Action', en: 'Action', ar: 'الإجراء' })}</TH>
                  <TH>{t({ fr: 'Auteur', en: 'Author', ar: 'المُنفِّذ' })}</TH>
                  <TH>{t({ fr: 'Détails', en: 'Details', ar: 'التفاصيل' })}</TH>
                </tr>
              </THead>
              <tbody>
                {logs.data.data.map((l) => (
                  <TR key={l.id}>
                    <TD className="whitespace-nowrap text-[13px] text-ink-2">{formatDateTime(l.createdAt)}</TD>
                    <TD>
                      <Badge tone={l.action.startsWith('arbitration') ? 'brand' : l.action.startsWith('maintenance') ? 'warning' : 'brand'}>
                        {t(ACTION_LABELS[l.action] ?? { fr: l.action, en: l.action, ar: l.action })}
                      </Badge>
                    </TD>
                    <TD className="text-[13px]">
                      {l.actorName ?? l.actorLabel ?? t({ fr: 'Système', en: 'System', ar: 'النظام' })}
                      {l.ipAddress && <div className="text-[11px] text-faint" dir="ltr">{l.ipAddress}</div>}
                    </TD>
                    <TD className="max-w-md">
                      <code className="line-clamp-2 break-all text-[11px] text-muted" dir="ltr">{JSON.stringify(l.details)}</code>
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
            <Pagination meta={logs.data.meta} onPage={setPage} />
          </>
        )}
      </Panel>
    </RequireRole>
  );
}
