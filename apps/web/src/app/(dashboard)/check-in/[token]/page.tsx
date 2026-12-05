'use client';

import { useParams } from 'next/navigation';
import { ScanLine } from 'lucide-react';
import { useCheckIn, useVerifyToken } from '@/features/series/api';
import { useI18n } from '@/providers/i18n-provider';
import { CheckinResult } from '@/components/series/checkin-result';
import { ButtonLink } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';

/** Opened by a phone camera scanning a confirmation QR code. */
export default function CheckinTokenPage() {
  const { m, t } = useI18n();
  const { token: raw } = useParams<{ token: string }>();
  const token = decodeURIComponent(raw);
  const verification = useVerifyToken(token);
  const checkIn = useCheckIn(token);
  const toast = useToast();

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader
        breadcrumbs={[
          { label: m.nav.checkIn, href: '/check-in' },
          { label: t({ fr: 'Vérification', en: 'Verification', ar: 'التحقق' }) },
        ]}
        title={t({ fr: 'Vérification du QR code', en: 'QR code verification', ar: 'التحقق من رمز الاستجابة السريعة' })}
        actions={
          <ButtonLink href="/check-in" icon={<ScanLine className="size-4" />}>
            {t({ fr: 'Scanner un autre code', en: 'Scan another code', ar: 'مسح رمز آخر' })}
          </ButtonLink>
        }
      />
      <Panel>
        {verification.isLoading ? (
          <LoadingBlock label={t({ fr: 'Vérification…', en: 'Verifying…', ar: 'جارٍ التحقق…' })} />
        ) : verification.error || !verification.data ? (
          <ErrorState error={verification.error} onRetry={() => verification.refetch()} />
        ) : (
          <CheckinResult
            verification={verification.data}
            checkingIn={checkIn.isPending}
            onCheckIn={() =>
              checkIn.mutate(undefined, {
                onSuccess: () => toast({ title: t({ fr: 'Présence enregistrée', en: 'Attendance recorded', ar: 'تم تسجيل الحضور' }), tone: 'success' }),
                onError: (e) => {
                  toast({
                    title: t({ fr: 'Enregistrement refusé', en: 'Check-in refused', ar: 'تم رفض تسجيل الحضور' }),
                    description: e.message,
                    tone: 'error',
                  });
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
