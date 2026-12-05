'use client';

import { useEffect, useId, useState } from 'react';
import { CalendarClock, Link2 } from 'lucide-react';
import { useI18n } from '@/providers/i18n-provider';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_CATEGORIES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type TaskDraft,
} from '@/features/tasks/model';

const BLANK: TaskDraft = {
  title: '',
  description: '',
  status: 'todo',
  priority: 'normal',
  category: 'other',
  owner: '',
  dueAt: null,
  link: null,
};

export function TaskFormDialog({
  open,
  mode,
  initial,
  onClose,
  onSubmit,
}: {
  open: boolean;
  mode: 'create' | 'edit';
  initial?: TaskDraft | null;
  onClose: () => void;
  onSubmit: (draft: TaskDraft) => void;
}) {
  const { m, t } = useI18n();
  const formId = useId();
  const [draft, setDraft] = useState<TaskDraft>(initial ?? BLANK);
  const [error, setError] = useState('');

  // Re-seed the form each time it is opened (including from a live signal).
  useEffect(() => {
    if (open) {
      setDraft(initial ?? BLANK);
      setError('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const update = (patch: Partial<TaskDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const submit = () => {
    if (draft.title.trim().length < 3) {
      setError(t({ fr: 'Donnez un titre de 3 caractères minimum.', en: 'Enter a title of at least 3 characters.', ar: 'أدخل عنوانًا من 3 أحرف على الأقل.' }));
      return;
    }
    onSubmit({ ...draft, title: draft.title.trim(), description: draft.description.trim(), owner: draft.owner.trim() });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={mode === 'edit' ? t({ fr: 'Modifier la tâche', en: 'Edit task', ar: 'تعديل المهمة' }) : t({ fr: 'Nouvelle tâche', en: 'New task', ar: 'مهمة جديدة' })}
      description={t({
        fr: 'Une action concrète, un responsable et une échéance.',
        en: 'A concrete action, an owner and a deadline.',
        ar: 'إجراء ملموس ومسؤول وأجل محدد.',
      })}
      footer={
        <>
          <Button onClick={onClose}>{m.common.cancel}</Button>
          <Button type="submit" form={formId} variant="primary">
            {mode === 'edit' ? m.common.save : t({ fr: 'Créer la tâche', en: 'Create task', ar: 'إنشاء المهمة' })}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-col gap-4"
      >
        <Field label={t({ fr: 'Titre', en: 'Title', ar: 'العنوان' })} required error={error || undefined}>
          {(p) => (
            <Input
              {...p}
              value={draft.title}
              onChange={(e) => {
                update({ title: e.target.value });
                if (error) setError('');
              }}
              placeholder={t({
                fr: 'Ex. Confirmer la salle de repli pour le cours de lundi',
                en: 'E.g. Confirm the backup room for Monday’s class',
                ar: 'مثال: تأكيد القاعة البديلة لدروس الاثنين',
              })}
              autoFocus
            />
          )}
        </Field>

        <Field
          label={t({ fr: 'Informations à partager', en: 'Information to share', ar: 'المعلومات المطلوب مشاركتها' })}
          hint={t({
            fr: 'Contexte, décision attendue, points de blocage…',
            en: 'Context, expected decision, blockers…',
            ar: 'السياق، القرار المنتظر، نقاط التعطيل…',
          })}
        >
          {(p) => (
            <Textarea
              {...p}
              rows={4}
              value={draft.description}
              onChange={(e) => update({ description: e.target.value })}
              placeholder={t({
                fr: 'Ce que les autres responsables doivent savoir pour avancer avant la prochaine réunion.',
                en: 'What the other managers need to know to move forward before the next meeting.',
                ar: 'ما يحتاج إليه المسؤولون الآخرون للمضي قدمًا قبل الاجتماع القادم.',
              })}
            />
          )}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t({ fr: 'Catégorie', en: 'Category', ar: 'الفئة' })}>
            {(p) => (
              <Select {...p} value={draft.category} onChange={(e) => update({ category: e.target.value as TaskDraft['category'] })}>
                {TASK_CATEGORIES.map((value) => (
                  <option key={value} value={value}>
                    {t(CATEGORY_LABELS[value])}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <Field label={t({ fr: 'Priorité', en: 'Priority', ar: 'الأولوية' })}>
            {(p) => (
              <Select {...p} value={draft.priority} onChange={(e) => update({ priority: e.target.value as TaskDraft['priority'] })}>
                {TASK_PRIORITIES.map((value) => (
                  <option key={value} value={value}>
                    {t(PRIORITY_LABELS[value])}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <Field label={t({ fr: 'Responsable', en: 'Owner', ar: 'المسؤول' })}>
            {(p) => (
              <Input
                {...p}
                value={draft.owner}
                onChange={(e) => update({ owner: e.target.value })}
                placeholder={t({ fr: 'Nom ou fonction', en: 'Name or role', ar: 'الاسم أو الوظيفة' })}
              />
            )}
          </Field>

          <Field label={t({ fr: 'Échéance', en: 'Deadline', ar: 'الأجل' })}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={draft.dueAt ?? ''}
                onChange={(e) => update({ dueAt: e.target.value || null })}
                className="tabular"
              />
            )}
          </Field>
        </div>

        <Field label={t({ fr: 'Statut', en: 'Status', ar: 'الحالة' })}>
          {(p) => (
            <Select {...p} value={draft.status} onChange={(e) => update({ status: e.target.value as TaskDraft['status'] })}>
              {TASK_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {t(STATUS_LABELS[value])}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {draft.link && (
          <div className="flex items-start gap-2 rounded-md border border-line bg-subtle px-3 py-2 text-xs text-ink-2">
            <Link2 className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0">
              <span className="block font-medium text-ink">{t(draft.link.label)}</span>
              <span className="mt-0.5 flex items-center gap-1 text-muted">
                <CalendarClock className="size-3" aria-hidden />
                {draft.link.href}
              </span>
            </span>
          </div>
        )}
      </form>
    </Dialog>
  );
}
