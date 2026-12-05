'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertTriangle, Building2, Clock3, Gauge, Repeat, Wrench } from 'lucide-react';
import type { MaintenanceStats, OccupancyFigures, OccupancyResult } from '@r13/shared';
import { can } from '@/features/auth/permissions';
import { useDepartmentDashboard, useFacultyDashboard, useMaintenanceDashboard, useRectorateDashboard } from '@/features/v2/api';
import { RequireRole } from '@/components/layout/require-role';
import { ExportButton } from '@/components/v2/workflow';
import { Badge, UrgencyBadge, MaintenanceStatusBadge } from '@/components/ui/badge';
import { Segmented, Stat } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { hours, percent } from '@/components/charts/charts';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { formatDate, formatMoney } from '@/lib/utils';

const currentMonth = () => new Date().toISOString().slice(0, 7);

function OccupancyStats({ f }: { f: OccupancyFigures }) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat
        label={t({ fr: 'Taux réservé', en: 'Reserved rate', ar: 'نسبة الحجز' })}
        value={percent(f.reservedRate, 1)}
        hint={t({
          fr: `${hours(f.reservedHours)} / ${hours(f.availableHours)} ouvertes`,
          en: `${hours(f.reservedHours)} / ${hours(f.availableHours)} open`,
          ar: `${hours(f.reservedHours)} / ${hours(f.availableHours)} مفتوحة`,
        })}
        icon={<Gauge className="size-4" />}
      />
      <Stat
        label={t({ fr: 'Taux réel (RG-11)', en: 'Actual rate (RG-11)', ar: 'النسبة الفعلية (RG-11)' })}
        value={percent(f.actualRate, 1)}
        hint={t({ fr: `${hours(f.usedHours)} utilisées`, en: `${hours(f.usedHours)} used`, ar: `${hours(f.usedHours)} مستخدمة` })}
        icon={<Gauge className="size-4" />}
        tone="success"
      />
      <Stat
        label={t({ fr: 'Utilisation inconnue', en: 'Unknown use', ar: 'استخدام غير معروف' })}
        value={hours(f.unknownHours)}
        hint={t({ fr: 'Non encore déclarée / à venir', en: 'Not yet declared / upcoming', ar: 'لم يُصرَّح به بعد / قادم' })}
        icon={<Clock3 className="size-4" />}
        tone="warning"
      />
      <Stat
        label={t({ fr: 'Réservations confirmées', en: 'Confirmed bookings', ar: 'الحجوزات المؤكدة' })}
        value={f.bookingCount}
        icon={<Building2 className="size-4" />}
      />
    </div>
  );
}

