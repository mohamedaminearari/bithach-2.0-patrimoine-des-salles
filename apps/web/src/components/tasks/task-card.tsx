'use client';

import { CalendarClock, DoorOpen, GraduationCap, MessageSquare, Users, Wrench, CalendarDays, ClipboardList } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useI18n } from '@/providers/i18n-provider';
import { Badge, type Tone } from '@/components/ui/badge';
import { cn, formatDate } from '@/lib/utils';
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  dueDate,
  isTaskOverdue,
  type CoordinationTask,
  type CoordinationTaskCategory,
} from '@/features/tasks/model';

export const CATEGORY_ICONS: Record<CoordinationTaskCategory, LucideIcon> = {
  maintenance: Wrench,
  bookings: CalendarDays,
  rooms: DoorOpen,
  teaching: GraduationCap,
  team: Users,
  other: ClipboardList,
};

export const PRIORITY_TONES: Record<CoordinationTask['priority'], Tone> = {
  high: 'danger',
  normal: 'warning',
  low: 'neutral',
};

export const STATUS_TONES: Record<CoordinationTask['status'], Tone> = {
  todo: 'neutral',
  in_progress: 'brand',
  blocked: 'danger',
  done: 'success',
};

export function TaskCard({ task, onOpen }: { task: CoordinationTask; onOpen: (task: CoordinationTask) => void }) {
  const { t } = useI18n();
  const Icon = CATEGORY_ICONS[task.category];
  const overdue = isTaskOverdue(task);
  return (
    <button
      type="button"
      onClick={() => onOpen(task)}
      className={cn(
        'group w-full rounded-lg border border-line bg-surface p-3 text-start shadow-xs transition-all duration-150',
        'hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand-100',
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <Badge tone={PRIORITY_TONES[task.priority]} dot>
          {t(PRIORITY_LABELS[task.priority])}
        </Badge>
        <span className="inline-flex min-w-0 items-center gap-1 text-[11px] font-medium text-muted">
          <Icon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{t(CATEGORY_LABELS[task.category])}</span>
        </span>
      </span>

      <span
        className={cn(
          'mt-2 block line-clamp-2 text-[13px] font-semibold leading-snug',
          task.status === 'done' ? 'text-muted line-through' : 'text-ink',
        )}
      >
        {task.title}
      </span>

      {task.description && <span className="mt-1 block line-clamp-2 text-xs leading-relaxed text-muted">{task.description}</span>}

      <span className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
        {task.dueAt && (
          <span className={cn('inline-flex items-center gap-1', overdue && 'font-medium text-danger-700')}>
            <CalendarClock className="size-3.5" aria-hidden />
            {formatDate(dueDate(task.dueAt), 'd MMM')}
          </span>
        )}
        {task.comments.length > 0 && (
          <span className="inline-flex items-center gap-1">
            <MessageSquare className="size-3.5" aria-hidden />
            {task.comments.length}
          </span>
        )}
        {overdue && <span className="rounded-full bg-danger-50 px-1.5 py-0.5 font-medium text-danger-700">{t({ fr: 'En retard', en: 'Overdue', ar: 'متأخرة' })}</span>}
      </span>

      {task.owner && (
        <span className="mt-2 flex items-center gap-1.5 border-t border-line pt-2 text-[11px] text-ink-2">
          <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-brand-100 text-[8px] font-bold text-brand-700">
            {task.owner.slice(0, 1).toUpperCase()}
          </span>
          <span className="truncate">{task.owner}</span>
        </span>
      )}
    </button>
  );
}
