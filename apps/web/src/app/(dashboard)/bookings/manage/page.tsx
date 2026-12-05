'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Check, Search, TriangleAlert, X } from 'lucide-react';
import { BOOKING_STATUSES, BOOKING_TYPES, type Booking, type BookingStatus, type BookingType } from '@r13/shared';
import { useBookingAction, useBookings, type BookingFilters } from '@/features/bookings/api';
import { useBuildings } from '@/features/rooms/api';
import { can } from '@/features/auth/permissions';
import { useI18n } from '@/providers/i18n-provider';
import { RequireRole } from '@/components/layout/require-role';
import { BookingStatusBadge, BookingTypeTag } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Pagination, Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, errorMessage, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { formatSlot, fullName } from '@/lib/utils';

type Tab = 'requests' | 'flagged' | 'all';

function DecisionButtons({ booking }: { booking: Booking }) {
  const { m, t } = useI18n();
  const actions = useBookingAction(booking.id);
  const toast = useToast();
  const [refusing, setRefusing] = useState(false);
  const [note, setNote] = useState('');
  const approve = async () => {
    try {
      const updated = await actions.approve.mutateAsync(undefined);
      toast({
        title:
          updated.status === 'pending_arbitration'
            ? t({ fr: 'Conflit de priorité : arbitrage ouvert', en: 'Priority conflict: arbitration opened', ar: 'تعارض أولوية: فُتح التحكيم' })
            : t({ fr: 'Demande validée', en: 'Request approved', ar: 'تمت الموافقة على الطلب' }),
        description: `${booking.title} · ${booking.room.code}`,
        tone: 'success',
      });
    } catch (err) {
      toast({ title: t({ fr: 'Validation impossible', en: 'Unable to approve', ar: 'تعذّرت الموافقة' }), description: errorMessage(err, m), tone: 'error' });
    }
  };
  return (
    <div className="flex justify-end gap-1.5">
      <Button size="sm" icon={<X className="size-3.5" />} onClick={() => setRefusing(true)}>
        {t({ fr: 'Refuser', en: 'Refuse', ar: 'رفض' })}
      </Button>
      <Button size="sm" variant="primary" icon={<Check className="size-3.5" />} loading={actions.approve.isPending} onClick={approve}>
        {t({ fr: 'Valider', en: 'Approve', ar: 'موافقة' })}
      </Button>
      <Dialog
        open={refusing}
        onClose={() => setRefusing(false)}
        size="sm"
        title={t({ fr: 'Refuser la demande', en: 'Refuse the request', ar: 'رفض الطلب' })}
        description={`${booking.title} — ${booking.room.code}`}
        footer={
          <>
            <Button onClick={() => setRefusing(false)}>{m.common.close}</Button>
            <Button
              variant="danger"
              disabled={note.trim().length < 3}
              loading={actions.refuse.isPending}
              onClick={async () => {
                try {
                  await actions.refuse.mutateAsync(note.trim());
                  toast({ title: t({ fr: 'Demande refusée', en: 'Request refused', ar: 'تم رفض الطلب' }), tone: 'success' });
                  setRefusing(false);
                } catch (err) {
                  toast({ title: t({ fr: 'Refus impossible', en: 'Unable to refuse', ar: 'تعذّر الرفض' }), description: errorMessage(err, m), tone: 'error' });
                }
              }}
            >
              {t({ fr: 'Refuser', en: 'Refuse', ar: 'رفض' })}
            </Button>
          </>
        }
      >
        <Field label={t({ fr: 'Motif communiqué au demandeur', en: 'Reason shared with the requester', ar: 'السبب المُبلَّغ لمقدّم الطلب' })} required>
          {(p) => <Textarea {...p} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
      </Dialog>
    </div>
  );
}

export default function ManageBookingsPage() {
  const { m, t } = useI18n();
  const [tab, setTab] = useState<Tab>('requests');
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<BookingStatus | ''>('');
  const [type, setType] = useState<BookingType | ''>('');
  const [buildingId, setBuildingId] = useState('');
  const buildings = useBuildings();
  const now = useMemo(() => new Date().toISOString(), []);

  const base: BookingFilters = { page, pageSize: 20, q: q || undefined, buildingId: buildingId || undefined };
  const filters: BookingFilters =
    tab === 'requests'
      ? { ...base, status: ['requested'], from: now, sort: 'startsAt' }
      : tab === 'flagged'
        ? { ...base, flagged: true, status: ['confirmed', 'requested', 'pending_arbitration'], from: now }
        : { ...base, status: status ? [status] : undefined, bookingType: type ? [type] : undefined, sort: 'startsAt', order: 'desc' };
  const list = useBookings(filters, 'all');
  const counts = {
    requests: useBookings({ status: ['requested'], from: now, pageSize: 1 }, 'all').data?.meta.total,
    flagged: useBookings({ flagged: true, status: ['confirmed', 'requested', 'pending_arbitration'], from: now, pageSize: 1 }, 'all').data?.meta.total,
  };

  return (
    <RequireRole allow={can.manageBookings}>
      <PageHeader
        title={t({ fr: 'Gestion des demandes', en: 'Request management', ar: 'إدارة الطلبات' })}
        description={t({
          fr: 'Réservations des salles de votre périmètre : validations, impacts de maintenance et suivi.',
          en: 'Bookings for the rooms in your scope: approvals, maintenance impacts and tracking.',
          ar: 'حجوزات القاعات ضمن نطاقك: الموافقات وآثار الصيانة والمتابعة.',
        })}
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={tab}
          onChange={(value) => {
            setTab(value);
            setPage(1);
          }}
          options={[
            { value: 'requests', label: t({ fr: 'À valider', en: 'To approve', ar: 'بانتظار الموافقة' }), count: counts.requests },
            { value: 'flagged', label: t({ fr: 'Impactées maintenance', en: 'Affected by maintenance', ar: 'متأثرة بالصيانة' }), count: counts.flagged },
            { value: 'all', label: t({ fr: 'Toutes', en: 'All', ar: 'الكل' }) },
          ]}
        />
        <div className="flex flex-wrap gap-2">
          <div className="relative w-56">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t({ fr: 'Intitulé, salle, nom…', en: 'Title, room, name…', ar: 'العنوان، القاعة، الاسم…' })}
              className="ps-8"
              aria-label={t({ fr: 'Rechercher', en: 'Search', ar: 'بحث' })}
            />
          </div>
          <div className="w-44">
            <Select value={buildingId} onChange={(e) => setBuildingId(e.target.value)} aria-label={t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })}>
              <option value="">{t({ fr: 'Tous bâtiments', en: 'All buildings', ar: 'كل المباني' })}</option>
              {buildings.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name.split(' — ')[0]}
                </option>
              ))}
            </Select>
          </div>
          {tab === 'all' && (
            <>
              <div className="w-44">
                <Select value={status} onChange={(e) => setStatus(e.target.value as BookingStatus | '')} aria-label={t({ fr: 'Statut', en: 'Status', ar: 'الحالة' })}>
                  <option value="">{t({ fr: 'Tous statuts', en: 'All statuses', ar: 'كل الحالات' })}</option>
                  {BOOKING_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {m.bookingStatus[s]}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="w-40">
                <Select value={type} onChange={(e) => setType(e.target.value as BookingType | '')} aria-label={t({ fr: 'Type', en: 'Type', ar: 'النوع' })}>
                  <option value="">{t({ fr: 'Tous types', en: 'All types', ar: 'كل الأنواع' })}</option>
                  {BOOKING_TYPES.map((bookingType) => (
                    <option key={bookingType} value={bookingType}>
                      {m.bookingType[bookingType]}
                    </option>
                  ))}
                </Select>
              </div>
            </>
          )}
        </div>
      </div>

      <Panel flush>
        {list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <LoadingBlock />
        ) : !list.data?.data.length ? (
          <EmptyState
            title={
              tab === 'requests'
                ? t({ fr: 'Aucune demande en attente', en: 'No pending requests', ar: 'لا توجد طلبات معلّقة' })
                : tab === 'flagged'
                  ? t({ fr: 'Aucune réservation impactée', en: 'No affected bookings', ar: 'لا توجد حجوزات متأثرة' })
                  : t({ fr: 'Aucune réservation', en: 'No bookings', ar: 'لا توجد حجوزات' })
            }
            description={tab === 'requests' ? t({ fr: 'Les nouvelles demandes de votre périmètre apparaîtront ici en temps réel.', en: 'New requests in your scope will appear here in real time.', ar: 'ستظهر الطلبات الجديدة ضمن نطاقك هنا في الوقت الفعلي.' }) : undefined}
          />
        ) : (
          <>
            <Table>
              <THead>
                <tr>
                  <TH>{t({ fr: 'Réservation', en: 'Booking', ar: 'الحجز' })}</TH>
                  <TH>{t({ fr: 'Créneau', en: 'Slot', ar: 'الموعد' })}</TH>
                  <TH>{t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })}</TH>
                  <TH>{t({ fr: 'Demandeur', en: 'Requester', ar: 'مقدّم الطلب' })}</TH>
                  <TH>{t({ fr: 'Statut', en: 'Status', ar: 'الحالة' })}</TH>
                  <TH />
                </tr>
              </THead>
              <tbody>
                {list.data.data.map((b) => (
                  <TR key={b.id}>
                    <TD className="max-w-xs">
                      <Link href={`/bookings/${b.id}`} className="flex items-center gap-1.5 font-medium text-ink hover:text-brand-700">
                        {b.flaggedTicketId && <TriangleAlert className="size-3.5 shrink-0 text-warning-600" />}
                        <span className="truncate">{b.title}</span>
                      </Link>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                        <BookingTypeTag type={b.bookingType} /> · {b.headcount} {m.common.people}
                      </div>
                    </TD>
                    <TD className="whitespace-nowrap text-[13px] tabular text-ink-2">
                      <span dir="ltr">{formatSlot(b.startsAt, b.endsAt)}</span>
                    </TD>
                    <TD className="text-[13px]">
                      <span className="font-medium" dir="ltr">{b.room.code}</span>
                      <div className="text-xs text-muted">{b.room.buildingName.split(' — ')[0]}</div>
                    </TD>
                    <TD className="text-[13px] text-ink-2">
                      {fullName(b.requester)}
                      <div className="text-xs text-muted">{m.roles[b.requester.role]}</div>
                    </TD>
                    <TD>
                      <BookingStatusBadge status={b.status} short />
                    </TD>
                    <TD>{b.status === 'requested' && new Date(b.endsAt) > new Date() ? <DecisionButtons booking={b} /> : null}</TD>
                  </TR>
                ))}
              </tbody>
            </Table>
            <Pagination meta={list.data.meta} onPage={setPage} />
          </>
        )}
      </Panel>
    </RequireRole>
  );
}