function RoomOccupancyTable({ occupancy }: { occupancy: OccupancyResult }) {
  const { m, t } = useI18n();
  return (
    <div className="overflow-x-auto">
      <Table>
        <THead>
          <TR>
            <TH>{t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })}</TH>
            <TH>{t({ fr: 'Type', en: 'Type', ar: 'النوع' })}</TH>
            <TH className="text-end">{t({ fr: 'Ouvert', en: 'Open', ar: 'مفتوح' })}</TH>
            <TH className="text-end">{t({ fr: 'Réservé', en: 'Reserved', ar: 'محجوز' })}</TH>
            <TH className="text-end">{t({ fr: 'Taux réservé', en: 'Reserved rate', ar: 'نسبة الحجز' })}</TH>
            <TH className="text-end">{t({ fr: 'Taux réel', en: 'Actual rate', ar: 'النسبة الفعلية' })}</TH>
          </TR>
        </THead>
        <tbody>
          {occupancy.rooms.map((r) => (
            <TR key={r.roomId}>
              <TD>
                <Link className="font-medium text-brand-700 hover:underline" href={`/rooms/${r.roomId}`} dir="ltr">
                  {r.roomCode}
                </Link>{' '}
                {r.underused && <Badge tone="warning">{t({ fr: 'Sous-utilisée', en: 'Under-used', ar: 'قليلة الاستخدام' })}</Badge>}
              </TD>
              <TD>{m.roomType[r.roomType]}</TD>
              <TD className="text-end tabular"><span dir="ltr">{hours(r.availableHours)}</span></TD>
              <TD className="text-end tabular"><span dir="ltr">{hours(r.reservedHours)}</span></TD>
              <TD className="text-end tabular"><span dir="ltr">{percent(r.reservedRate, 1)}</span></TD>
              <TD className="text-end tabular"><span dir="ltr">{percent(r.actualRate, 1)}</span></TD>
            </TR>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

function MaintenanceStatsRow({ s }: { s: MaintenanceStats }) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat
        label={t({ fr: 'Tickets ouverts', en: 'Open tickets', ar: 'تذاكر مفتوحة' })}
        value={s.open}
        hint={t({
          fr: `${s.byUrgency.urgent} urgent · ${s.byUrgency.important} important · ${s.byUrgency.normal} normal`,
          en: `${s.byUrgency.urgent} urgent · ${s.byUrgency.important} important · ${s.byUrgency.normal} normal`,
          ar: `${s.byUrgency.urgent} عاجل · ${s.byUrgency.important} مهم · ${s.byUrgency.normal} عادي`,
        })}
        icon={<Wrench className="size-4" />}
      />
      <Stat
        label={t({ fr: 'En retard (RG-12)', en: 'Overdue (RG-12)', ar: 'متأخرة (RG-12)' })}
        value={s.overdue}
        icon={<AlertTriangle className="size-4" />}
        tone={s.overdue ? 'danger' : 'neutral'}
      />
      <Stat
        label={t({ fr: 'Pannes récurrentes', en: 'Recurring faults', ar: 'أعطال متكررة' })}
        value={s.recurrent}
        icon={<Repeat className="size-4" />}
        tone={s.recurrent ? 'warning' : 'neutral'}
      />
      <Stat
        label={t({ fr: 'Coût cumulé', en: 'Cumulative cost', ar: 'التكلفة التراكمية' })}
        value={formatMoney(s.totalCost)}
        icon={<Building2 className="size-4" />}
      />
    </div>
  );
}

function DepartmentView({ departmentId }: { departmentId?: string }) {
  const { t } = useI18n();
  const d = useDepartmentDashboard(true, departmentId);
  if (d.error) return <ErrorState error={d.error} onRetry={() => d.refetch()} />;
  if (!d.data) return <LoadingBlock />;
  return (
    <div className="flex flex-col gap-4">
      <Panel
        title={t({
          fr: `${d.data.department.name} — occupation du mois`,
          en: `${d.data.department.name} — monthly occupancy`,
          ar: `${d.data.department.name} — إشغال الشهر`,
        })}
        description={d.data.occupancy.definition}
      >
        <OccupancyStats f={d.data.occupancy.totals} />
      </Panel>
      <Panel
        flush
        title={t({
          fr: `Réservations en attente de ma validation (${d.data.pendingValidations.length})`,
          en: `Bookings awaiting my approval (${d.data.pendingValidations.length})`,
          ar: `حجوزات في انتظار موافقتي (${d.data.pendingValidations.length})`,
        })}
      >
        {d.data.pendingValidations.length ? (
          <Table>
            <THead>
              <TR>
                <TH>{t({ fr: 'Demande', en: 'Request', ar: 'الطلب' })}</TH>
                <TH>{t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })}</TH>
                <TH>{t({ fr: 'Créneau', en: 'Slot', ar: 'الفترة' })}</TH>
                <TH>{t({ fr: 'Demandeur', en: 'Requester', ar: 'مقدّم الطلب' })}</TH>
                <TH className="text-end">{t({ fr: 'Attente', en: 'Waiting', ar: 'الانتظار' })}</TH>
              </TR>
            </THead>
            <tbody>
              {d.data.pendingValidations.map((p) => (
                <TR key={p.id}>
                  <TD>
                    <Link className="text-brand-700 hover:underline" href={`/bookings/${p.id}`}>{p.title}</Link>
                  </TD>
                  <TD><span dir="ltr">{p.roomCode}</span></TD>
                  <TD>{formatDate(p.startsAt, 'EEE d MMM, HH:mm')}</TD>
                  <TD>{p.requester}</TD>
                  <TD className="text-end tabular">
                    {p.waitingHours >= 48 ? <Badge tone="danger"><span dir="ltr">{hours(p.waitingHours)}</span></Badge> : <span dir="ltr">{hours(p.waitingHours)}</span>}
                  </TD>
                </TR>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState title={t({ fr: 'Aucune demande en attente', en: 'No pending requests', ar: 'لا توجد طلبات قيد الانتظار' })} />
        )}
      </Panel>
      <Panel flush title={t({ fr: 'Salles attribuées au département', en: 'Rooms allocated to the department', ar: 'القاعات المخصّصة للقسم' })}>
        <RoomOccupancyTable occupancy={d.data.occupancy} />
      </Panel>
    </div>
  );
}

function MaintenanceView() {
  const { t } = useI18n();
  const d = useMaintenanceDashboard(true);
  if (d.error) return <ErrorState error={d.error} onRetry={() => d.refetch()} />;
  if (!d.data) return <LoadingBlock />;
  return (
    <div className="flex flex-col gap-4">
      <Panel title={t({ fr: `Maintenance — ${d.data.scope.label}`, en: `Maintenance — ${d.data.scope.label}`, ar: `الصيانة — ${d.data.scope.label}` })}>
        <MaintenanceStatsRow s={d.data.stats} />
      </Panel>
      <Panel
        flush
        title={t({ fr: 'File des tickets', en: 'Ticket queue', ar: 'قائمة التذاكر' })}
        description={t({
          fr: 'Les tickets en retard sont en tête (TB-02), puis par urgence et échéance.',
          en: 'Overdue tickets come first (TB-02), then by urgency and due date.',
          ar: 'تأتي التذاكر المتأخرة أولًا (TB-02)، ثم حسب الاستعجال والأجل.',
        })}
      >
        {d.data.queue.length ? (
          <div className="overflow-x-auto">
            <Table>
              <THead>
                <TR>
                  <TH>{t({ fr: 'Ticket', en: 'Ticket', ar: 'التذكرة' })}</TH>
                  <TH>{t({ fr: 'Local', en: 'Room', ar: 'القاعة' })}</TH>
                  <TH>{t({ fr: 'Urgence', en: 'Urgency', ar: 'الاستعجال' })}</TH>
                  <TH>{t({ fr: 'Statut', en: 'Status', ar: 'الحالة' })}</TH>
                  <TH>{t({ fr: 'Échéance', en: 'Due', ar: 'الأجل' })}</TH>
                  <TH>{t({ fr: 'Escalade', en: 'Escalation', ar: 'التصعيد' })}</TH>
                </TR>
              </THead>
              <tbody>
                {d.data.queue.map((x) => (
                  <TR key={x.id}>
                    <TD>
                      <Link className="text-brand-700 hover:underline" href={`/maintenance/${x.id}`}>{x.ticketNumber}</Link>
                      <div className="text-xs text-muted">{x.title}</div>
                    </TD>
                    <TD>
                      <span dir="ltr">{x.roomCode}</span> {x.isRecurrent && <Badge tone="warning">{t({ fr: 'Récurrente', en: 'Recurring', ar: 'متكرر' })}</Badge>}
                    </TD>
                    <TD><UrgencyBadge urgency={x.urgency} /></TD>
                    <TD><MaintenanceStatusBadge status={x.status} /></TD>
                    <TD>
                      {x.overdue ? (
                        <Badge tone="danger">
                          {t({ fr: 'En retard — ', en: 'Overdue — ', ar: 'متأخرة — ' })}
                          {formatDate(x.dueAt, 'd MMM HH:mm')}
                        </Badge>
                      ) : (
                        formatDate(x.dueAt, 'd MMM HH:mm')
                      )}
                    </TD>
                    <TD>
                      {x.escalationLevel ? (
                        <Badge tone={x.escalationLevel > 1 ? 'danger' : 'warning'}>
                          {t({ fr: `Niveau ${x.escalationLevel}`, en: `Level ${x.escalationLevel}`, ar: `المستوى ${x.escalationLevel}` })}
                        </Badge>
                      ) : (
                        '—'
                      )}
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          </div>
        ) : (
          <EmptyState title={t({ fr: 'Aucun ticket ouvert', en: 'No open tickets', ar: 'لا توجد تذاكر مفتوحة' })} />
        )}
      </Panel>
      <Panel flush title={t({ fr: 'Coûts cumulés par local (MA-07)', en: 'Cumulative costs by room (MA-07)', ar: 'التكاليف التراكمية حسب القاعة (MA-07)' })}>
        <Table>
          <THead>
            <TR>
              <TH>{t({ fr: 'Local', en: 'Room', ar: 'القاعة' })}</TH>
              <TH className="text-end">{t({ fr: 'Tickets', en: 'Tickets', ar: 'التذاكر' })}</TH>
              <TH className="text-end">{t({ fr: 'Coût', en: 'Cost', ar: 'التكلفة' })}</TH>
            </TR>
          </THead>
          <tbody>
            {d.data.costByRoom.map((r) => (
              <TR key={r.roomId}>
                <TD><Link className="text-brand-700 hover:underline" href={`/rooms/${r.roomId}`} dir="ltr">{r.roomCode}</Link></TD>
                <TD className="text-end tabular"><span dir="ltr">{r.tickets}</span></TD>
                <TD className="text-end tabular"><span dir="ltr">{formatMoney(r.cost)}</span></TD>
              </TR>
            ))}
          </tbody>
        </Table>
      </Panel>
    </div>
  );
}

function FacultyView({ facultyId }: { facultyId?: string }) {
  const { m, t } = useI18n();
  const d = useFacultyDashboard(true, facultyId);
  if (d.error) return <ErrorState error={d.error} onRetry={() => d.refetch()} />;
  if (!d.data) return <LoadingBlock />;
  const f = d.data;
  return (
    <div className="flex flex-col gap-4">
      <Panel
        title={t({
          fr: `${f.faculty.name} — occupation du mois`,
          en: `${f.faculty.name} — monthly occupancy`,
          ar: `${f.faculty.name} — إشغال الشهر`,
        })}
        description={f.occupancy.definition}
      >
        <OccupancyStats f={f.occupancy.totals} />
      </Panel>
      <Panel flush title={t({ fr: 'Occupation par département attributaire', en: 'Occupancy by allocating department', ar: 'الإشغال حسب القسم المخصِّص' })}>
        <Table>
          <THead>
            <TR>
              <TH>{t({ fr: 'Département', en: 'Department', ar: 'القسم' })}</TH>
              <TH className="text-end">{t({ fr: 'Réservé', en: 'Reserved', ar: 'محجوز' })}</TH>
              <TH className="text-end">{t({ fr: 'Taux réservé', en: 'Reserved rate', ar: 'نسبة الحجز' })}</TH>
              <TH className="text-end">{t({ fr: 'Taux réel', en: 'Actual rate', ar: 'النسبة الفعلية' })}</TH>
            </TR>
          </THead>
          <tbody>
            {f.byDepartment.map((x) => (
              <TR key={x.departmentId ?? 'faculty'}>
                <TD>{x.departmentName}</TD>
                <TD className="text-end tabular"><span dir="ltr">{hours(x.reservedHours)}</span></TD>
                <TD className="text-end tabular"><span dir="ltr">{percent(x.reservedRate, 1)}</span></TD>
                <TD className="text-end tabular"><span dir="ltr">{percent(x.actualRate, 1)}</span></TD>
              </TR>
            ))}
          </tbody>
        </Table>
      </Panel>
      <Panel title={t({ fr: 'Maintenance de la faculté', en: 'Faculty maintenance', ar: 'صيانة الكلية' })}>
        <MaintenanceStatsRow s={f.maintenance} />
      </Panel>
      <Panel title={t({ fr: 'État du patrimoine', en: 'Property status', ar: 'حالة الممتلكات' })}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label={t({ fr: 'Salles', en: 'Rooms', ar: 'القاعات' })}
            value={f.property.rooms}
            hint={t({
              fr: `${f.property.available} disponibles · ${f.property.maintenance} en maintenance`,
              en: `${f.property.available} available · ${f.property.maintenance} under maintenance`,
              ar: `${f.property.available} متاحة · ${f.property.maintenance} قيد الصيانة`,
            })}
          />
          <Stat label={t({ fr: 'Biens inventoriés', en: 'Inventoried assets', ar: 'الأصول المُدرجة في الجرد' })} value={f.property.assets} />
          {Object.entries(f.property.assetsByCondition).map(([c, n]) => (
            <Stat
              key={c}
              label={t({
                fr: `Biens — ${m.assetCondition[c as keyof typeof m.assetCondition]}`,
                en: `Assets — ${m.assetCondition[c as keyof typeof m.assetCondition]}`,
                ar: `أصول — ${m.assetCondition[c as keyof typeof m.assetCondition]}`,
              })}
              value={n ?? 0}
            />
          ))}
        </div>
      </Panel>
      <Panel flush title={t({ fr: 'Occupation par salle', en: 'Occupancy by room', ar: 'الإشغال حسب القاعة' })}>
        <RoomOccupancyTable occupancy={f.occupancy} />
      </Panel>
    </div>
  );
}

function RectorateView() {
  const { t } = useI18n();
  const d = useRectorateDashboard(true);
  if (d.error) return <ErrorState error={d.error} onRetry={() => d.refetch()} />;
  if (!d.data) return <LoadingBlock />;
  const r = d.data;
  return (
    <div className="flex flex-col gap-4">
      <Panel
        title={t({
          fr: 'Université — totaux (8 facultés + salles centrales)',
          en: 'University — totals (8 faculties + central rooms)',
          ar: 'الجامعة — الإجماليات (8 كليات + القاعات المركزية)',
        })}
      >
        <OccupancyStats f={r.totals} />
        <div className="mt-3">
          <MaintenanceStatsRow s={r.totals.maintenance} />
        </div>
      </Panel>
      <Panel
        flush
        title={t({ fr: 'Comparaison entre facultés', en: 'Comparison between faculties', ar: 'مقارنة بين الكليات' })}
        description={t({
          fr: 'Les totaux sont la somme exacte des tableaux de bord des facultés (TB-04).',
          en: 'The totals are the exact sum of the faculty dashboards (TB-04).',
          ar: 'الإجماليات هي المجموع الدقيق للوحات قيادة الكليات (TB-04).',
        })}
      >
        <div className="overflow-x-auto">
          <Table>
            <THead>
              <TR>
                <TH>{t({ fr: 'Faculté', en: 'Faculty', ar: 'الكلية' })}</TH>
                <TH className="text-end">{t({ fr: 'Salles', en: 'Rooms', ar: 'القاعات' })}</TH>
                <TH className="text-end">{t({ fr: 'Taux réservé', en: 'Reserved rate', ar: 'نسبة الحجز' })}</TH>
                <TH className="text-end">{t({ fr: 'Taux réel', en: 'Actual rate', ar: 'النسبة الفعلية' })}</TH>
                <TH className="text-end">{t({ fr: 'Tickets ouverts', en: 'Open tickets', ar: 'تذاكر مفتوحة' })}</TH>
                <TH className="text-end">{t({ fr: 'En retard', en: 'Overdue', ar: 'متأخرة' })}</TH>
                <TH className="text-end">{t({ fr: 'Coût', en: 'Cost', ar: 'التكلفة' })}</TH>
              </TR>
            </THead>
            <tbody>
              {[
                ...r.faculties,
                {
                  facultyId: 'central',
                  code: t({ fr: 'Rectorat', en: 'Rectorate', ar: 'الرئاسة الجامعية' }),
                  name: t({ fr: 'Salles centrales', en: 'Central rooms', ar: 'القاعات المركزية' }),
                  ...r.central,
                },
              ].map((f) => (
                <TR key={f.facultyId}>
                  <TD>
                    <span className="font-medium">{f.code}</span> <span className="text-xs text-muted">{f.name}</span>
                  </TD>
                  <TD className="text-end tabular"><span dir="ltr">{f.rooms}</span></TD>
                  <TD className="text-end tabular"><span dir="ltr">{percent(f.reservedRate, 1)}</span></TD>
                  <TD className="text-end tabular"><span dir="ltr">{percent(f.actualRate, 1)}</span></TD>
                  <TD className="text-end tabular"><span dir="ltr">{f.maintenance.open}</span></TD>
                  <TD className="text-end tabular"><span dir="ltr">{f.maintenance.overdue}</span></TD>
                  <TD className="text-end tabular"><span dir="ltr">{formatMoney(f.maintenance.totalCost)}</span></TD>
                </TR>
              ))}
            </tbody>
          </Table>
        </div>
      </Panel>
    </div>
  );
}

type View = 'department' | 'maintenance' | 'faculty' | 'rectorate';

function Dashboards() {
  const { t } = useI18n();
  const user = useCurrentUser();
  const views: { value: View; label: string }[] = [];
  if (user.role === 'department_head') views.push({ value: 'department', label: t({ fr: 'Mon département', en: 'My department', ar: 'قسمي' }) });
  if (['faculty_head', 'room_manager'].includes(user.role)) views.push({ value: 'faculty', label: t({ fr: 'Ma faculté', en: 'My faculty', ar: 'كليتي' }) });
  if (user.role === 'rectorate') views.push({ value: 'rectorate', label: t({ fr: 'Rectorat', en: 'Rectorate', ar: 'الرئاسة الجامعية' }) });
  if (['maintenance_manager', 'ats', 'faculty_head', 'rectorate'].includes(user.role)) views.push({ value: 'maintenance', label: t({ fr: 'Maintenance', en: 'Maintenance', ar: 'الصيانة' }) });
  const [view, setView] = useState<View>(views[0]?.value ?? 'maintenance');
  const reports = can.viewReports(user);
  return (
    <>
      <PageHeader
        title={t({ fr: 'Tableaux de bord', en: 'Dashboards', ar: 'لوحات القيادة' })}
        description={t({
          fr: 'Périmètre contrôlé côté serveur : le chef ne voit que son département, le doyen sa faculté, le rectorat les 8 facultés et les salles centrales.',
          en: 'Scope enforced server-side: department heads see only their department, deans their faculty, and the rectorate the 8 faculties and central rooms.',
          ar: 'النطاق محكوم من الخادم: لا يرى رئيس القسم إلا قسمه، والعميد كليته، والرئاسة الجامعية الكليات الثماني والقاعات المركزية.',
        })}
        actions={
          reports ? (
            <>
              <ExportButton
                path="/exports/occupancy/monthly"
                query={{ format: 'pdf', month: currentMonth() }}
                label={t({ fr: 'Rapport mensuel (PDF)', en: 'Monthly report (PDF)', ar: 'التقرير الشهري (PDF)' })}
              />
              <ExportButton path="/exports/occupancy/monthly" query={{ format: 'csv', month: currentMonth() }} label={t({ fr: 'CSV', en: 'CSV', ar: 'CSV' })} />
            </>
          ) : undefined
        }
      />
      {views.length > 1 && (
        <Segmented
          className="mb-4"
          ariaLabel={t({ fr: 'Tableau de bord', en: 'Dashboard', ar: 'لوحة القيادة' })}
          value={view}
          onChange={setView}
          options={views}
        />
      )}
      {view === 'department' && <DepartmentView />}
      {view === 'maintenance' && <MaintenanceView />}
      {view === 'faculty' && <FacultyView />}
      {view === 'rectorate' && <RectorateView />}
    </>
  );
}

export default function DashboardsPage() {
  return (
    <RequireRole allow={can.viewDashboards}>
      <Dashboards />
    </RequireRole>
  );
}
