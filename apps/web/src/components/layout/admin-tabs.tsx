'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCurrentUser } from '@/providers/auth-provider';
import { can } from '@/features/auth/permissions';
import { cn } from '@/lib/utils';

const TABS = [
  { href: '/administration', label: 'Utilisateurs & rôles', visible: can.administrate },
  { href: '/administration/priority-rules', label: 'Règles de priorité', visible: can.administrate },
  { href: '/administration/audit', label: 'Journal d’audit', visible: can.administrate },
  { href: '/administration/reports', label: 'Rapport d’occupation', visible: can.viewReports },
  { href: '/analytics/occupancy', label: 'Analyse mensuelle', visible: can.viewReports },
];

export function AdminTabs() {
  const pathname = usePathname();
  const user = useCurrentUser();
  return (
    <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-line" aria-label="Administration">
      {TABS.filter((t) => t.visible(user)).map((t) => {
        const active = pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] font-medium transition-colors',
              active ? 'border-brand-600 text-brand-700' : 'border-transparent text-muted hover:text-ink',
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
