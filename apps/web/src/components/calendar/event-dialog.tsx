'use client';

import Link from 'next/link';
import { TriangleAlert, Wrench } from 'lucide-react';
import type { CalendarEvent } from '@r13/shared';
import { useI18n } from '@/providers/i18n-provider';
import { BookingStatusBadge, BookingTypeTag } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { DescriptionList } from '@/components/ui/panel';
import { formatDuration, formatSlot } from '@/lib/utils';

export function EventDialog({
  event,
  onClose,
  canOpenBooking = () => true,
}: {
  event: CalendarEvent | null;
  onClose: () => void;
  canOpenBooking?: (e: CalendarEvent) => boolean;
}) {
  const { m, t } = useI18n();
  if (!event) return <Dialog open={false} onClose={onClose} title="">{null}</Dialog>;
  const maintenance = event.kind === 'maintenance';
  return (
    <Dialog
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          {maintenance && <Wrench className="size-4 text-warning-700" />}
          {event.title}
        </span>
      }
      description={<span dir="ltr">{formatSlot(event.startsAt, event.endsAt)}</span>}
      footer={
        maintenance ? (
          event.ticketId ? (
            <ButtonLink href={`/maintenance/${event.ticketId}`} variant="primary" size="sm">
              {t({ fr: 'Voir le ticket {number}', en: 'View ticket {number}', ar: 'عرض التذكرة {number}' }, { number: event.ticketNumber ?? '' })}
            </ButtonLink>
          ) : undefined
        ) : canOpenBooking(event) ? (
          <ButtonLink href={`/bookings/${event.id}`} variant="primary" size="sm">
            {t({ fr: 'Ouvrir la réservation', en: 'Open booking', ar: 'فتح الحجز' })}
          </ButtonLink>
        ) : undefined
      }
    >
      <DescriptionList
        items={[
          {
            label: t({ fr: 'Salle', en: 'Room', ar: 'القاعة' }),
            value: (
              <Link href={`/rooms/${event.roomId}`} className="font-medium text-brand-700 hover:underline">
                {event.roomCode}
              </Link>
            ),
          },
          { label: t({ fr: 'Durée', en: 'Duration', ar: 'المدة' }), value: formatDuration(event.startsAt, event.endsAt) },
          ...(maintenance
            ? [
                {
                  label: t({ fr: 'Nature', en: 'Nature', ar: 'الطبيعة' }),
                  value: t({
                    fr: 'Indisponibilité pour maintenance',
                    en: 'Unavailable due to maintenance',
                    ar: 'غير متاحة لأغراض الصيانة',
                  }),
                },
              ]
            : [
                { label: t({ fr: 'Type', en: 'Type', ar: 'النوع' }), value: event.bookingType ? <BookingTypeTag type={event.bookingType} /> : '—' },
                {
                  label: t({ fr: 'Statut', en: 'Status', ar: 'الحالة' }),
                  value: event.status ? <BookingStatusBadge status={event.status} /> : '—',
                },
                {
                  label: t({ fr: 'Organisateur', en: 'Organiser', ar: 'المنظِّم' }),
                  value:
                    event.organizerName ?? (event.isMine ? t({ fr: 'Vous', en: 'You', ar: 'أنت' }) : t({ fr: 'Non communiqué', en: 'Not provided', ar: 'غير مُعلن' })),
                },
                ...(event.isEdt ? [{ label: t({ fr: 'Origine', en: 'Source', ar: 'المصدر' }), value: t({ fr: 'Emploi du temps (R2)', en: 'Timetable (R2)', ar: 'الجدول الزمني (R2)' }) }] : []),
                ...(event.used !== null && event.used !== undefined && new Date(event.endsAt) < new Date()
                  ? [
                      {
                        label: t({ fr: 'Utilisation (RG-11)', en: 'Usage (RG-11)', ar: 'الاستخدام (RG-11)' }),
                        value: event.used
                          ? t({ fr: 'Utilisée', en: 'Used', ar: 'مُستخدَمة' })
                          : t({ fr: 'Non utilisée', en: 'Not used', ar: 'غير مُستخدَمة' }),
                      },
                    ]
                  : []),
              ]),
        ]}
      />
      {event.flagged && (
        <p className="mt-4 flex items-center gap-2 rounded-md bg-warning-50 px-3 py-2 text-[13px] text-warning-700">
          <TriangleAlert className="size-4" />
          {t({
            fr: 'Cette réservation chevauche une intervention de maintenance planifiée.',
            en: 'This booking overlaps a scheduled maintenance intervention.',
            ar: 'يتقاطع هذا الحجز مع تدخل صيانة مبرمج.',
          })}
        </p>
      )}
      {!maintenance && !event.isMine && (
        <p className="mt-4 text-xs text-muted">
          {t({
            fr: 'Les détails complets sont visibles par le demandeur et les gestionnaires de la salle.',
            en: 'Full details are visible to the requester and the room managers.',
            ar: 'تظهر التفاصيل الكاملة لمقدّم الطلب ومسؤولي القاعة.',
          })}
        </p>
      )}
    </Dialog>
  );
}

export function CalendarLegend() {
  const { m } = useI18n();
  const items: { label: string; className: string; style?: React.CSSProperties }[] = [
    { label: m.bookingType.class, className: '', style: { background: 'var(--color-type-class)' } },
    { label: m.bookingType.exam, className: '', style: { background: 'var(--color-type-exam)' } },
    { label: m.bookingType.event, className: '', style: { background: 'var(--color-type-event)' } },
    { label: m.bookingType.defense, className: '', style: { background: 'var(--color-type-defense)' } },
    { label: m.bookingType.meeting, className: '', style: { background: 'var(--color-type-meeting)' } },
    { label: m.bookingType.makeup, className: '', style: { background: 'var(--color-type-makeup)' } },
    { label: m.bookingType.free_use, className: '', style: { background: 'var(--color-type-free)' } },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-ink-2">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px]" style={i.style} />
          {i.label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span className="hatch size-2.5 rounded-[3px] border border-warning-600/40" />
        {m.nav.maintenance}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] border border-dashed border-ink-2/50" />
        {m.bookingStatusShort.requested}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] border-[1.5px] border-dashed border-warning-600" />
        {m.bookingStatus.pending_arbitration}
      </span>
    </div>
  );
}
