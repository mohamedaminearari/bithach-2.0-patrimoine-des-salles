'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowUpRight, CalendarClock, MessageSquare, Send, Trash2 } from 'lucide-react';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { cn, formatDate, formatDateTime } from '@/lib/utils';
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_STATUSES,
  dueDate,
  isTaskOverdue,
  type CoordinationTask,
  type CoordinationTaskStatus,
} from '@/features/tasks/model';
import { PRIORITY_TONES, STATUS_TONES, CATEGORY_ICONS } from './task-card';

export function TaskDetailDialog({
  task,
  open,
  onClose,
  onStatusChange,
  onComment,
  onEdit,
  onDelete,
}: {
  task: CoordinationTask | null;
  open: boolean;
  onClose: () => void;
  onStatusChange: (id: string, status: CoordinationTaskStatus) => void;
  onComment: (id: string, body: string) => void;
  onEdit: (task: CoordinationTask) => void;
  onDelete: (id: string) => void;
}) {
  const { m, t } = useI18n();
  const user = useCurrentUser();
  const [comment, setComment] = useState('');
  const [confirming, setConfirming] = useState(false);

  // A draft reply belongs to one task only; clear it when the dialog changes target.
  useEffect(() => {
    setComment('');
    setConfirming(false);
  }, [open, task?.id]);

  if (!task) return null;

  const Icon = CATEGORY_ICONS[task.category];
  const overdue = isTaskOverdue(task);

  const close = () => {
    setComment('');
    setConfirming(false);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      size="lg"
      title={task.title}
      description={
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="inline-flex items-center gap-1">
            <Icon className="size-3.5" aria-hidden />
            {t(CATEGORY_LABELS[task.category])}
          </span>
          <span aria-hidden>·</span>
          <span>
            {t({ fr: 'Créée par', en: 'Created by', ar: 'أنشأها' })} {task.createdBy}
          </span>
        </span>
      }
      footer={
        confirming ? (
          <>
            <span className="me-auto text-xs font-medium text-danger-700">
              {t({ fr: 'Supprimer définitivement cette tâche ?', en: 'Delete this task permanently?', ar: 'حذف هذه المهمة نهائيًا؟' })}
            </span>
            <Button size="sm" onClick={() => setConfirming(false)}>
              {m.common.cancel}
            </Button>
            <Button
              size="sm"
              variant="danger"
              icon={<Trash2 className="size-3.5" />}
              onClick={() => {
                onDelete(task.id);
                close();
              }}
            >
              {t({ fr: 'Supprimer', en: 'Delete', ar: 'حذف' })}
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="me-auto"
              icon={<Trash2 className="size-3.5 text-danger-700" />}
              onClick={() => setConfirming(true)}
            >
              <span className="text-danger-700">{t({ fr: 'Supprimer', en: 'Delete', ar: 'حذف' })}</span>
            </Button>
            <Button size="sm" onClick={() => onEdit(task)}>
              {m.common.edit}
            </Button>
            <Button size="sm" variant="primary" onClick={close}>
              {m.common.close}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={STATUS_TONES[task.status]} dot>
            {t(STATUS_LABELS[task.status])}
          </Badge>
          <Badge tone={PRIORITY_TONES[task.priority]}>{t(PRIORITY_LABELS[task.priority])}</Badge>
          {overdue && (
            <Badge tone="danger" dot>
              {t({ fr: 'En retard', en: 'Overdue', ar: 'متأخرة' })}
            </Badge>
          )}
        </div>

        {task.description && <p className="whitespace-pre-line text-sm leading-relaxed text-ink-2">{task.description}</p>}

        <dl className="grid gap-x-6 gap-y-3 rounded-lg border border-line bg-subtle/60 p-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">{t({ fr: 'Responsable', en: 'Owner', ar: 'المسؤول' })}</dt>
            <dd className="mt-0.5 text-ink">{task.owner || '—'}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">{t({ fr: 'Échéance', en: 'Deadline', ar: 'الأجل' })}</dt>
            <dd className={cn('mt-0.5 inline-flex items-center gap-1.5', overdue ? 'font-medium text-danger-700' : 'text-ink')}>
              {task.dueAt ? (
                <>
                  <CalendarClock className="size-3.5" aria-hidden />
                  {formatDate(dueDate(task.dueAt), 'd MMM yyyy')}
                </>
              ) : (
                '—'
              )}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">{t({ fr: 'Dernière mise à jour', en: 'Last update', ar: 'آخر تحديث' })}</dt>
            <dd className="mt-0.5 text-ink-2">{formatDateTime(task.updatedAt)}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">{t({ fr: 'Référence liée', en: 'Linked record', ar: 'مرجع مرتبط' })}</dt>
            <dd className="mt-0.5">
              {task.link ? (
                <Link href={task.link.href} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline">
                  {t(task.link.label)}
                  <ArrowUpRight className="size-3.5 rtl:-scale-x-100" aria-hidden />
                </Link>
              ) : (
                <span className="text-ink-2">—</span>
              )}
            </dd>
          </div>
        </dl>

        <section aria-labelledby="task-status-title">
          <h3 id="task-status-title" className="text-xs font-semibold uppercase tracking-wide text-muted">
            {t({ fr: 'Faire avancer la tâche', en: 'Move the task forward', ar: 'دفع المهمة قدمًا' })}
          </h3>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {TASK_STATUSES.map((status) => (
              <Button
                key={status}
                size="sm"
                variant={task.status === status ? (status === 'blocked' ? 'danger' : 'primary') : 'secondary'}
                aria-pressed={task.status === status}
                onClick={() => onStatusChange(task.id, status)}
              >
                {t(STATUS_LABELS[status])}
              </Button>
            ))}
          </div>
        </section>

        <section aria-labelledby="task-thread-title">
          <h3 id="task-thread-title" className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
            <MessageSquare className="size-3.5" aria-hidden />
            {t({ fr: 'Fil de coordination', en: 'Coordination thread', ar: 'خيط التنسيق' })}
            <span className="rounded-full bg-subtle px-1.5 text-[11px] tabular">{task.comments.length}</span>
          </h3>

          {task.comments.length > 0 ? (
            <ol className="mt-3 space-y-3">
              {task.comments.map((entry) => (
                <li key={entry.id} className="flex gap-2.5">
                  <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-[10px] font-bold text-brand-700">
                    {entry.author.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2">
                    <p className="text-[11px] text-muted">
                      <span className="font-semibold text-ink-2">{entry.author}</span> · {formatDateTime(entry.createdAt)}
                    </p>
                    <p className="mt-1 whitespace-pre-line text-[13px] leading-relaxed text-ink">{entry.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 rounded-md border border-dashed border-line px-3 py-3 text-xs text-muted">
              {t({
                fr: 'Aucun échange pour l’instant. Ajoutez l’information utile aux autres responsables.',
                en: 'No exchange yet. Add the information the other managers need.',
                ar: 'لا توجد مناقشات بعد. أضف المعلومات التي يحتاجها المسؤولون الآخرون.',
              })}
            </p>
          )}

          <form
            className="mt-3 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!comment.trim()) return;
              onComment(task.id, comment);
              setComment('');
            }}
          >
            <label htmlFor="task-comment" className="sr-only">
              {t({ fr: 'Ajouter un message', en: 'Add a message', ar: 'إضافة رسالة' })}
            </label>
            <Textarea
              id="task-comment"
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={t({
                fr: `Répondre en tant que ${m.roles[user.role]}…`,
                en: `Reply as ${m.roles[user.role]}…`,
                ar: `الرد بصفتك ${m.roles[user.role]}…`,
              })}
            />
            <div className="flex justify-end">
              <Button type="submit" size="sm" variant="primary" icon={<Send className="size-3.5 rtl:-scale-x-100" />} disabled={!comment.trim()}>
                {t({ fr: 'Publier', en: 'Post', ar: 'نشر' })}
              </Button>
            </div>
          </form>
        </section>
      </div>
    </Dialog>
  );
}
