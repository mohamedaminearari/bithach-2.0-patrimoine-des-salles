'use client';

import Link from 'next/link';
import {
  Bell,
  BookOpen,
  CalendarDays,
  CalendarPlus,
  CircleCheck,
  ClipboardCheck,
  DoorOpen,
  Languages,
  MapIcon,
  Palette,
  ScanLine,
  Search,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { useI18n } from '@/providers/i18n-provider';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';

interface Step {
  title: string;
  text: string;
}

interface Topic {
  icon: typeof DoorOpen;
  title: string;
  intro: string;
  steps: Step[];
}

export default function GuidePage() {
  const { t, m } = useI18n();

  const topics: Topic[] = [
    {
      icon: Search,
      title: t({ fr: 'Trouver une salle', en: 'Find a room', ar: 'البحث عن قاعة' }),
      intro: t({
        fr: 'L’annuaire centralise le code, le bâtiment, l’étage, la capacité et les équipements de chaque salle.',
        en: 'The directory lists every room’s code, building, floor, capacity and equipment.',
        ar: 'يجمع الدليل رمز كل قاعة ومبناها وطابقها وسعتها وتجهيزاتها.',
      }),
      steps: [
        {
          title: t({ fr: 'Filtrer', en: 'Filter', ar: 'التصفية' }),
          text: t({
            fr: 'Filtrez par bâtiment, type, capacité ou équipement (vidéoprojecteur, tableau interactif…).',
            en: 'Filter by building, type, capacity or equipment (projector, interactive board…).',
            ar: 'صفِّ النتائج حسب المبنى أو النوع أو السعة أو التجهيز (جهاز عرض، سبورة تفاعلية…).',
          }),
        },
        {
          title: t({ fr: 'Vérifier la disponibilité', en: 'Check availability', ar: 'التحقق من التوفر' }),
          text: t({
            fr: 'La fiche salle affiche l’occupation du jour et les créneaux libres ; le calendrier donne la vue d’ensemble.',
            en: 'The room page shows today’s occupancy and free slots; the calendar gives the full picture.',
            ar: 'تعرض صفحة القاعة إشغال اليوم والفترات المتاحة، ويعطي التقويم الصورة الشاملة.',
          }),
        },
      ],
    },
    {
      icon: CalendarPlus,
      title: t({ fr: 'Réserver une salle', en: 'Book a room', ar: 'حجز قاعة' }),
      intro: t({
        fr: 'Une demande est créée en statut « en attente » puis confirmée, refusée ou arbitrée selon les priorités.',
        en: 'A request starts as “pending”, then is confirmed, refused or arbitrated according to priorities.',
        ar: 'يُنشأ الطلب بحالة «قيد الانتظار»، ثم يُؤكَّد أو يُرفض أو يُحكَّم وفق الأولويات.',
      }),
      steps: [
        {
          title: t({ fr: 'Choisir le créneau', en: 'Choose the slot', ar: 'اختيار الفترة' }),
          text: t({
            fr: 'Sélectionnez la date, l’heure de début et de fin, puis vérifiez les salles proposées.',
            en: 'Pick the date and start/end times, then review the suggested rooms.',
            ar: 'حدّد التاريخ ووقت البداية والنهاية، ثم راجع القاعات المقترحة.',
          }),
        },
        {
          title: t({ fr: 'Préciser le besoin', en: 'Describe the need', ar: 'توضيح الحاجة' }),
          text: t({
            fr: 'Indiquez l’objet, le type (cours, examen, réunion…) et l’effectif attendu.',
            en: 'Enter the purpose, type (class, exam, meeting…) and expected attendance.',
            ar: 'أدخل الموضوع والنوع (درس، امتحان، اجتماع…) والعدد المتوقع.',
          }),
        },
        {
          title: t({ fr: 'Suivre la demande', en: 'Track the request', ar: 'متابعة الطلب' }),
          text: t({
            fr: 'La page Réservations affiche le statut, les conflits éventuels et le motif de refus.',
            en: 'The Bookings page shows the status, any conflicts and the refusal reason.',
            ar: 'تعرض صفحة الحجوزات الحالة وأي تعارض وسبب الرفض.',
          }),
        },
      ],
    },
    {
      icon: CalendarDays,
      title: t({ fr: 'Calendrier et occupation', en: 'Calendar and occupancy', ar: 'التقويم والإشغال' }),
      intro: t({
        fr: 'Le calendrier réunit les cours, examens, réunions, activités et maintenances par salle.',
        en: 'The calendar brings together classes, exams, meetings, events and maintenance per room.',
        ar: 'يجمع التقويم الدروس والامتحانات والاجتماعات والأنشطة والصيانة حسب القاعة.',
      }),
      steps: [
        {
          title: t({ fr: 'Changer de vue', en: 'Change the view', ar: 'تغيير العرض' }),
          text: t({
            fr: 'Passez de la vue mois à la vue semaine ou jour, et filtrez par bâtiment ou type.',
            en: 'Switch between month, week and day views, and filter by building or type.',
            ar: 'انتقل بين عرض الشهر والأسبوع واليوم، وصفِّ حسب المبنى أو النوع.',
          }),
        },
        {
          title: t({ fr: 'Lire les couleurs', en: 'Read the colours', ar: 'قراءة الألوان' }),
          text: t({
            fr: 'Vert : confirmé ou disponible. Orange : en attente ou à surveiller. Rouge : conflit, refus ou panne.',
            en: 'Green: confirmed or available. Orange: pending or needs attention. Red: conflict, refusal or fault.',
            ar: 'الأخضر: مؤكد أو متاح. البرتقالي: قيد الانتظار أو يحتاج انتباهًا. الأحمر: تعارض أو رفض أو عطل.',
          }),
        },
      ],
    },
    {
      icon: Wrench,
      title: t({ fr: 'Signaler une panne', en: 'Report a fault', ar: 'الإبلاغ عن عطل' }),
      intro: t({
        fr: 'Un signalement crée un ticket de maintenance suivi jusqu’à la réparation.',
        en: 'A report creates a maintenance ticket tracked through to repair.',
        ar: 'ينشئ الإبلاغ تذكرة صيانة تُتابَع حتى الإصلاح.',
      }),
      steps: [
        {
          title: t({ fr: 'Décrire le problème', en: 'Describe the problem', ar: 'وصف المشكلة' }),
          text: t({
            fr: 'Choisissez la salle, la catégorie et l’urgence, puis ajoutez une description et des photos.',
            en: 'Choose the room, category and urgency, then add a description and photos.',
            ar: 'اختر القاعة والفئة والاستعجال، ثم أضف وصفًا وصورًا.',
          }),
        },
        {
          title: t({ fr: 'Suivre l’intervention', en: 'Track the work', ar: 'متابعة التدخل' }),
          text: t({
            fr: 'Le statut évolue de « signalé » à « résolu » ; la salle peut être bloquée automatiquement.',
            en: 'The status moves from “reported” to “resolved”; the room may be blocked automatically.',
            ar: 'تتطور الحالة من «مُبلَّغ» إلى «محلول»، وقد تُحجب القاعة تلقائيًا.',
          }),
        },
      ],
    },
    {
      icon: ScanLine,
      title: t({ fr: 'Contrôle d’accès', en: 'Check-in', ar: 'تسجيل الحضور' }),
      intro: t({
        fr: 'Le QR code d’une réservation confirmée permet de vérifier l’accès à la salle.',
        en: 'A confirmed booking’s QR code is used to verify access to the room.',
        ar: 'يُستخدم رمز QR للحجز المؤكد للتحقق من الدخول إلى القاعة.',
      }),
      steps: [
        {
          title: t({ fr: 'Scanner', en: 'Scan', ar: 'المسح' }),
          text: t({
            fr: 'Ouvrez Contrôle d’accès, scannez le QR code ou saisissez le jeton affiché sur la réservation.',
            en: 'Open Check-in, scan the QR code or enter the token shown on the booking.',
            ar: 'افتح «تسجيل الحضور»، وامسح رمز QR أو أدخل الرمز الظاهر على الحجز.',
          }),
        },
        {
          title: t({ fr: 'Vérifier', en: 'Verify', ar: 'التحقق' }),
          text: t({
            fr: 'Le résultat indique si le créneau est valide, déjà utilisé ou hors plage horaire.',
            en: 'The result says whether the slot is valid, already used or outside the time window.',
            ar: 'تبيّن النتيجة ما إذا كانت الفترة صالحة أو مستعملة أو خارج التوقيت.',
          }),
        },
      ],
    },
    {
      icon: ShieldCheck,
      title: t({ fr: 'Priorités et arbitrage', en: 'Priorities and arbitration', ar: 'الأولويات والتحكيم' }),
      intro: t({
        fr: 'Les règles de priorité évitent les doubles réservations et orientent les conflits vers un arbitrage tracé.',
        en: 'Priority rules prevent double bookings and route conflicts to a recorded arbitration.',
        ar: 'تمنع قواعد الأولوية الحجوزات المزدوجة وتوجّه التعارضات إلى تحكيم موثَّق.',
      }),
      steps: [
        {
          title: t({ fr: 'Comprendre les priorités', en: 'Understand priorities', ar: 'فهم الأولويات' }),
          text: t({
            fr: 'Les examens et les activités institutionnelles priment sur les réservations ordinaires selon le barème affiché.',
            en: 'Exams and institutional events outrank ordinary bookings according to the published scale.',
            ar: 'تكون للامتحانات والأنشطة المؤسسية الأولوية على الحجوزات العادية وفق السلم المعروض.',
          }),
        },
        {
          title: t({ fr: 'Arbitrer', en: 'Arbitrate', ar: 'التحكيم' }),
          text: t({
            fr: 'Les responsables habilités confirment une demande, en refusent une autre et motivent la décision.',
            en: 'Authorised managers confirm one request, refuse the other and justify the decision.',
            ar: 'يؤكد المسؤولون المخوّلون طلبًا ويرفضون آخر ويبررون القرار.',
          }),
        },
      ],
    },
  ];

  const roles = [
    {
      title: t({ fr: 'Étudiant', en: 'Student', ar: 'طالب' }),
      text: t({
        fr: 'Rechercher une salle libre, réserver pour un travail de groupe et suivre ses demandes.',
        en: 'Find a free room, book it for group work and follow your requests.',
        ar: 'ابحث عن قاعة متاحة، واحجزها للعمل الجماعي، وتابع طلباتك.',
      }),
    },
    {
      title: t({ fr: 'Enseignant', en: 'Teacher', ar: 'أستاذ' }),
      text: t({
        fr: 'Réserver pour un cours ou un examen, consulter l’emploi du temps et signaler une panne.',
        en: 'Book for a class or exam, check the timetable and report a fault.',
        ar: 'احجز لدرس أو امتحان، واطّلع على الجدول الزمني، وأبلغ عن عطل.',
      }),
    },
    {
      title: t({ fr: 'Gestionnaire de salles', en: 'Room manager', ar: 'مسؤول القاعات' }),
      text: t({
        fr: 'Traiter les demandes, arbitrer les conflits et tenir à jour la disponibilité.',
        en: 'Process requests, arbitrate conflicts and keep availability up to date.',
        ar: 'عالج الطلبات، وحكّم في التعارضات، وحدّث التوفر.',
      }),
    },
    {
      title: t({ fr: 'Maintenance', en: 'Maintenance', ar: 'الصيانة' }),
      text: t({
        fr: 'Prendre en charge les tickets, planifier les interventions et clôturer après réparation.',
        en: 'Take tickets, plan interventions and close them after repair.',
        ar: 'تولَّ التذاكر، وخطط للتدخلات، وأغلقها بعد الإصلاح.',
      }),
    },
    {
      title: t({ fr: 'Direction', en: 'Leadership', ar: 'الإدارة' }),
      text: t({
        fr: 'Suivre l’occupation, les coûts et les rapports par bâtiment, département ou période.',
        en: 'Monitor occupancy, costs and reports by building, department or period.',
        ar: 'تابع الإشغال والتكاليف والتقارير حسب المبنى أو القسم أو الفترة.',
      }),
    },
  ];

  const colors = [
    {
      name: t({ fr: 'Vert', en: 'Green', ar: 'الأخضر' }),
      meaning: t({
        fr: 'Confirmé, disponible, validé, terminé avec succès.',
        en: 'Confirmed, available, approved, completed successfully.',
        ar: 'مؤكد، متاح، معتمد، مكتمل بنجاح.',
      }),
      className: 'bg-success-500',
    },
    {
      name: t({ fr: 'Orange', en: 'Orange', ar: 'البرتقالي' }),
      meaning: t({
        fr: 'En attente, à traiter, intermédiaire, maintenance planifiée.',
        en: 'Pending, to process, intermediate, planned maintenance.',
        ar: 'قيد الانتظار، للمعالجة، وسيط، صيانة مبرمجة.',
      }),
      className: 'bg-warning-500',
    },
    {
      name: t({ fr: 'Rouge', en: 'Red', ar: 'الأحمر' }),
      meaning: t({
        fr: 'Erreur, conflit, refus, indisponible, action destructive.',
        en: 'Error, conflict, refusal, unavailable, destructive action.',
        ar: 'خطأ، تعارض، رفض، غير متاح، إجراء تدميري.',
      }),
      className: 'bg-danger-500',
    },
  ];

  return (
    <>
      <PageHeader
        title={m.nav.guide}
        description={t({
          fr: 'Un parcours unique pour réserver, suivre et entretenir les salles de l’université.',
          en: 'One path to book, track and maintain the university’s rooms.',
          ar: 'مسار واحد لحجز قاعات الجامعة ومتابعتها وصيانتها.',
        })}
        breadcrumbs={[{ label: m.nav.dashboard, href: '/dashboard' }, { label: m.nav.guide }]}
        meta={
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-ink-2">
              <BookOpen className="size-3.5 text-brand-600 dark:text-brand-300" /> {t({ fr: 'Guide complet', en: 'Complete guide', ar: 'دليل شامل' })}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-ink-2">
              <Languages className="size-3.5 text-brand-600 dark:text-brand-300" /> Français · English · العربية
            </span>
          </>
        }
      />

      <Panel
        title={t({ fr: 'Par où commencer', en: 'Where to start', ar: 'من أين تبدأ' })}
        description={t({
          fr: 'Choisissez votre rôle pour voir les actions essentielles.',
          en: 'Choose your role to see the essential actions.',
          ar: 'اختر دورك لعرض الإجراءات الأساسية.',
        })}
        className="mb-6"
      >
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {roles.map((role) => (
            <li key={role.title} className="rounded-md border border-line bg-subtle/50 p-3">
              <p className="flex items-center gap-1.5 text-sm font-medium text-ink">
                <CircleCheck className="size-4 text-brand-600 dark:text-brand-300" /> {role.title}
              </p>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">{role.text}</p>
            </li>
          ))}
          <li className="rounded-md border border-dashed border-line-strong bg-surface p-3">
            <p className="flex items-center gap-1.5 text-sm font-medium text-ink">
              <Bell className="size-4 text-warning-600" /> {t({ fr: 'Notifications', en: 'Notifications', ar: 'الإشعارات' })}
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-muted">
              {t({
                fr: 'Chaque décision (confirmation, refus, arbitrage, panne) déclenche une notification dans l’application.',
                en: 'Every decision (confirmation, refusal, arbitration, fault) triggers an in-app notification.',
                ar: 'كل قرار (تأكيد، رفض، تحكيم، عطل) يُطلق إشعارًا داخل التطبيق.',
              })}
            </p>
          </li>
        </ul>
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        {topics.map((topic) => {
          const Icon = topic.icon;
          return (
            <Panel
              key={topic.title}
              title={
                <span className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-md bg-brand-50 text-brand-700 dark:text-brand-300">
                    <Icon className="size-4" />
                  </span>
                  {topic.title}
                </span>
              }
              description={topic.intro}
            >
              <ol className="flex flex-col gap-3">
                {topic.steps.map((step, index) => (
                  <li key={step.title} className="flex gap-3">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line bg-subtle text-[11px] font-semibold text-ink-2 tabular">
                      {index + 1}
                    </span>
                    <div>
                      <p className="text-[13px] font-medium text-ink">{step.title}</p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{step.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </Panel>
          );
        })}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel
          title={
            <span className="flex items-center gap-2">
              <Palette className="size-4 text-brand-600 dark:text-brand-300" />
              {t({ fr: 'Le code couleur', en: 'The colour code', ar: 'رمز الألوان' })}
            </span>
          }
          description={t({
            fr: 'La couleur est toujours accompagnée d’un libellé ou d’une icône : elle ne porte jamais l’information seule.',
            en: 'Colour always comes with a label or icon: it never carries the meaning alone.',
            ar: 'يرافق اللون دائمًا نص أو رمز: فهو لا يحمل المعنى وحده.',
          })}
        >
          <ul className="flex flex-col gap-3">
            {colors.map((color) => (
              <li key={color.name} className="flex items-start gap-3">
                <span className={cnDot(color.className)} aria-hidden />
                <div>
                  <p className="text-[13px] font-medium text-ink">{color.name}</p>
                  <p className="text-[13px] text-muted">{color.meaning}</p>
                </div>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel
          title={
            <span className="flex items-center gap-2">
              <Languages className="size-4 text-brand-600 dark:text-brand-300" />
              {t({ fr: 'Langue, thème et accessibilité', en: 'Language, theme and accessibility', ar: 'اللغة والمظهر وإمكانية الوصول' })}
            </span>
          }
          description={t({
            fr: 'Les préférences sont accessibles à tout moment depuis l’en-tête ou le menu utilisateur.',
            en: 'Preferences are always available from the header or the user menu.',
            ar: 'التفضيلات متاحة دائمًا من الترويسة أو قائمة المستخدم.',
          })}
        >
          <ul className="flex flex-col gap-3 text-[13px] leading-relaxed text-muted">
            <li className="flex gap-2.5">
              <Languages className="mt-0.5 size-4 shrink-0 text-brand-600 dark:text-brand-300" />
              <span>
                {t({
                  fr: 'Le sélecteur de langue bascule immédiatement l’interface en français, anglais ou arabe, avec passage automatique en RTL pour l’arabe.',
                  en: 'The language selector switches the interface instantly between French, English and Arabic, with automatic RTL for Arabic.',
                  ar: 'يحوّل محدّد اللغة الواجهة فورًا بين الفرنسية والإنجليزية والعربية، مع الانتقال التلقائي إلى الاتجاه RTL للعربية.',
                })}
              </span>
            </li>
            <li className="flex gap-2.5">
              <Palette className="mt-0.5 size-4 shrink-0 text-brand-600 dark:text-brand-300" />
              <span>
                {t({
                  fr: 'Le thème clair, sombre ou système s’applique sans rechargement et reste mémorisé sur cet appareil.',
                  en: 'Light, dark or system theme applies without reloading and is remembered on this device.',
                  ar: 'يُطبَّق المظهر الفاتح أو الداكن أو مظهر النظام دون إعادة تحميل ويُحفظ على هذا الجهاز.',
                })}
              </span>
            </li>
            <li className="flex gap-2.5">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-600 dark:text-brand-300" />
              <span>
                {t({
                  fr: 'Navigation clavier, focus visible, contrastes vérifiés et tableaux lisibles en RTL comme en LTR.',
                  en: 'Keyboard navigation, visible focus, checked contrast and tables readable in both RTL and LTR.',
                  ar: 'تنقّل بلوحة المفاتيح، وتركيز ظاهر، وتباين مُتحقَّق منه، وجداول مقروءة في RTL وLTR.',
                })}
              </span>
            </li>
            <li className="flex gap-2.5">
              <MapIcon className="mt-0.5 size-4 shrink-0 text-brand-600 dark:text-brand-300" />
              <span>
                {t({
                  fr: 'La carte du campus reste orientée géographiquement, même en arabe, pour ne pas inverser les repères.',
                  en: 'The campus map keeps its geographic orientation, even in Arabic, so landmarks are not mirrored.',
                  ar: 'يحافظ مخطط الحرم على اتجاهه الجغرافي حتى بالعربية، حتى لا تنعكس المعالم.',
                })}
              </span>
            </li>
          </ul>
        </Panel>
      </div>

      <Panel className="mt-6" title={t({ fr: 'Raccourcis utiles', en: 'Useful shortcuts', ar: 'اختصارات مفيدة' })}>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { href: '/rooms', icon: DoorOpen, label: m.nav.rooms },
            { href: '/bookings/new', icon: CalendarPlus, label: m.nav.newBooking },
            { href: '/calendar', icon: CalendarDays, label: m.nav.calendar },
            { href: '/maintenance/new', icon: Wrench, label: t({ fr: 'Signaler une panne', en: 'Report a fault', ar: 'الإبلاغ عن عطل' }) },
          ].map(({ href, icon: Icon, label }) => (
            <Link
              key={href}
              href={href}
              className="flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-2 text-[13px] font-medium text-ink-2 transition-colors hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700"
            >
              <Icon className="size-4 text-brand-600 dark:text-brand-300" /> {label}
            </Link>
          ))}
        </div>
        <p className="mt-4 flex items-start gap-2 rounded-md bg-subtle px-3 py-2 text-xs text-muted">
          <ClipboardCheck className="mt-0.5 size-3.5 shrink-0 text-brand-600 dark:text-brand-300" />
          {t({
            fr: 'Les données affichées (noms, bâtiments, titres de réservation) proviennent de la base : elles restent dans leur langue de saisie.',
            en: 'Displayed data (names, buildings, booking titles) comes from the database and stays in its original language.',
            ar: 'البيانات المعروضة (الأسماء والمباني وعناوين الحجوزات) تأتي من قاعدة البيانات وتبقى بلغة إدخالها.',
          })}
        </p>
      </Panel>
    </>
  );
}

function cnDot(color: string) {
  return `mt-1 size-2.5 shrink-0 rounded-full ${color}`;
}
