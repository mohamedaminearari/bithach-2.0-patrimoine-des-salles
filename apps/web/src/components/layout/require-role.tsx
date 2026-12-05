'use client';

import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import type { AuthUser } from '@r13/shared';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { EmptyState } from '@/components/ui/states';
import { ButtonLink } from '@/components/ui/button';

/** Client-side guard for role-restricted pages (the API enforces the same rules). */
export function RequireRole({ allow, children }: { allow: (u: AuthUser) => boolean; children: ReactNode }) {
  const user = useCurrentUser();
  const { t } = useI18n();
  if (!allow(user)) {
    return (
      <EmptyState
        icon={<Lock className="size-5" />}
        title={t({ fr: 'Accès restreint', en: 'Restricted access', ar: 'وصول مقيّد' })}
        description={t({ fr: 'Page réservée aux gestionnaires.', en: 'Managers only.', ar: 'للمسيّرين فقط.' })}
        action={<ButtonLink href="/dashboard">{t({ fr: 'Retour au tableau de bord', en: 'Back to dashboard', ar: 'العودة إلى لوحة التحكم' })}</ButtonLink>}
      />
    );
  }
  return <>{children}</>;
}
