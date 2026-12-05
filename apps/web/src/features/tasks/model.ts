import type { Translate, Tri } from '@/lib/i18n';

export const TASKS_STORAGE_KEY = 'r13_coordination_tasks_v1';
const STORAGE_VERSION = 1;

export const TASK_STATUSES = ['todo', 'in_progress', 'blocked', 'done'] as const;
export type CoordinationTaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['low', 'normal', 'high'] as const;
export type CoordinationTaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_CATEGORIES = ['maintenance', 'bookings', 'rooms', 'teaching', 'team', 'other'] as const;
export type CoordinationTaskCategory = (typeof TASK_CATEGORIES)[number];

export interface TaskComment {
  id: string;
  author: string;
  body: string;
  createdAt: string;
}

export interface TaskLink {
  href: string;
  label: Tri;
}

/** A coordination action shared by the department's managers. */
export interface CoordinationTask {
  id: string;
  title: string;
  description: string;
  status: CoordinationTaskStatus;
  priority: CoordinationTaskPriority;
  category: CoordinationTaskCategory;
  owner: string;
  /** Date-only value (`YYYY-MM-DD`) so time zones never shift the deadline by a day. */
  dueAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  link?: TaskLink | null;
  comments: TaskComment[];
  /** Seeded example that can be removed in one click. */
  sample?: boolean;
}

export interface TaskDraft {
  title: string;
  description: string;
  status: CoordinationTaskStatus;
  priority: CoordinationTaskPriority;
  category: CoordinationTaskCategory;
  owner: string;
  dueAt: string | null;
  link?: TaskLink | null;
}

export const STATUS_LABELS: Record<CoordinationTaskStatus, Tri> = {
  todo: { fr: 'À faire', en: 'To do', ar: 'قائمة الانتظار' },
  in_progress: { fr: 'En cours', en: 'In progress', ar: 'قيد الإنجاز' },
  blocked: { fr: 'Bloquée', en: 'Blocked', ar: 'متعطلة' },
  done: { fr: 'Terminée', en: 'Done', ar: 'منجزة' },
};

export const PRIORITY_LABELS: Record<CoordinationTaskPriority, Tri> = {
  low: { fr: 'Priorité faible', en: 'Low priority', ar: 'أولوية منخفضة' },
  normal: { fr: 'Priorité normale', en: 'Normal priority', ar: 'أولوية عادية' },
  high: { fr: 'Priorité haute', en: 'High priority', ar: 'أولوية مرتفعة' },
};

export const CATEGORY_LABELS: Record<CoordinationTaskCategory, Tri> = {
  maintenance: { fr: 'Maintenance', en: 'Maintenance', ar: 'الصيانة' },
  bookings: { fr: 'Réservations', en: 'Bookings', ar: 'الحجوزات' },
  rooms: { fr: 'Salles', en: 'Rooms', ar: 'القاعات' },
  teaching: { fr: 'Pédagogie', en: 'Teaching', ar: 'التعليم' },
  team: { fr: 'Équipe', en: 'Team', ar: 'الفريق' },
  other: { fr: 'Autre', en: 'Other', ar: 'أخرى' },
};

export function newTaskId(prefix = 'task'): string {
  const uuid = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  return `${prefix}-${uuid}`;
}

function isTask(value: unknown): value is CoordinationTask {
  if (!value || typeof value !== 'object') return false;
  const task = value as Partial<CoordinationTask>;
  return (
    typeof task.id === 'string' &&
    typeof task.title === 'string' &&
    typeof task.description === 'string' &&
    typeof task.owner === 'string' &&
    typeof task.createdAt === 'string' &&
    typeof task.updatedAt === 'string' &&
    TASK_STATUSES.includes(task.status as CoordinationTaskStatus) &&
    TASK_PRIORITIES.includes(task.priority as CoordinationTaskPriority) &&
    TASK_CATEGORIES.includes(task.category as CoordinationTaskCategory)
  );
}

export function normalizeTask(task: CoordinationTask): CoordinationTask {
  const label = task.link?.label;
  return {
    ...task,
    createdBy: typeof task.createdBy === 'string' ? task.createdBy : '',
    comments: Array.isArray(task.comments)
      ? task.comments.filter(
          (c) =>
            c &&
            typeof c.id === 'string' &&
            typeof c.author === 'string' &&
            typeof c.body === 'string' &&
            typeof c.createdAt === 'string',
        )
      : [],
    dueAt: typeof task.dueAt === 'string' && task.dueAt ? task.dueAt : null,
    link:
      task.link && typeof task.link.href === 'string' && label && typeof label.fr === 'string' && typeof label.en === 'string' && typeof label.ar === 'string'
        ? task.link
        : null,
  };
}

