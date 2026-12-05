'use client';

import Link from 'next/link';
import { useMemo, type ReactNode } from 'react';
import { endOfDay, format, startOfDay } from 'date-fns';
import { CalendarPlus, ChevronLeft, ExternalLink, Wrench } from 'lucide-react';
import type { CalendarEvent } from '@r13/shared';
import { useCalendar } from '@/features/calendar/api';
import { useRoom, useRoomHistory } from '@/features/rooms/api';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { bookingHref, ROOM_STATE_TONE, roomState, type Slot } from '@/features/campus-map/utils';
import { EQUIPMENT_ICONS } from '@/components/rooms/equipment';
import { Badge, BookingStatusBadge, BookingTypeTag, MaintenanceStatusBadge, RoomStatusBadge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { DescriptionList } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/spinner';
import { Alert, ErrorState } from '@/components/ui/states';
import { useI18n } from '@/providers/i18n-provider';
import { cn, floorLabel, formatDate, formatTime } from '@/lib/utils';

const OPEN_TICKET_STATUSES = new Set(['reported', 'qualified', 'planned', 'in_progress', 'completed']);

function DaySchedule({ events, loading }: { events: CalendarEvent[]; loading: boolean }) {
  const { t } = useI18n();
  if (loading) return <div className="space-y-1.5">{Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div>;
  if (!events.length)
    return (
      <p className="rounded-md bg-subtle px-3 py-2.5 text-xs text-muted">
        {t({ fr: 'Aucune réservation ni intervention ce jour.', en: 'No booking or intervention on this day.', ar: 'لا يوجد حجز أو تدخل في هذا اليوم.' })}
      </p>
    );
  return (
    <ol className="divide-y divide-line rounded-md border border-line">
      {events.map((e) => (
        <li key={`${e.kind}-${e.id}`} className={cn('flex gap-3 px-3 py-2', e.kind === 'maintenance' && 'hatch')}>
          <span className="w-[74px] shrink-0 pt-px text-xs font-medium text-ink-2 tabular">
            {formatTime(e.startsAt)}–{formatTime(e.endsAt)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-ink">
              {e.kind === 'maintenance'
                ? `${t({ fr: 'Maintenance', en: 'Maintenance', ar: 'صيانة' })}${e.ticketNumber ? ` · ${e.ticketNumber}` : ''}`
                : e.title}
            </p>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              {e.bookingType && <BookingTypeTag type={e.bookingType} />}
              {e.status && e.status !== 'confirmed' && <BookingStatusBadge status={e.status} short />}
              {e.organizerName && <span className="text-[11px] text-muted">{e.organizerName}</span>}
              {e.isMine && <Badge tone="brand">{t({ fr: 'Vous', en: 'You', ar: 'أنت' })}</Badge>}
            </div>
          </div>
          {e.kind === 'booking' && e.isMine && (
            <Link href={`/bookings/${e.id}`} className="self-center text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">
              {t({ fr: 'Voir', en: 'View', ar: 'عرض' })}
            </Link>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Details of a room selected on the map: characteristics, availability on the slot, day schedule, booking entry point. */
export function RoomPanel({
  roomId,
  slotAvailable,
  slot,
  onBack,
  backLabel,
  context,
}: {
  roomId: string;
  /** Rendered under the back link (e.g. the floor schematic with the room highlighted). */
  context?: ReactNode;
  /** Availability on the chosen slot, from the building's room search (undefined while unknown). */
  slotAvailable: boolean | undefined;
  slot: Slot | null;
  onBack: () => void;
  backLabel: string;
}) {
  const { m, t } = useI18n();
  const user = useCurrentUser();
  const room = useRoom(roomId);
  const history = useRoomHistory(roomId, !!room.data);
  const dayKey = slot?.date ?? format(new Date(), 'yyyy-MM-dd');
  const day = new Date(`${dayKey}T00:00`);
  const range = useMemo(() => {
    const d = new Date(`${dayKey}T00:00`);
    return { from: startOfDay(d).toISOString(), to: endOfDay(d).toISOString() };
  }, [dayKey]);
  const calendar = useCalendar({ ...range, roomId, includeMaintenance: true });
  const events = useMemo(
    () => [...(calendar.data?.events ?? [])].sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    [calendar.data],
  );

  const back = (
    <button type="button" onClick={onBack} className="-ms-1 mb-3 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-muted hover:text-ink">
      <ChevronLeft className="size-3.5 rtl:rotate-180" /> {backLabel}
    </button>
  );

  if (room.isLoading) {
    return (
      <div>
        {back}
        <div className="space-y-3">
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-24" />
          <Skeleton className="h-16" />
        </div>
      </div>
    );
  }
  if (room.error || !room.data) {
    return (
      <div>
        {back}
        <ErrorState error={room.error} onRetry={() => room.refetch()} className="py-8" />
      </div>
    );
  }

  const r = room.data;
  const state = roomState({ status: r.status, isAvailable: slotAvailable });
  const openTickets = (history.data ?? []).filter((t) => OPEN_TICKET_STATUSES.has(t.status));
  const bookable = r.status === 'available';
  const mayBook = can.book(user);

  return (
    <div className="animate-fade-in">
      {back}
      {context && <div className="mb-4">{context}</div>}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">{r.code}</h3>
          <p className="text-sm text-ink-2">{r.name}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {r.status !== 'available' ? (
            <RoomStatusBadge status={r.status} />
          ) : slot && slotAvailable !== undefined ? (
            <Badge tone={ROOM_STATE_TONE[state]} dot>
              {state === 'busy'
                ? t({ fr: 'Occupée sur le créneau', en: 'In use for this slot', ar: 'مشغولة في هذه الفترة' })
                : t({ fr: 'Libre sur le créneau', en: 'Free for this slot', ar: 'متاحة في هذه الفترة' })}
            </Badge>
          ) : (
            <RoomStatusBadge status={r.status} />
          )}
        </div>
      </div>

      <DescriptionList
        className="mt-4 grid-cols-2 sm:grid-cols-2"
        items={[
          { label: t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' }), value: r.buildingName.split(' — ')[0] },
          { label: t({ fr: 'Étage', en: 'Floor', ar: 'الطابق' }), value: floorLabel(r.floor) },
          { label: t({ fr: 'Type', en: 'Type', ar: 'النوع' }), value: m.roomType[r.type] },
          {
            label: t({ fr: 'Capacité', en: 'Capacity', ar: 'السعة' }),
            value: (
              <span className="tabular">
                {t({ fr: '{count} places', en: '{count} seats', ar: '{count} مقعدًا' }, { count: r.capacity })}{' '}
                <span className="text-muted">{t({ fr: '(max. {max})', en: '(max. {max})', ar: '(الحد الأقصى {max})' }, { max: r.maxCapacity })}</span>
              </span>
            ),
          },
          { label: t({ fr: 'Surface', en: 'Area', ar: 'المساحة' }), value: r.areaM2 ? `${r.areaM2} m²` : '—' },
          {
            label: t({ fr: 'Gestion', en: 'Management', ar: 'التسيير' }),
            value: r.departmentName?.replace(/^Département (d'|de )/, '') ?? t({ fr: 'Mutualisée', en: 'Shared', ar: 'مشتركة' }),
          },
        ]}
      />
      {r.description && <p className="mt-3 text-[13px] text-ink-2">{r.description}</p>}

      <div className="mt-4">
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{t({ fr: 'Équipements', en: 'Equipment', ar: 'التجهيزات' })}</h4>
        {r.equipment.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {r.equipment.map((e) => {
              const Icon = EQUIPMENT_ICONS[e.code];
              return (
                <li key={e.code} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1 text-xs text-ink-2">
                  <Icon className="size-3.5" aria-hidden />
                  {m.equipment[e.code]}
                  {e.quantity > 1 && <span className="text-muted tabular">×{e.quantity}</span>}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-xs text-muted">{t({ fr: 'Aucun équipement référencé.', en: 'No equipment recorded.', ar: 'لا توجد تجهيزات مسجّلة.' })}</p>
        )}
      </div>

      {r.status === 'maintenance' && (
        <div className="mt-4">
          <Alert
            tone="warning"
            icon={<Wrench className="size-4" />}
            title={t({ fr: 'Salle en maintenance', en: 'Room under maintenance', ar: 'قاعة قيد الصيانة' })}
          >
            {t({
              fr: 'Elle ne peut pas être réservée tant que l’intervention n’est pas réceptionnée.',
              en: 'It cannot be booked until the intervention has been signed off.',
              ar: 'لا يمكن حجزها إلى أن يتم استلام التدخل.',
            })}
          </Alert>
        </div>
      )}
      {r.status === 'inactive' && (
        <div className="mt-4">
          <Alert tone="warning" title={t({ fr: 'Salle inactive', en: 'Inactive room', ar: 'قاعة غير مفعّلة' })}>
            {t({ fr: 'Cette salle n’est pas proposée à la réservation.', en: 'This room is not offered for booking.', ar: 'هذه القاعة غير متاحة للحجز.' })}
          </Alert>
        </div>
      )}

      {r.canManage && openTickets.length > 0 && (
        <div className="mt-4">
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
            {t({ fr: 'Tickets de maintenance ouverts', en: 'Open maintenance tickets', ar: 'تذاكر الصيانة المفتوحة' })}
          </h4>
          <ul className="divide-y divide-line rounded-md border border-line">
            {openTickets.map((ticket) => (
              <li key={ticket.id}>
                <Link href={`/maintenance/${ticket.id}`} className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-subtle/60">
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium text-ink">{ticket.title}</span>
                    <span className="text-[11px] text-muted">{ticket.ticketNumber}</span>
                  </span>
                  <MaintenanceStatusBadge status={ticket.status} />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4">
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
          {t({ fr: 'Occupation · {date}', en: 'Occupancy · {date}', ar: 'الإشغال · {date}' }, { date: formatDate(day, 'EEEE d MMMM') })}
        </h4>
        {calendar.error ? (
          <p className="text-xs text-danger-700">
            {t({ fr: 'Impossible de charger l’occupation de la salle.', en: 'Could not load the room’s occupancy.', ar: 'تعذّر تحميل إشغال القاعة.' })}
          </p>
        ) : (
          <DaySchedule events={events} loading={calendar.isLoading} />
        )}
      </div>

      <div className="mt-5 flex flex-col gap-2 border-t border-line pt-4">
        {bookable && mayBook ? (
          <ButtonLink href={bookingHref(r.id, slot)} variant="primary" icon={<CalendarPlus className="size-4" />}>
            {t({ fr: 'Réserver cette salle', en: 'Book this room', ar: 'احجز هذه القاعة' })}
          </ButtonLink>
        ) : !mayBook ? (
          <p className="rounded-md bg-subtle px-3 py-2 text-center text-xs text-muted">
            {t({
              fr: 'Consultation seule : les étudiants ne réservent pas (RG-09)',
              en: 'View only: students cannot book rooms (RG-09)',
              ar: 'للاطلاع فقط: لا يحجز الطلبة القاعات (RG-09)',
            })}
          </p>
        ) : (
          <p className="rounded-md bg-subtle px-3 py-2 text-center text-xs text-muted">
            {t(
              { fr: 'Réservation indisponible ({status})', en: 'Booking unavailable ({status})', ar: 'الحجز غير متاح ({status})' },
              { status: m.roomStatus[r.status].toLowerCase() },
            )}
          </p>
        )}
        {bookable && state === 'busy' && (
          <p className="text-center text-[11px] text-muted">
            {t({
              fr: 'Occupée sur ce créneau : le formulaire proposera des créneaux ou salles alternatifs.',
              en: 'In use for this slot: the form will suggest alternative slots or rooms.',
              ar: 'مشغولة في هذه الفترة: سيقترح النموذج فترات أو قاعات بديلة.',
            })}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <ButtonLink href={`/rooms/${r.id}`} size="sm" icon={<ExternalLink className="size-3.5" />}>
            {t({ fr: 'Fiche complète', en: 'Full details', ar: 'البطاقة الكاملة' })}
          </ButtonLink>
          <ButtonLink href={`/maintenance/new?roomId=${r.id}`} size="sm" icon={<Wrench className="size-3.5" />}>
            {m.nav.reportFault}
          </ButtonLink>
        </div>
      </div>
    </div>
  );
}
