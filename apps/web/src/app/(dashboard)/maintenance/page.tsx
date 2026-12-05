'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Search } from 'lucide-react';
import { MAINTENANCE_STATUSES, MAINTENANCE_URGENCIES, type MaintenanceStatus, type MaintenanceUrgency } from '@r13/shared';
import { useTickets } from '@/features/maintenance/api';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { Badge, MaintenanceStatusBadge, UrgencyBadge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Pagination, Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { formatDate, formatRelative, fullName } from '@/lib/utils';

type Scope = 'open' | 'overdue' | 'interventions' | 'mine' | 'all';

const OPEN: MaintenanceStatus[] = ['reported', 'qualified', 'planned', 'in_progress', 'completed'];

export default function MaintenanceListPage() {
  const { m, t } = useI18n();
  const user = useCurrentUser();
  const router = useRouter();
  const manager = can.manageMaintenance(user);
  const [scope, setScope] = useState<Scope>(manager ? 'open' : 'mine');
  const [status, setStatus] = useState<MaintenanceStatus | ''>('');
  const [urgency, setUrgency] = useState<MaintenanceUrgency | ''>('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [scope, status, urgency, q]);

  const statusFilter: MaintenanceStatus[] | undefined = status
    ? [status]
    : scope === 'open' || scope === 'overdue'
      ? OPEN
      : scope === 'interventions'
        ? ['planned', 'in_progress', 'completed']
        : undefined;
  const tickets = useTickets({
    status: statusFilter,
    urgency: urgency ? [urgency] : undefined,
    mine: scope === 'mine' || undefined,
    overdue: scope === 'overdue' || undefined,
    q: q || undefined,
    sort: scope === 'open' ? 'urgency' : scope === 'overdue' ? 'dueAt' : 'createdAt',
    order: scope === 'overdue' ? 'asc' : undefined,
    page,
    pageSize: 20,
  });

  const dueFormat = t({ fr: "d MMM 'à' HH:mm", en: "d MMM 'at' HH:mm", ar: 'd MMM HH:mm' });

  return (
    <>
      <PageHeader
        title={t({ fr: 'Maintenance', en: 'Maintenance', ar: 'الصيانة' })}
        description={
          manager
            ? t({
                fr: 'Signalements, interventions et réception des travaux pour les salles de votre périmètre.',
                en: 'Reports, interventions and acceptance of work for the rooms in your scope.',
                ar: 'البلاغات والتدخلات واستلام الأشغال للقاعات ضمن نطاقك.',
              })
            : t({
                fr: 'Signalez une panne et suivez le traitement de vos signalements.',
                en: 'Report a fault and track how your reports are handled.',
                ar: 'أبلغ عن عطل وتابع معالجة بلاغاتك.',
              })
        }
        actions={
          <ButtonLink href="/maintenance/new" variant="primary" icon={<Plus className="size-4" />}>
            {t({ fr: 'Signaler une panne', en: 'Report a fault', ar: 'الإبلاغ عن عطل' })}
          </ButtonLink>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={scope}
          onChange={setScope}
          options={
            manager
              ? [
                  { value: 'open', label: t({ fr: 'À traiter', en: 'To handle', ar: 'قيد المعالجة' }) },
                  { value: 'overdue', label: t({ fr: 'En retard (RG-12)', en: 'Overdue (RG-12)', ar: 'متأخرة (RG-12)' }) },
                  { value: 'interventions', label: t({ fr: 'Interventions', en: 'Interventions', ar: 'التدخلات' }) },
                  { value: 'mine', label: t({ fr: 'Mes signalements', en: 'My reports', ar: 'بلاغاتي' }) },
                  { value: 'all', label: t({ fr: 'Historique', en: 'History', ar: 'السجل' }) },
                ]
              : [
                  { value: 'mine', label: t({ fr: 'Mes signalements', en: 'My reports', ar: 'بلاغاتي' }) },
                  { value: 'all', label: t({ fr: 'Tous mes tickets', en: 'All my tickets', ar: 'كل تذاكري' }) },
                ]
          }
        />
        <div className="flex flex-wrap gap-2">
          <div className="relative w-52">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t({ fr: 'N° ticket, salle, titre…', en: 'Ticket no., room, title…', ar: 'رقم التذكرة، القاعة، العنوان…' })}
              className="ps-8"
              aria-label={t({ fr: 'Rechercher', en: 'Search', ar: 'بحث' })}
            />
          </div>
          <div className="w-40">
            <Select
              value={status}
              onChange={(e) => setStatus(e.target.value as MaintenanceStatus | '')}
              aria-label={t({ fr: 'Statut', en: 'Status', ar: 'الحالة' })}
            >
              <option value="">{t({ fr: 'Tous statuts', en: 'All statuses', ar: 'كل الحالات' })}</option>
              {MAINTENANCE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {m.maintenanceStatus[s]}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-36">
            <Select
              value={urgency}
              onChange={(e) => setUrgency(e.target.value as MaintenanceUrgency | '')}
              aria-label={t({ fr: 'Urgence', en: 'Urgency', ar: 'الاستعجال' })}
            >
              <option value="">{t({ fr: 'Toute urgence', en: 'Any urgency', ar: 'كل درجات الاستعجال' })}</option>
              {MAINTENANCE_URGENCIES.map((u) => (
                <option key={u} value={u}>
                  {m.urgency[u]}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </div>

      <Panel flush>
        {tickets.error ? (
          <ErrorState error={tickets.error} onRetry={() => tickets.refetch()} />
        ) : tickets.isLoading ? (
          <LoadingBlock />
        ) : !tickets.data?.data.length ? (
          <EmptyState
            title={t({ fr: 'Aucun ticket', en: 'No tickets', ar: 'لا توجد تذاكر' })}
            description={t({
              fr: 'Une panne dans une salle ? Signalez-la en moins d’une minute, photo à l’appui.',
              en: 'A fault in a room? Report it in under a minute, with a photo.',
              ar: 'هل هناك عطل في قاعة؟ أبلغ عنه في أقل من دقيقة مع صورة.',
            })}
            action={
              <ButtonLink href="/maintenance/new" size="sm" variant="primary">
                {t({ fr: 'Signaler une panne', en: 'Report a fault', ar: 'الإبلاغ عن عطل' })}
              </ButtonLink>
            }
          />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <THead>
                  <tr>
                    <TH>{t({ fr: 'Ticket', en: 'Ticket', ar: 'التذكرة' })}</TH>
                    <TH>{t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })}</TH>
                    <TH>{t({ fr: 'Urgence', en: 'Urgency', ar: 'الاستعجال' })}</TH>
                    <TH>{t({ fr: 'Statut', en: 'Status', ar: 'الحالة' })}</TH>
                    <TH>{t({ fr: 'Délai', en: 'Due', ar: 'الأجل' })}</TH>
                    <TH>{t({ fr: 'Intervention', en: 'Intervention', ar: 'التدخل' })}</TH>
                    <TH>{t({ fr: 'Signalé', en: 'Reported', ar: 'أُبلغ' })}</TH>
                  </tr>
                </THead>
                <tbody>
                  {tickets.data.data.map((ticket) => (
                    <TR key={ticket.id} interactive onClick={() => router.push(`/maintenance/${ticket.id}`)}>
                      <TD className="max-w-sm">
                        <Link
                          href={`/maintenance/${ticket.id}`}
                          className="block truncate font-medium text-ink hover:text-brand-700"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {ticket.title}
                        </Link>
                        <div className="text-xs text-muted">
                          {ticket.ticketNumber} · {m.category[ticket.category]}
                          {ticket.attachmentCount > 0 &&
                            ` · ${t({ fr: '{count} photo(s)', en: '{count} photo(s)', ar: '{count} صورة' }, { count: ticket.attachmentCount })}`}
                        </div>
                      </TD>
                      <TD className="text-[13px]">
                        <span className="font-medium">{ticket.room.code}</span>
                        <div className="text-xs text-muted">{ticket.room.buildingName.split(' — ')[0]}</div>
                      </TD>
                      <TD>
                        <div className="flex flex-col items-start gap-1">
                          <UrgencyBadge urgency={ticket.urgency} />
                          {ticket.isRecurrent && <Badge tone="warning">{t({ fr: 'Récurrente', en: 'Recurring', ar: 'متكرر' })}</Badge>}
                        </div>
                      </TD>
                      <TD>
                        <div className="flex flex-col gap-1">
                          <MaintenanceStatusBadge status={ticket.status} />
                          {ticket.status === 'in_progress' && (
                            <div
                              className="h-1 w-24 overflow-hidden rounded-full bg-line"
                              aria-label={t({ fr: 'Avancement {percent} %', en: 'Progress {percent}%', ar: 'نسبة التقدم {percent} %' }, { percent: ticket.progressPercent })}
                            >
                              <div className="h-full bg-warning-500" style={{ width: `${ticket.progressPercent}%` }} />
                            </div>
                          )}
                        </div>
                      </TD>
                      <TD className="text-[13px]">
                        {ticket.status === 'accepted' || ticket.status === 'cancelled' ? (
                          <span className="text-muted">—</span>
                        ) : (
                          <div className="flex flex-col items-start gap-1">
                            <span className={ticket.overdue ? 'font-medium text-danger-700' : 'text-ink-2'}>
                              {formatDate(ticket.dueAt, dueFormat)}
                            </span>
                            {ticket.escalationLevel > 0 && (
                              <Badge tone="danger">
                                {t({ fr: 'Escalade N{level}', en: 'Escalation L{level}', ar: 'تصعيد المستوى {level}' }, { level: ticket.escalationLevel })}
                              </Badge>
                            )}
                          </div>
                        )}
                      </TD>
                      <TD className="text-[13px] text-ink-2">{ticket.nextInterventionStart ? formatDate(ticket.nextInterventionStart, dueFormat) : '—'}</TD>
                      <TD className="text-[13px] text-ink-2">
                        {formatRelative(ticket.createdAt)}
                        <div className="text-xs text-muted">{fullName(ticket.reporter)}</div>
                      </TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </div>
            <ul className="divide-y divide-line md:hidden">
              {tickets.data.data.map((ticket) => (
                <li key={ticket.id}>
                  <Link href={`/maintenance/${ticket.id}`} className="block px-4 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium text-ink">{ticket.title}</p>
                      <MaintenanceStatusBadge status={ticket.status} />
                    </div>
                    <p className="mt-1 flex items-center gap-2 text-xs text-muted">
                      {ticket.ticketNumber} · {ticket.room.code} <UrgencyBadge urgency={ticket.urgency} />
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
            <Pagination meta={tickets.data.meta} onPage={setPage} />
          </>
        )}
      </Panel>
    </>
  );
}
