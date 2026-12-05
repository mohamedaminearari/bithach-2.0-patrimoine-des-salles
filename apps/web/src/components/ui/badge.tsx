'use client';

import type { ReactNode } from 'react';
import type { BookingStatus, BookingType, MaintenanceStatus, MaintenanceUrgency, RoomStatus, RiskLevel, BookingLifecycleStatus } from '@r13/shared';
import { useI18n } from '@/providers/i18n-provider';
import { cn } from '@/lib/utils';

export type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger';

const tones: Record<Tone, string> = {
  neutral: 'bg-subtle text-ink-2 ring-line',
  brand: 'bg-brand-50 text-brand-700 ring-brand-200 dark:text-brand-300',
  success: 'bg-success-50 text-success-700 ring-success-600/20',
  warning: 'bg-warning-50 text-warning-700 ring-warning-600/25',
  danger: 'bg-danger-50 text-danger-700 ring-danger-600/20',
};

const dots: Record<Tone, string> = {
  neutral: 'bg-faint',
  brand: 'bg-brand-500',
  success: 'bg-success-500',
  warning: 'bg-warning-500',
  danger: 'bg-danger-500',
};

export function Badge({ tone = 'neutral', dot, children, className }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5.5 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-medium ring-1 ring-inset',
        tones[tone],
        className,
      )}
    >
      {dot && <span className={cn('size-1.5 rounded-full', dots[tone])} aria-hidden />}
      {children}
    </span>
  );
}

const bookingStatusTone: Record<BookingStatus, Tone> = {
  confirmed: 'success',
  requested: 'warning',
  pending_arbitration: 'warning',
  refused: 'danger',
  cancelled: 'neutral',
};

export function BookingStatusBadge({ status, short }: { status: BookingStatus; short?: boolean }) {
  const { m } = useI18n();
  return (
    <Badge tone={bookingStatusTone[status]} dot>
      {short ? m.bookingStatusShort[status] : m.bookingStatus[status]}
    </Badge>
  );
}

const roomStatusTone: Record<RoomStatus, Tone> = { available: 'success', maintenance: 'warning', inactive: 'neutral' };

export function RoomStatusBadge({ status }: { status: RoomStatus }) {
  const { m } = useI18n();
  return (
    <Badge tone={roomStatusTone[status]} dot>
      {m.roomStatus[status]}
    </Badge>
  );
}

const maintenanceTone: Record<MaintenanceStatus, Tone> = {
  reported: 'warning',
  qualified: 'brand',
  planned: 'warning',
  in_progress: 'warning',
  completed: 'success',
  accepted: 'neutral',
  cancelled: 'neutral',
};

export function MaintenanceStatusBadge({ status }: { status: MaintenanceStatus }) {
  const { m } = useI18n();
  return (
    <Badge tone={maintenanceTone[status]} dot>
      {m.maintenanceStatus[status]}
    </Badge>
  );
}

const urgencyTone: Record<MaintenanceUrgency, Tone> = { normal: 'neutral', important: 'warning', urgent: 'danger' };
const riskTone: Record<RiskLevel, Tone> = { low: 'neutral', medium: 'warning', high: 'danger', critical: 'danger' };

export function UrgencyBadge({ urgency }: { urgency: MaintenanceUrgency }) {
  const { m } = useI18n();
  return <Badge tone={urgencyTone[urgency]}>{m.urgency[urgency]}</Badge>;
}

/** Risk level of a condition-assessment finding. */
export function RiskBadge({ risk }: { risk: RiskLevel }) {
  const { m } = useI18n();
  return <Badge tone={riskTone[risk]}>{m.risk[risk]}</Badge>;
}

/** V2 lifecycle status (« déplacée » is a confirmed booking moved to another room). */
const lifecycleTone: Record<BookingLifecycleStatus, Tone> = {
  requested: 'warning',
  confirmed: 'success',
  moved: 'brand',
  refused: 'danger',
  cancelled: 'neutral',
  pending_arbitration: 'warning',
};
export function LifecycleBadge({ status }: { status: BookingLifecycleStatus }) {
  const { m } = useI18n();
  return (
    <Badge tone={lifecycleTone[status]} dot>
      {m.lifecycle[status]}
    </Badge>
  );
}

export const BOOKING_TYPE_COLORS: Record<BookingType, string> = {
  class: 'var(--color-type-class)',
  exam: 'var(--color-type-exam)',
  event: 'var(--color-type-event)',
  defense: 'var(--color-type-defense)',
  meeting: 'var(--color-type-meeting)',
  makeup: 'var(--color-type-makeup)',
  free_use: 'var(--color-type-free)',
};

export function BookingTypeTag({ type }: { type: BookingType }) {
  const { m } = useI18n();
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-2">
      <span className="size-2 rounded-[3px]" style={{ background: BOOKING_TYPE_COLORS[type] }} aria-hidden />
      {m.bookingType[type]}
    </span>
  );
}
