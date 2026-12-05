'use client';

import { useMemo, useState } from 'react';
import {
  Ban,
  CircleCheck,
  ClipboardCopy,
  ClipboardList,
  Clock,
  Laptop,
  ListTodo,
  MessageSquare,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type { CoordinationTask, CoordinationTaskCategory, CoordinationTaskPriority, CoordinationTaskStatus, TaskDraft } from '@/features/tasks/model';
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_CATEGORIES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  dueDate,
  isTaskDueSoon,
  isTaskOverdue,
} from '@/features/tasks/model';
import { useCoordinationTasks } from '@/features/tasks/use-tasks';
import { useDashboard } from '@/hooks/use-admin';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { RequireRole } from '@/components/layout/require-role';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Stat } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/spinner';
import { EmptyState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { CoordinationSignals } from '@/components/tasks/coordination-signals';
import { STATUS_TONES, TaskCard } from '@/components/tasks/task-card';
import { TaskDetailDialog } from '@/components/tasks/task-detail-dialog';
import { TaskFormDialog } from '@/components/tasks/task-form-dialog';
import { cn, formatDate, formatRelative, fullName } from '@/lib/utils';

const STATUS_DOTS: Record<CoordinationTaskStatus, string> = {
  todo: 'bg-faint',
  in_progress: 'bg-brand-500',
  blocked: 'bg-danger-500',
  done: 'bg-success-500',
};

export default function TasksPage() {
  return (
    <RequireRole allow={can.viewTasks}>
      <TasksWorkspace />
    </RequireRole>
  );
}

function TasksWorkspace() {
  const { m, t } = useI18n();
  const user = useCurrentUser();
  const toast = useToast();
  const { tasks, createTask, updateTask, moveTask, addComment, removeTask, removeSamples } = useCoordinationTasks();
  const { data: summary, isLoading: summaryLoading } = useDashboard();

  const [query, setQuery] = useState('');
  const [priority, setPriority] = useState<CoordinationTaskPriority | ''>('');
  const [category, setCategory] = useState<CoordinationTaskCategory | ''>('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formInitial, setFormInitial] = useState<TaskDraft | null>(null);

  const counts = useMemo(() => {
    const all = tasks ?? [];
    const active = all.filter((task) => task.status !== 'done');
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return {
      open: active.length,
      todo: all.filter((task) => task.status === 'todo').length,
      inProgress: all.filter((task) => task.status === 'in_progress').length,
      blocked: all.filter((task) => task.status === 'blocked').length,
      overdue: all.filter(isTaskOverdue).length,
      dueSoon: all.filter(isTaskDueSoon).length,
      doneThisWeek: all.filter((task) => task.status === 'done' && new Date(task.updatedAt).getTime() >= weekAgo).length,
    };
  }, [tasks]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return (tasks ?? [])
      .filter((task) => {
        if (priority && task.priority !== priority) return false;
        if (category && task.category !== category) return false;
        if (!needle) return true;
        return `${task.title} ${task.description} ${task.owner}`.toLocaleLowerCase().includes(needle);
      })
      .sort((a, b) => {
        const rank: Record<CoordinationTaskPriority, number> = { high: 0, normal: 1, low: 2 };
        if (rank[a.priority] !== rank[b.priority]) return rank[a.priority] - rank[b.priority];
        if (a.dueAt && b.dueAt) return a.dueAt.localeCompare(b.dueAt);
        if (a.dueAt) return -1;
        if (b.dueAt) return 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [tasks, query, priority, category]);

  const selectedTask = useMemo(() => tasks?.find((task) => task.id === selectedId) ?? null, [tasks, selectedId]);

  const recentComments = useMemo(
    () =>
      (tasks ?? [])
        .flatMap((task) => task.comments.map((comment) => ({ comment, task })))
        .sort((a, b) => b.comment.createdAt.localeCompare(a.comment.createdAt))
        .slice(0, 5),
    [tasks],
  );

  const hasSamples = useMemo(() => (tasks ?? []).some((task) => task.sample), [tasks]);

  const openCreate = (draft?: TaskDraft) => {
    setEditingId(null);
    setFormInitial(draft ?? null);
    setFormOpen(true);
  };

  const openEdit = (task: CoordinationTask) => {
    setSelectedId(null);
    setEditingId(task.id);
    setFormInitial({
      title: task.title,
      description: task.description,
      status: task.status,
      priority: task.priority,
      category: task.category,
      owner: task.owner,
      dueAt: task.dueAt,
      link: task.link ?? null,
    });
    setFormOpen(true);
  };

  const submitForm = (draft: TaskDraft) => {
    if (editingId) {
      updateTask(editingId, draft);
      toast({ title: t({ fr: 'Tâche mise à jour', en: 'Task updated', ar: 'تم تحديث المهمة' }), tone: 'success' });
    } else {
      createTask(draft, fullName(user));
      toast({
        title: t({ fr: 'Tâche créée', en: 'Task created', ar: 'تم إنشاء المهمة' }),
        description: t({
          fr: 'Elle est visible dans le tableau de coordination.',
          en: 'It is now visible on the coordination board.',
          ar: 'أصبحت ظاهرة في لوحة التنسيق.',
        }),
        tone: 'success',
      });
    }
    setFormOpen(false);
    setEditingId(null);
    setFormInitial(null);
  };

  const changeStatus = (id: string, status: CoordinationTaskStatus) => {
    const current = tasks?.find((task) => task.id === id);
    if (!current || current.status === status) return;
    moveTask(id, status);
    toast({ title: `${t({ fr: 'Statut', en: 'Status', ar: 'الحالة' })} · ${t(STATUS_LABELS[status])}`, tone: 'success' });
  };

  const brief = useMemo(() => {
    const date = formatDate(new Date(), 'EEEE d MMMM yyyy');
    const lines = [
      `${m.nav.tasks} — ${date}`,
      `${t({ fr: 'À traiter', en: 'Open', ar: 'قيد المعالجة' })}: ${counts.open} · ${t({ fr: 'Bloquées', en: 'Blocked', ar: 'متعطلة' })}: ${counts.blocked} · ${t({ fr: 'En retard', en: 'Overdue', ar: 'متأخرة' })}: ${counts.overdue}`,
    ];
    if (summary) {
      lines.push(
        `${t({ fr: 'Signaux', en: 'Signals', ar: 'المؤشرات' })}: ${t({ fr: 'pannes critiques', en: 'critical faults', ar: 'أعطال حرجة' })} ${summary.maintenance.critical} · ${t({ fr: 'demandes en attente', en: 'pending requests', ar: 'طلبات معلقة' })} ${summary.bookings.pendingRequests} · ${t({ fr: 'arbitrages', en: 'arbitrations', ar: 'تحكيمات' })} ${summary.bookings.pendingArbitrations}`,
      );
    }
    const active = (tasks ?? []).filter((task) => task.status !== 'done').slice(0, 6);
    if (active.length) {
      lines.push('', `${t({ fr: 'À suivre', en: 'To follow up', ar: 'للمتابعة' })}:`);
      for (const task of active) {
        const due = task.dueAt ? ` — ${t({ fr: 'échéance', en: 'due', ar: 'الأجل' })} ${formatDate(dueDate(task.dueAt), 'd MMM')}` : '';
        lines.push(`- [${t(PRIORITY_LABELS[task.priority])}] ${task.title}${task.owner ? ` — ${task.owner}` : ''}${due}`);
      }
    }
    return lines.join('\n');
  }, [counts, m.nav.tasks, summary, t, tasks]);

  const copyBrief = async () => {
    try {
      await copyText(brief);
      toast({
        title: t({ fr: 'Brief copié', en: 'Brief copied', ar: 'تم نسخ الملخص' }),
        description: t({
          fr: 'Collez-le dans le canal d’échange de votre équipe.',
          en: 'Paste it into your team’s communication channel.',
          ar: 'الصقه في قناة تبادل فريقك.',
        }),
        tone: 'success',
      });
    } catch {
      toast({
        title: t({ fr: 'Copie impossible', en: 'Unable to copy', ar: 'تعذّر النسخ' }),
        description: t({ fr: 'Sélectionnez le texte du brief manuellement.', en: 'Select the brief text manually.', ar: 'حدد نص الملخص يدويًا.' }),
        tone: 'error',
      });
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={m.nav.tasks}
        description={t({
          fr: 'Le point de coordination de l’équipe, en complément des réunions : des actions suivies, des responsables identifiés et des informations partagées au même endroit.',
          en: 'The team’s coordination checkpoint, alongside your meetings: tracked actions, clear owners and shared information in one place.',
          ar: 'نقطة تنسيق الفريق، إلى جانب الاجتماعات: إجراءات متابعة ومسؤولون محددون ومعلومات مشتركة في مكان واحد.',
        })}
        actions={
          <>
            <Button variant="secondary" icon={<ClipboardCopy className="size-4" />} onClick={() => void copyBrief()}>
              {t({ fr: 'Copier le brief', en: 'Copy brief', ar: 'نسخ الملخص' })}
            </Button>
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => openCreate()}>
              {t({ fr: 'Nouvelle tâche', en: 'New task', ar: 'مهمة جديدة' })}
            </Button>
          </>
        }
        meta={
          <>
            <Badge tone="neutral">
              <Laptop className="size-3" aria-hidden /> {t({ fr: 'Espace local au navigateur', en: 'Browser-local workspace', ar: 'مساحة محلية في المتصفح' })}
            </Badge>
            <Badge
              tone={tasks === null ? 'neutral' : counts.blocked > 0 ? 'danger' : counts.open > 0 ? 'warning' : 'success'}
              dot
            >
              {tasks === null
                ? t({ fr: 'Chargement…', en: 'Loading…', ar: 'جارٍ التحميل…' })
                : counts.blocked > 0
                  ? t({ fr: '{count} tâche(s) bloquée(s)', en: '{count} blocked task(s)', ar: '{count} مهمة متعطلة' }, { count: counts.blocked })
                  : counts.open > 0
                    ? t({ fr: '{count} tâche(s) à traiter', en: '{count} open task(s)', ar: '{count} مهمة قيد المعالجة' }, { count: counts.open })
                    : t({ fr: 'Tout est à jour', en: 'Everything is up to date', ar: 'كل شيء محدّث' })}
            </Badge>
          </>
        }
      />

      {hasSamples && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-xs text-brand-700">
          <span className="inline-flex items-center gap-1.5">
            <ClipboardList className="size-3.5" aria-hidden />
            {t({
              fr: 'Des tâches d’exemple sont affichées pour vous faire gagner du temps. Vos propres tâches restent enregistrées dans ce navigateur.',
              en: 'Example tasks are shown to get you started. Your own tasks stay in this browser.',
              ar: 'تُعرض مهام نموذجية لمساعدتك على البدء. تبقى مهامك الخاصة محفوظة في هذا المتصفح.',
            })}
          </span>
          <Button
            size="sm"
            variant="subtle"
            icon={<Trash2 className="size-3" aria-hidden />}
            onClick={() => {
              removeSamples();
              toast({ title: t({ fr: 'Exemples supprimés', en: 'Examples removed', ar: 'تم حذف الأمثلة' }), tone: 'success' });
            }}
          >
            {t({ fr: 'Supprimer les exemples', en: 'Remove examples', ar: 'حذف الأمثلة' })}
          </Button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={t({ fr: 'À traiter', en: 'Open', ar: 'قيد المعالجة' })}
          value={counts.open}
          hint={`${counts.todo} ${t({ fr: 'à faire', en: 'to do', ar: 'قائمة الانتظار' })} · ${counts.inProgress} ${t({ fr: 'en cours', en: 'in progress', ar: 'قيد الإنجاز' })}`}
          icon={<ListTodo className="size-4" />}
          tone="neutral"
        />
        <Stat
          label={t({ fr: 'Bloquées', en: 'Blocked', ar: 'متعطلة' })}
          value={counts.blocked}
          hint={t({ fr: 'À débloquer ensemble', en: 'To unblock together', ar: 'لفكّها معًا' })}
          icon={<Ban className="size-4" />}
          tone={counts.blocked > 0 ? 'danger' : 'neutral'}
        />
        <Stat
          label={t({ fr: 'Échéances 7 jours', en: 'Due in 7 days', ar: 'الآجال في 7 أيام' })}
          value={counts.dueSoon}
          hint={counts.overdue > 0 ? `${counts.overdue} ${t({ fr: 'en retard', en: 'overdue', ar: 'متأخرة' })}` : t({ fr: 'Aucun retard', en: 'No overdue task', ar: 'لا تأخير' })}
          icon={<Clock className="size-4" />}
          tone={counts.overdue > 0 ? 'danger' : counts.dueSoon > 0 ? 'warning' : 'neutral'}
        />
        <Stat
          label={t({ fr: 'Terminées (7 j)', en: 'Done (7 days)', ar: 'منجزة (7 أيام)' })}
          value={counts.doneThisWeek}
          hint={t({ fr: 'Décisions et actions closes', en: 'Closed decisions and actions', ar: 'قرارات وإجراءات مغلقة' })}
          icon={<CircleCheck className="size-4" />}
          tone="success"
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel
          title={t({ fr: 'Tableau de coordination', en: 'Coordination board', ar: 'لوحة التنسيق' })}
          description={t({
            fr: 'Chaque colonne est une étape ; ouvrez une carte pour consigner un échange.',
            en: 'Each column is a stage; open a card to record an exchange.',
            ar: 'كل عمود مرحلة؛ افتح بطاقة لتسجيل تبادل.',
          })}
          actions={<Badge tone="neutral">{filtered.length}</Badge>}
        >
          <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-center">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t({ fr: 'Rechercher une tâche, un responsable…', en: 'Search a task, an owner…', ar: 'ابحث عن مهمة أو مسؤول…' })}
                aria-label={t({ fr: 'Rechercher une tâche', en: 'Search a task', ar: 'البحث عن مهمة' })}
                className="ps-9"
              />
            </div>
            <Select
              value={priority}
              onChange={(e) => setPriority(e.target.value as CoordinationTaskPriority | '')}
              aria-label={t({ fr: 'Filtrer par priorité', en: 'Filter by priority', ar: 'التصفية حسب الأولوية' })}
              className="lg:w-44"
            >
              <option value="">{t({ fr: 'Toutes les priorités', en: 'All priorities', ar: 'كل الأولويات' })}</option>
              {TASK_PRIORITIES.map((value) => (
                <option key={value} value={value}>
                  {t(PRIORITY_LABELS[value])}
                </option>
              ))}
            </Select>
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value as CoordinationTaskCategory | '')}
              aria-label={t({ fr: 'Filtrer par catégorie', en: 'Filter by category', ar: 'التصفية حسب الفئة' })}
              className="lg:w-40"
            >
              <option value="">{t({ fr: 'Toutes les catégories', en: 'All categories', ar: 'كل الفئات' })}</option>
              {TASK_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {t(CATEGORY_LABELS[value])}
                </option>
              ))}
            </Select>
            {(query || priority || category) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setQuery('');
                  setPriority('');
                  setCategory('');
                }}
              >
                {m.common.reset}
              </Button>
            )}
          </div>

          {tasks === null ? (
            <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-52 rounded-xl" />
              ))}
            </div>
          ) : tasks.length === 0 ? (
            <EmptyState
              icon={<ClipboardList className="size-5" />}
              title={t({ fr: 'Aucune tâche de coordination', en: 'No coordination task yet', ar: 'لا توجد مهمة تنسيق بعد' })}
              description={t({
                fr: 'Créez la première action à suivre ou partez d’un signal du terrain.',
                en: 'Create the first action to track or start from a field signal.',
                ar: 'أنشئ أول إجراء للمتابعة أو ابدأ من مؤشر ميداني.',
              })}
              action={
                <Button variant="primary" size="sm" icon={<Plus className="size-3.5" />} onClick={() => openCreate()}>
                  {t({ fr: 'Créer une tâche', en: 'Create a task', ar: 'إنشاء مهمة' })}
                </Button>
              }
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-4">
              {TASK_STATUSES.map((status) => {
                const columnTasks = filtered.filter((task) => task.status === status);
                return (
                  <section key={status} className="flex min-w-0 flex-col rounded-xl border border-line bg-subtle/60" aria-labelledby={`task-column-${status}`}>
                    <header className="flex items-center justify-between gap-2 border-b border-line px-3 py-2.5">
                      <h2 id={`task-column-${status}`} className="flex min-w-0 items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-ink-2">
                        <span className={cn('size-2 shrink-0 rounded-full', STATUS_DOTS[status])} aria-hidden />
                        <span className="truncate">{t(STATUS_LABELS[status])}</span>
                      </h2>
                      <Badge tone={STATUS_TONES[status]}>{columnTasks.length}</Badge>
                    </header>
                    <div className="flex flex-1 flex-col gap-2 p-2">
                      {columnTasks.length > 0 ? (
                        columnTasks.map((task) => <TaskCard key={task.id} task={task} onOpen={(item) => setSelectedId(item.id)} />)
                      ) : (
                        <p className="rounded-lg border border-dashed border-line px-2.5 py-6 text-center text-[11px] text-muted">
                          {t({ fr: 'Aucune tâche', en: 'No task', ar: 'لا توجد مهمة' })}
                        </p>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </Panel>

        <aside className="flex min-w-0 flex-col gap-5">
          <Panel
            title={t({ fr: 'Brief de coordination', en: 'Coordination brief', ar: 'ملخص التنسيق' })}
            description={formatDate(new Date(), 'EEEE d MMMM')}
            actions={
              <Button size="sm" variant="ghost" icon={<ClipboardCopy className="size-3" />} onClick={() => void copyBrief()}>
                {t({ fr: 'Copier', en: 'Copy', ar: 'نسخ' })}
              </Button>
            }
          >
            <dl className="grid grid-cols-2 gap-3">
              <SummaryValue label={t({ fr: 'À traiter', en: 'Open', ar: 'قيد المعالجة' })} value={counts.open} />
              <SummaryValue label={t({ fr: 'Bloquées', en: 'Blocked', ar: 'متعطلة' })} value={counts.blocked} tone={counts.blocked > 0 ? 'danger' : undefined} />
              <SummaryValue label={t({ fr: 'En retard', en: 'Overdue', ar: 'متأخرة' })} value={counts.overdue} tone={counts.overdue > 0 ? 'danger' : undefined} />
              <SummaryValue label={t({ fr: 'Terminées 7 j', en: 'Done 7 d', ar: 'منجزة 7 أيام' })} value={counts.doneThisWeek} tone="success" />
            </dl>
            {summary && (
              <div className="mt-3 rounded-md border border-line bg-subtle/70 px-3 py-2 text-[11px] leading-relaxed text-muted">
                {t(
                  {
                    fr: '{critical} panne(s) critique(s), {requests} demande(s) et {arbitrations} arbitrage(s) sont visibles dans les données partagées.',
                    en: '{critical} critical fault(s), {requests} request(s) and {arbitrations} arbitration(s) are visible in shared data.',
                    ar: '{critical} عطل حرج، {requests} طلب و{arbitrations} تحكيم ظاهرة في البيانات المشتركة.',
                  },
                  {
                    critical: summary.maintenance.critical,
                    requests: summary.bookings.pendingRequests,
                    arbitrations: summary.bookings.pendingArbitrations,
                  },
                )}
              </div>
            )}
            <div className="mt-3 flex flex-col gap-2">
              <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => openCreate()}>
                {t({ fr: 'Ajouter une action', en: 'Add an action', ar: 'إضافة إجراء' })}
              </Button>
              <Button size="sm" variant="secondary" icon={<ClipboardCopy className="size-3.5" />} onClick={() => void copyBrief()}>
                {t({ fr: 'Copier pour le canal d’équipe', en: 'Copy for the team channel', ar: 'نسخ لقناة الفريق' })}
              </Button>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              {t({
                fr: 'Les tâches et les échanges sont enregistrés dans ce navigateur. Copiez le brief pour les partager avec les autres responsables.',
                en: 'Tasks and exchanges are stored in this browser. Copy the brief to share them with the other managers.',
                ar: 'تُحفظ المهام والتبادلات في هذا المتصفح. انسخ الملخص لمشاركتها مع المسؤولين الآخرين.',
              })}
            </p>
          </Panel>

          <CoordinationSignals summary={summary} loading={summaryLoading} onCreate={openCreate} />

          <Panel
            title={t({ fr: 'Derniers échanges', en: 'Latest exchanges', ar: 'آخر التبادلات' })}
            description={t({
              fr: 'Les informations ajoutées par les responsables.',
              en: 'Information added by managers.',
              ar: 'المعلومات التي أضافها المسؤولون.',
            })}
            actions={<MessageSquare className="size-4 text-muted" aria-hidden />}
          >
            {tasks === null ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            ) : recentComments.length > 0 ? (
              <ol className="space-y-2">
                {recentComments.map(({ comment, task }) => (
                  <li key={comment.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(task.id)}
                      className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-start transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand-100"
                    >
                      <span className="line-clamp-2 text-[13px] leading-snug text-ink">{comment.body}</span>
                      <span className="mt-1 block text-[11px] text-muted">
                        {comment.author} · {task.title}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-faint">{formatRelative(comment.createdAt)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState
                className="py-6"
                icon={<MessageSquare className="size-5" />}
                title={t({ fr: 'Aucun échange', en: 'No exchange yet', ar: 'لا توجد تبادلات' })}
                description={t({
                  fr: 'Ouvrez une tâche et publiez la première information.',
                  en: 'Open a task and post the first piece of information.',
                  ar: 'افتح مهمة وانشر أول معلومة.',
                })}
              />
            )}
          </Panel>
        </aside>
      </div>

      <TaskFormDialog
        open={formOpen}
        mode={editingId ? 'edit' : 'create'}
        initial={formInitial}
        onClose={() => {
          setFormOpen(false);
          setEditingId(null);
          setFormInitial(null);
        }}
        onSubmit={submitForm}
      />

      <TaskDetailDialog
        task={selectedTask}
        open={Boolean(selectedId && selectedTask)}
        onClose={() => setSelectedId(null)}
        onStatusChange={changeStatus}
        onComment={(id, body) => addComment(id, body, fullName(user))}
        onEdit={openEdit}
        onDelete={(id) => {
          removeTask(id);
          setSelectedId(null);
          toast({ title: t({ fr: 'Tâche supprimée', en: 'Task deleted', ar: 'تم حذف المهمة' }), tone: 'success' });
        }}
      />
    </div>
  );
}

function SummaryValue({ label, value, tone }: { label: string; value: number; tone?: 'danger' | 'success' }) {
  return (
    <div>
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={cn('mt-0.5 text-xl font-semibold tabular', tone === 'danger' ? 'text-danger-700' : tone === 'success' ? 'text-success-700' : 'text-ink')}>
        {value}
      </dd>
    </div>
  );
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(area);
  if (!ok) throw new Error('copy-failed');
}
