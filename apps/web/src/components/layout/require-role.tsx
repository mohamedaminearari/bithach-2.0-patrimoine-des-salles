'use client';

import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import type { AuthUser } from '@r13/shared';
import { useCurrentUser } from '@/providers/auth-provider';
import { EmptyState } from '@/components/ui/states';
import { ButtonLink } from '@/components/ui/button';

/** Client-side guard for role-restricted pages (the API enforces the same rules). */
export function RequireRole({ allow, children }: { allow: (u: AuthUser) => boolean; children: ReactNode }) {
  const user = useCurrentUser();
  if (!allow(user)) {
    return (
      <EmptyState
        icon={<Lock className="size-5" />}
        title="Accès restreint"
        description="Cette page est réservée aux profils disposant des droits de gestion correspondants."
        action={<ButtonLink href="/dashboard">Retour au tableau de bord</ButtonLink>}
      />
    );
  }
  return <>{children}</>;
}
