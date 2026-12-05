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
        description={t({
          fr: 'Cette page est réservée aux profils disposant des droits de gestion correspondants.',
          en: 'This page is reserved for profiles with the corresponding management rights.',
          ar: 'هذه الصفحة مخصّصة للملفات التي تملك صلاحيات الإدارة المطلوبة.',
        })}
        action={<ButtonLink href="/dashboard">{t({ fr: 'Retour au tableau de bord', en: 'Back to dashboard', ar: 'العودة إلى لوحة التحكم' })}</ButtonLink>}
      />
    );
  }
  return <>{children}</>;
}
