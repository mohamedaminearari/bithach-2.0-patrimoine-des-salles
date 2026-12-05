'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { can } from '@/features/auth/permissions';
import { cn } from '@/lib/utils';

const TABS = [
  {
    href: '/administration',
    label: { fr: 'Utilisateurs & rôles', en: 'Users & roles', ar: 'المستخدمون والأدوار' },
    visible: can.administrate,
  },
  {
    href: '/administration/priority-rules',
    label: { fr: 'Règles de priorité', en: 'Priority rules', ar: 'قواعد الأولوية' },
    visible: can.administrate,
  },
  {
    href: '/administration/audit',
    label: { fr: 'Journal d’audit', en: 'Audit log', ar: 'سجل التدقيق' },
    visible: can.administrate,
  },
  {
    href: '/administration/clock',
    label: { fr: 'Horloge & règles', en: 'Clock & rules', ar: 'الساعة والقواعد' },
    visible: () => true,
  },
  {
    href: '/administration/reports',
    label: { fr: 'Rapport d’occupation', en: 'Occupancy report', ar: 'تقرير الإشغال' },
    visible: can.viewReports,
  },
  {
    href: '/analytics/occupancy',
    label: { fr: 'Analyse mensuelle', en: 'Monthly analysis', ar: 'التحليل الشهري' },
    visible: can.viewReports,
  },
];

export function AdminTabs() {
  const { t, m } = useI18n();
  const pathname = usePathname();
  const user = useCurrentUser();
  return (
    <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-line" aria-label={m.nav.administration}>
      {TABS.filter((tab) => tab.visible(user)).map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] font-medium transition-colors',
              active ? 'border-brand-600 text-brand-700' : 'border-transparent text-muted hover:text-ink',
            )}
          >
            {t(tab.label)}
          </Link>
        );
      })}
    </nav>
  );
}
