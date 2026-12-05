'use client';

import { useState } from 'react';
import { CheckCircle2, Circle, CircleDot, Download } from 'lucide-react';
import type { WorkflowStep } from '@r13/shared';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { errorMessage } from '@/components/ui/states';
import { useI18n } from '@/providers/i18n-provider';
import { downloadFile } from '@/lib/api-client';
import { cn, formatDate } from '@/lib/utils';

/**
 * Workflow timeline (CDC V2.0 §6): completed, current and upcoming steps, each timestamped.
 * Rendered as an ordered list so screen readers announce the progression.
 */
export function WorkflowTimeline({ steps, title, className }: { steps: WorkflowStep[]; title?: string; className?: string }) {
  const { t } = useI18n();
  return (
    <div className={className}>
      {title && <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>}
      <ol className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
        {steps.map((step, i) => {
          const Icon = step.state === 'done' ? CheckCircle2 : step.state === 'current' ? CircleDot : Circle;
          return (
            <li
              key={step.key}
              aria-current={step.state === 'current' ? 'step' : undefined}
              className={cn(
                'rounded-md border p-3',
                step.state === 'done' && 'border-success-600/30 bg-success-50',
                step.state === 'current' && 'border-brand-500 bg-brand-50',
                step.state === 'upcoming' && 'border-line bg-subtle',
              )}
            >
              <div className="flex items-start gap-2">
                <Icon
                  className={cn(
                    'mt-0.5 size-4 shrink-0',
                    step.state === 'done' ? 'text-success-700' : step.state === 'current' ? 'text-brand-700' : 'text-faint',
                  )}
                  aria-hidden
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">
                    <span className="sr-only">
                      {t({
                        fr: `Étape ${i + 1} — ${step.state === 'done' ? 'franchie' : step.state === 'current' ? 'en cours' : 'à venir'} :`,
                        en: `Step ${i + 1} — ${step.state === 'done' ? 'completed' : step.state === 'current' ? 'in progress' : 'upcoming'}:`,
                        ar: `الخطوة ${i + 1} — ${step.state === 'done' ? 'مكتملة' : step.state === 'current' ? 'جارية' : 'قادمة'}:`,
                      })}{' '}
                    </span>
                    {step.label}
                  </p>
                  {step.at && <p className="mt-0.5 text-xs text-muted tabular">{formatDate(step.at, 'd MMM yyyy, HH:mm')}</p>}
                  {step.detail && <p className="mt-0.5 text-xs text-ink-2">{step.detail}</p>}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Button downloading a server-side export (M8: PDF / CSV). */
export function ExportButton({
  path,
  query,
  label,
  variant = 'secondary',
}: {
  path: string;
  query?: Record<string, string | undefined>;
  label: string;
  variant?: 'secondary' | 'subtle' | 'primary';
}) {
  const toast = useToast();
  const { t, m } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant={variant}
      size="sm"
      loading={busy}
      icon={<Download className="size-3.5" />}
      onClick={async () => {
        setBusy(true);
        try {
          await downloadFile(path, query);
        } catch (err) {
          toast({
            title: t({ fr: 'Export impossible', en: 'Export failed', ar: 'تعذّر التصدير' }),
            description: errorMessage(err, m),
            tone: 'error',
          });
        } finally {
          setBusy(false);
        }
      }}
    >
      {label}
    </Button>
  );
}
