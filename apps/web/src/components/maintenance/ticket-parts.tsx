'use client';

import { useState } from 'react';
import { Check, FileText, ImageOff } from 'lucide-react';
import type { Attachment, MaintenanceStatus, MaintenanceTicketEvent } from '@r13/shared';
import { useAttachmentUrl, openAttachment } from '@/features/maintenance/api';
import { useI18n } from '@/providers/i18n-provider';
import { cn, formatBytes, formatDateTime, fullName } from '@/lib/utils';
import { Spinner } from '@/components/ui/spinner';

const STEPS: MaintenanceStatus[] = ['reported', 'qualified', 'planned', 'in_progress', 'completed', 'accepted'];

export function TicketStepper({ status }: { status: MaintenanceStatus }) {
  const { m, t } = useI18n();
  if (status === 'cancelled') {
    return <p className="rounded-md bg-subtle px-3 py-2 text-sm text-muted">{t({ fr: 'Ticket annulé.', en: 'Ticket cancelled.', ar: 'تم إلغاء التذكرة.' })}</p>;
  }
  const current = STEPS.indexOf(status);
  return (
    <ol className="flex items-center gap-1 overflow-x-auto pb-1" aria-label={t({ fr: 'Avancement du ticket', en: 'Ticket progress', ar: 'تقدم التذكرة' })}>
      {STEPS.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={s} className="flex min-w-0 flex-1 items-center gap-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold',
                  done && 'bg-success-700 text-white dark:bg-success-500 dark:text-brand-950',
                  active && 'bg-brand-600 text-white ring-3 ring-brand-100 dark:bg-brand-500 dark:text-brand-950',
                  !done && !active && 'bg-subtle text-faint ring-1 ring-line',
                )}
              >
                {done ? <Check className="size-3" /> : i + 1}
              </span>
              <span className={cn('truncate text-xs', active ? 'font-semibold text-ink' : done ? 'text-ink-2' : 'text-faint')}>
                {m.maintenanceStatus[s]}
              </span>
            </div>
            {i < STEPS.length - 1 && <span className={cn('h-px min-w-3 flex-1', done ? 'bg-success-600' : 'bg-line')} />}
          </li>
        );
      })}
    </ol>
  );
}

function PhotoThumb({ attachment }: { attachment: Attachment }) {
  const isImage = attachment.mimeType.startsWith('image/') && attachment.mimeType !== 'image/heic';
  const url = useAttachmentUrl(attachment.id, isImage);
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      onClick={() => void openAttachment(attachment.id)}
      className="group relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-md border border-line bg-subtle"
      title={`${attachment.originalName} — ${formatBytes(attachment.sizeBytes)}`}
    >
      {!isImage ? (
        <FileText className="size-6 text-muted" />
      ) : url.isLoading ? (
        <Spinner className="text-muted" />
      ) : url.data && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from object storage
        <img src={url.data.url} alt={attachment.originalName} className="size-full object-cover transition-transform group-hover:scale-[1.02]" onError={() => setFailed(true)} />
      ) : (
        <ImageOff className="size-5 text-faint" />
      )}
      <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1.5 py-0.5 text-start text-[10px] text-white">{attachment.originalName}</span>
    </button>
  );
}

export function PhotoGallery({ attachments }: { attachments: Attachment[] }) {
  const { t } = useI18n();
  if (!attachments.length) return <p className="text-sm text-muted">{t({ fr: 'Aucune pièce jointe.', en: 'No attachments.', ar: 'لا توجد مرفقات.' })}</p>;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {attachments.map((a) => (
        <PhotoThumb key={a.id} attachment={a} />
      ))}
    </div>
  );
}

const EVENT_LABEL: Record<string, { fr: string; en: string; ar: string }> = {
  status_change: { fr: 'Statut', en: 'Status', ar: 'الحالة' },
  progress: { fr: 'Avancement', en: 'Progress', ar: 'التقدم' },
  comment: { fr: 'Commentaire', en: 'Comment', ar: 'تعليق' },
  assignment: { fr: 'Assignation', en: 'Assignment', ar: 'الإسناد' },
  quote: { fr: 'Devis', en: 'Quote', ar: 'عرض سعر' },
  attachment: { fr: 'Pièce jointe', en: 'Attachment', ar: 'مرفق' },
  provider: { fr: 'Prestataire', en: 'Provider', ar: 'المزوّد' },
};

export function TicketTimeline({ events }: { events: MaintenanceTicketEvent[] }) {
  const { m, t } = useI18n();
  return (
    <ol className="relative space-y-4 border-s border-line ps-4">
      {[...events].reverse().map((e) => (
        <li key={e.id} className="relative">
          <span
            className={cn(
              'absolute -start-[21px] top-1 size-2.5 rounded-full border-2 border-surface',
              e.eventType === 'status_change' ? 'bg-brand-500' : e.eventType === 'comment' ? 'bg-faint' : 'bg-warning-500',
            )}
          />
          <p className="text-[13px] text-ink">
            <span className="font-medium">
              {e.toStatus ? m.maintenanceStatus[e.toStatus] : EVENT_LABEL[e.eventType] ? t(EVENT_LABEL[e.eventType]) : e.eventType}
            </span>
            {e.message && <span className="text-ink-2"> — {e.message}</span>}
          </p>
          <p className="text-[11px] text-muted">
            {e.actor ? fullName(e.actor) : t({ fr: 'Système', en: 'System', ar: 'النظام' })} · {formatDateTime(e.createdAt)}
          </p>
        </li>
      ))}
    </ol>
  );
}