export function loadTasks(): CoordinationTask[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(TASKS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { version?: number; tasks?: unknown };
    if (parsed.version !== STORAGE_VERSION || !Array.isArray(parsed.tasks)) return null;
    return parsed.tasks.filter(isTask).map(normalizeTask);
  } catch {
    return null;
  }
}

export function saveTasks(tasks: CoordinationTask[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TASKS_STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, tasks }));
  } catch {
    /* Storage can be full or disabled; the page keeps working in memory. */
  }
}

export function clearTasks(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(TASKS_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

function isoDay(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

/**
 * Realistic starting points for a department-head coordination routine.
 * They live only in this browser and can be removed as soon as real tasks are created.
 */
export function buildSeedTasks(t: Translate): CoordinationTask[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'seed-projector',
      title: t({
        fr: 'Suivre la réparation du projecteur — Amphi A',
        en: 'Follow up on the projector repair — Hall A',
        ar: 'متابعة إصلاح جهاز العرض — المدرج A',
      }),
      description: t({
        fr: "Le projecteur de l'amphi A a été signalé en panne avant les cours de lundi. Vérifier le devis du prestataire et confirmer si la salle peut être utilisée.",
        en: 'The Hall A projector was reported faulty before Monday classes. Check the provider quote and confirm whether the room can still be used.',
        ar: 'تم الإبلاغ عن عطل في جهاز عرض المدرج A قبل دروس الاثنين. تحقق من عرض السعر وحدد ما إذا كان يمكن استخدام القاعة.',
      }),
      status: 'in_progress',
      priority: 'high',
      category: 'maintenance',
      owner: t({ fr: 'Responsable maintenance', en: 'Maintenance manager', ar: 'مسؤول الصيانة' }),
      dueAt: isoDay(1),
      createdAt: now,
      updatedAt: now,
      createdBy: t({ fr: 'Chef de département', en: 'Department head', ar: 'رئيس القسم' }),
      link: {
        href: '/maintenance',
        label: { fr: 'Ouvrir les tickets de maintenance', en: 'Open maintenance tickets', ar: 'فتح تذاكر الصيانة' },
      },
      comments: [
        {
          id: 'seed-comment-1',
          author: t({ fr: 'Responsable maintenance', en: 'Maintenance manager', ar: 'مسؤول الصيانة' }),
          body: t({
            fr: "Devis demandé au prestataire. Retour attendu demain avant 10 h ; une salle de repli est déjà identifiée.",
            en: 'Quote requested from the provider. Expected back tomorrow before 10 am; a backup room is already identified.',
            ar: 'تم طلب عرض سعر من المزوّد، ويُنتظر الرد غدًا قبل الساعة 10، وقد حُددت قاعة بديلة.',
          }),
          createdAt: now,
        },
      ],
      sample: true,
    },
    {
      id: 'seed-b204',
      title: t({
        fr: 'Arbitrer le conflit de salle B204',
        en: 'Resolve the B204 room conflict',
        ar: 'حل تعارض القاعة B204',
      }),
      description: t({
        fr: "Deux demandes de TD se chevauchent sur le créneau de mardi 14 h. Proposer une salle équivalente ou un décalage avant la séance.",
        en: 'Two tutorial requests overlap on Tuesday at 2 pm. Propose an equivalent room or a time shift before the session.',
        ar: 'يتعارض طلبان للأعمال الموجهة يوم الثلاثاء على الساعة 14:00. اقترح قاعة مكافئة أو تأجيلًا قبل الحصة.',
      }),
      status: 'blocked',
      priority: 'high',
      category: 'bookings',
      owner: t({ fr: 'Chef de département', en: 'Department head', ar: 'رئيس القسم' }),
      dueAt: isoDay(2),
      createdAt: now,
      updatedAt: now,
      createdBy: t({ fr: 'Gestionnaire de salles', en: 'Room manager', ar: 'مسؤول القاعات' }),
      link: {
        href: '/bookings/arbitration',
        label: { fr: 'Voir les arbitrages', en: 'View arbitrations', ar: 'عرض التحكيمات' },
      },
      comments: [
        {
          id: 'seed-comment-2',
          author: t({ fr: 'Gestionnaire de salles', en: 'Room manager', ar: 'مسؤول القاعات' }),
          body: t({
            fr: 'La salle B210 est libre au même créneau mais ne dispose pas du même matériel. Décision attendue par le département.',
            en: 'Room B210 is free at the same time but has different equipment. A decision is needed from the department.',
            ar: 'القاعة B210 متاحة في نفس التوقيت لكن تجهيزاتها مختلفة. يلزم قرار من القسم.',
          }),
          createdAt: now,
        },
      ],
      sample: true,
    },
    {
      id: 'seed-exams',
      title: t({
        fr: 'Préparer les besoins en salles pour les examens',
        en: 'Prepare room needs for the exam period',
        ar: 'تحضير احتياجات القاعات لفترة الامتحانات',
      }),
      description: t({
        fr: "Rassembler les effectifs et les contraintes des enseignants, puis transmettre la liste consolidée au gestionnaire de salles.",
        en: 'Collect class sizes and teacher constraints, then send the consolidated list to the room manager.',
        ar: 'اجمع أعداد الطلبة وقيود الأساتذة، ثم أرسل القائمة الموحدة إلى مسؤول القاعات.',
      }),
      status: 'todo',
      priority: 'normal',
      category: 'teaching',
      owner: t({ fr: 'Responsables de filière', en: 'Programme coordinators', ar: 'منسقو الشعب' }),
      dueAt: isoDay(5),
      createdAt: now,
      updatedAt: now,
      createdBy: t({ fr: 'Chef de département', en: 'Department head', ar: 'رئيس القسم' }),
      comments: [],
      sample: true,
    },
    {
      id: 'seed-labs',
      title: t({
        fr: 'Vérifier les laboratoires avant les TP',
        en: 'Check the labs before practical classes',
        ar: 'التحقق من المختبرات قبل الأعمال التطبيقية',
      }),
      description: t({
        fr: "Faire le point avec la maintenance sur l'état des paillasses et des équipements réseau du bâtiment C.",
        en: 'Review with maintenance the condition of lab benches and network equipment in building C.',
        ar: 'راجع مع الصيانة حالة طاولات المختبرات وتجهيزات الشبكة في المبنى C.',
      }),
      status: 'in_progress',
      priority: 'normal',
      category: 'rooms',
      owner: t({ fr: 'Responsable maintenance', en: 'Maintenance manager', ar: 'مسؤول الصيانة' }),
      dueAt: isoDay(6),
      createdAt: now,
      updatedAt: now,
      createdBy: t({ fr: 'Chef de département', en: 'Department head', ar: 'رئيس القسم' }),
      comments: [],
      sample: true,
    },
    {
      id: 'seed-calendar',
      title: t({
        fr: 'Partager le calendrier des soutenances',
        en: 'Share the defence calendar',
        ar: 'مشاركة رزنامة المناقشات',
      }),
      description: t({
        fr: 'Le calendrier consolidé a été transmis aux chefs de département et publié dans le calendrier universitaire.',
        en: 'The consolidated calendar was sent to department heads and published in the university calendar.',
        ar: 'أُرسلت الرزنامة الموحدة إلى رؤساء الأقسام ونُشرت في التقويم الجامعي.',
      }),
      status: 'done',
      priority: 'low',
      category: 'team',
      owner: t({ fr: 'Chef de département', en: 'Department head', ar: 'رئيس القسم' }),
      dueAt: isoDay(-1),
      createdAt: now,
      updatedAt: now,
      createdBy: t({ fr: 'Chef de département', en: 'Department head', ar: 'رئيس القسم' }),
      comments: [],
      sample: true,
    },
  ];
}

export function dueDate(dueAt: string): Date {
  return new Date(`${dueAt}T12:00:00`);
}

export function isTaskOverdue(task: Pick<CoordinationTask, 'dueAt' | 'status'>): boolean {
  if (!task.dueAt || task.status === 'done') return false;
  return dueDate(task.dueAt).getTime() < new Date().setHours(0, 0, 0, 0);
}

export function isTaskDueSoon(task: Pick<CoordinationTask, 'dueAt' | 'status'>): boolean {
  if (!task.dueAt || task.status === 'done' || isTaskOverdue(task)) return false;
  const inSevenDays = new Date();
  inSevenDays.setDate(inSevenDays.getDate() + 7);
  return dueDate(task.dueAt).getTime() <= inSevenDays.getTime();
}
