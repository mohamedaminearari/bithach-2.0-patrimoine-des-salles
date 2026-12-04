'use client';

import { useParams } from 'next/navigation';
import { ScanLine } from 'lucide-react';
import { useCheckIn, useVerifyToken } from '@/features/series/api';
import { CheckinResult } from '@/components/series/checkin-result';
import { ButtonLink } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';

/** Opened by a phone camera scanning a confirmation QR code. */
export default function CheckinTokenPage() {
  const { token: raw } = useParams<{ token: string }>();
  const token = decodeURIComponent(raw);
  const verification = useVerifyToken(token);
  const checkIn = useCheckIn(token);
  const toast = useToast();

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader
        breadcrumbs={[{ label: 'Contrôle de présence', href: '/check-in' }, { label: 'Vérification' }]}
        title="Vérification du QR code"
        actions={
          <ButtonLink href="/check-in" icon={<ScanLine className="size-4" />}>
            Scanner un autre code
          </ButtonLink>
        }
      />
      <Panel>
        {verification.isLoading ? (
          <LoadingBlock label="Vérification…" />
        ) : verification.error || !verification.data ? (
          <ErrorState error={verification.error} onRetry={() => verification.refetch()} />
        ) : (
          <CheckinResult
            verification={verification.data}
            checkingIn={checkIn.isPending}
            onCheckIn={() =>
              checkIn.mutate(undefined, {
                onSuccess: () => toast({ title: 'Présence enregistrée', tone: 'success' }),
                onError: (e) => {
                  toast({ title: 'Enregistrement refusé', description: e.message, tone: 'error' });
                  void verification.refetch();
                },
              })
            }
          />
        )}
      </Panel>
    </div>
  );
}
