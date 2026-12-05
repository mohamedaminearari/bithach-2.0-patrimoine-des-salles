'use client';

import { useState } from 'react';
import { MessageSquare, Plus, Send } from 'lucide-react';
import type { DepartmentExchange, ExchangeStatus } from '@r13/shared';
import { useCreateExchange, useExchanges, useRespondToExchange, type ExchangeFilters } from '@/features/exchanges/api';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { RequireRole } from '@/components/layout/require-role';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/input';
import { Pagination, Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, errorMessage, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { formatDate, fullName } from '@/lib/utils';

type Tab = 'pending' | 'answered' | 'all';

function ExchangeStatusBadge({ status }: { status: ExchangeStatus }) {
  const { t } = useI18n();
  return (
    <Badge tone={status === 'answered' ? 'success' : 'warning'} dot>
      {status === 'answered'
        ? t({ fr: 'Répondu', en: 'Answered', ar: 'تم الرد' })
        : t({ fr: 'En attente', en: 'Awaiting', ar: 'بانتظار الرد' })}
    </Badge>
  );
}

function SubmitDialog({ onClose }: { onClose: () => void }) {
  const { t, m } = useI18n();
  const toast = useToast();
  const create = useCreateExchange();
  const [hasIssue, setHasIssue] = useState(true);
  const [description, setDescription] = useState('');

  const submit = async () => {
    if (hasIssue && !description.trim()) {
      toast({
        title: t({ fr: 'Description requise', en: 'Description required', ar: 'الوصف مطلوب' }),
        description: t({
          fr: 'Décrivez le point que vous souhaitez signaler à la faculté.',
          en: 'Describe the point you want to report to the faculty.',
          ar: 'صِف النقطة التي تريد إبلاغها للكلية.',
        }),
        tone: 'error',
      });
      return;
    }
    try {
      await create.mutateAsync({ hasIssue, description: hasIssue ? description.trim() : undefined });
      toast({
        title: t({ fr: 'Point transmis à la faculté', en: 'Point sent to the faculty', ar: 'تم إرسال النقطة إلى الكلية' }),
        description: t({
          fr: 'Vous retrouverez la réponse dans cet espace.',
          en: 'The response will appear in this workspace.',
          ar: 'ستظهر الإجابة في هذه المساحة.',
        }),
        tone: 'success',
      });
      onClose();
    } catch (err) {
      toast({
        title: t({ fr: 'Envoi impossible', en: 'Unable to send', ar: 'تعذّر الإرسال' }),
        description: errorMessage(err, m),
        tone: 'error',
      });
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t({ fr: 'Transmettre un point à la faculté', en: 'Send a point to the faculty', ar: 'إرسال نقطة إلى الكلية' })}
      description={t({
        fr: 'La faculté recevra votre message et pourra y répondre officiellement.',
        en: 'The faculty will receive your message and can answer officially.',
        ar: 'ستتلقى الكلية رسالتك ويمكنها الرد عليها رسميًا.',
      })}
      footer={
        <>
          <Button onClick={onClose}>{m.common.cancel}</Button>
          <Button variant="primary" icon={<Send className="size-4" />} loading={create.isPending} onClick={submit}>
            {t({ fr: 'Transmettre', en: 'Send', ar: 'إرسال' })}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-2 text-[13px] font-medium text-ink">
            {t({ fr: 'Y a-t-il un point à signaler ?', en: 'Is there a point to report?', ar: 'هل هناك نقطة تستدعي الإبلاغ؟' })}
          </p>
          <Segmented
            value={hasIssue ? 'yes' : 'no'}
            onChange={(value) => setHasIssue(value === 'yes')}
            options={[
              { value: 'yes', label: t({ fr: 'Oui', en: 'Yes', ar: 'نعم' }) },
              { value: 'no', label: t({ fr: 'Non', en: 'No', ar: 'لا' }) },
            ]}
          />
        </div>
        {hasIssue ? (
          <Field
            label={t({ fr: 'Description du point', en: 'Point description', ar: 'وصف النقطة' })}
            hint={t({
              fr: 'Soyez précis : la faculté ne verra que ce message.',
              en: 'Be specific: the faculty only sees this message.',
              ar: 'كن دقيقًا: الكلية ترى هذه الرسالة فقط.',
            })}
            required
          >
            {(p) => (
              <Textarea
                {...p}
                rows={5}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t({
                  fr: 'Décrivez clairement la situation ou le besoin…',
                  en: 'Clearly describe the situation or need…',
                  ar: 'صِف الحالة أو الحاجة بوضوح…',
                })}
              />
            )}
          </Field>
        ) : (
          <p className="rounded-lg border border-line bg-subtle/60 p-3 text-[13px] text-muted">
            {t({
              fr: 'Aucun problème à signaler : la faculté en sera simplement informée.',
              en: 'Nothing to report: the faculty will simply be informed.',
              ar: 'لا شيء يستدعي الإبلاغ: ستُبلَّغ الكلية بذلك فقط.',
            })}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function RespondDialog({ exchange, onClose }: { exchange: DepartmentExchange; onClose: () => void }) {
  const { t, m } = useI18n();
  const toast = useToast();
  const respond = useRespondToExchange();
  const [response, setResponse] = useState(exchange.response ?? '');

  const submit = async () => {
    if (!response.trim()) {
      toast({
        title: t({ fr: 'Réponse requise', en: 'Response required', ar: 'الإجابة مطلوبة' }),
        tone: 'error',
      });
      return;
    }
    try {
      await respond.mutateAsync({ id: exchange.id, response: response.trim() });
      toast({
        title: exchange.response
          ? t({ fr: 'Réponse mise à jour', en: 'Response updated', ar: 'تم تحديث الإجابة' })
          : t({ fr: 'Réponse envoyée', en: 'Response sent', ar: 'تم إرسال الإجابة' }),
        description: exchange.departmentName,
        tone: 'success',
      });
      onClose();
    } catch (err) {
      toast({
        title: t({ fr: 'Réponse impossible', en: 'Unable to respond', ar: 'تعذّر الرد' }),
        description: errorMessage(err, m),
        tone: 'error',
      });
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t({ fr: 'Répondre au département', en: 'Answer the department', ar: 'الرد على القسم' })}
      description={`${exchange.departmentName} · ${fullName(exchange.author)}`}
      footer={
        <>
          <Button onClick={onClose}>{m.common.cancel}</Button>
          <Button variant="primary" icon={<Send className="size-4" />} loading={respond.isPending} onClick={submit}>
            {t({ fr: 'Envoyer la réponse', en: 'Send response', ar: 'إرسال الإجابة' })}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-line bg-subtle/60 p-3 text-[13px]">
          <div className="mb-1 flex items-center gap-2">
            <Badge tone={exchange.hasIssue ? 'danger' : 'neutral'}>
              {exchange.hasIssue
                ? t({ fr: 'Point signalé', en: 'Point reported', ar: 'نقطة مُبلَّغة' })
                : t({ fr: 'Aucun point', en: 'No point', ar: 'لا توجد نقطة' })}
            </Badge>
            <span className="text-xs text-muted">{formatDate(exchange.submittedAt)}</span>
          </div>
          <p className="whitespace-pre-line text-ink-2">
            {exchange.description ??
              t({ fr: 'Le département a confirmé qu’il n’y avait rien à signaler.', en: 'The department confirmed there was nothing to report.', ar: 'أكد القسم عدم وجود ما يستدعي الإبلاغ.' })}
          </p>
        </div>
        <Field
          label={t({ fr: 'Réponse officielle de la faculté', en: 'Official faculty response', ar: 'الإجابة الرسمية للكلية' })}
          hint={t({
            fr: 'Le chef de département pourra lire cette réponse dans son espace.',
            en: 'The department head will read this response in their workspace.',
            ar: 'سيتمكن رئيس القسم من قراءة هذه الإجابة في مساحته.',
          })}
          required
        >
          {(p) => (
            <Textarea
              {...p}
              rows={6}
              maxLength={4000}
              value={response}
              onChange={(e) => setResponse(e.target.value)}
              placeholder={t({
                fr: 'Écrivez la réponse ou les instructions de la faculté…',
                en: 'Write the faculty response or instructions…',
                ar: 'اكتب إجابة الكلية أو تعليماتها…',
              })}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

export default function ExchangesPage() {
  const { t } = useI18n();
  const user = useCurrentUser();
  const isFacultyHead = user.role === 'faculty_head';
  const [tab, setTab] = useState<Tab>(isFacultyHead ? 'pending' : 'all');
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [submitOpen, setSubmitOpen] = useState(false);
  const [responseTarget, setResponseTarget] = useState<DepartmentExchange | null>(null);

  const filters: ExchangeFilters = {
    page,
    pageSize: 20,
    q: q.trim() || undefined,
    status: tab === 'all' ? undefined : tab,
  };
  const list = useExchanges(filters);
  const counts = {
    pending: useExchanges({ status: 'pending', pageSize: 1 }).data?.meta.total,
    answered: useExchanges({ status: 'answered', pageSize: 1 }).data?.meta.total,
  };

  return (
    <RequireRole allow={can.viewExchanges}>
      <PageHeader
        title={t({ fr: 'Échanges départements', en: 'Department exchanges', ar: 'تبادل الأقسام' })}
        description={t({
          fr: 'Canal officiel entre les chefs de département et la faculté.',
          en: 'Official channel between department heads and the faculty.',
          ar: 'قناة رسمية بين رؤساء الأقسام والكلية.',
        })}
        actions={
          can.submitExchange(user) ? (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setSubmitOpen(true)}>
              {t({ fr: 'Signaler un point', en: 'Report a point', ar: 'الإبلاغ عن نقطة' })}
            </Button>
          ) : undefined
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={tab}
          onChange={(value) => {
            setTab(value);
            setPage(1);
          }}
          options={[
            {
              value: 'pending',
              label: t({ fr: 'En attente', en: 'Awaiting', ar: 'بانتظار الرد' }),
              count: counts.pending,
            },
            {
              value: 'answered',
              label: t({ fr: 'Répondues', en: 'Answered', ar: 'تم الرد' }),
              count: counts.answered,
            },
            { value: 'all', label: t({ fr: 'Toutes', en: 'All', ar: 'الكل' }) },
          ]}
        />
        <div className="relative w-64">
          <Input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder={t({
              fr: 'Département, auteur, objet…',
              en: 'Department, author, subject…',
              ar: 'القسم، الكاتب، الموضوع…',
            })}
            aria-label={t({ fr: 'Rechercher', en: 'Search', ar: 'بحث' })}
          />
        </div>
      </div>

      <Panel flush>
        {list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <LoadingBlock />
        ) : !list.data?.data.length ? (
          <EmptyState
            icon={<MessageSquare className="size-5" />}
            title={
              tab === 'pending'
                ? t({ fr: 'Aucun point en attente', en: 'No pending point', ar: 'لا توجد نقطة معلّقة' })
                : tab === 'answered'
                  ? t({ fr: 'Aucune réponse', en: 'No answer yet', ar: 'لا توجد إجابات' })
                  : t({ fr: 'Aucun échange', en: 'No exchange yet', ar: 'لا يوجد تبادل بعد' })
            }
            description={
              can.submitExchange(user)
                ? t({
                    fr: 'Utilisez « Signaler un point » pour transmettre un message à la faculté.',
                    en: 'Use “Report a point” to send a message to the faculty.',
                    ar: 'استخدم «الإبلاغ عن نقطة» لإرسال رسالة إلى الكلية.',
                  })
                : t({
                    fr: 'Les points transmis par les départements apparaîtront ici.',
                    en: 'Points sent by departments will appear here.',
                    ar: 'ستظهر النقاط المرسلة من الأقسام هنا.',
                  })
            }
          />
        ) : (
          <>
            <Table>
              <THead>
                <tr>
                  <TH>{t({ fr: 'Département', en: 'Department', ar: 'القسم' })}</TH>
                  <TH>{t({ fr: 'Chef de département', en: 'Department head', ar: 'رئيس القسم' })}</TH>
                  <TH>{t({ fr: 'Point signalé', en: 'Point reported', ar: 'نقطة مُبلَّغة' })}</TH>
                  <TH>{t({ fr: 'Objet', en: 'Subject', ar: 'الموضوع' })}</TH>
                  <TH>{t({ fr: 'Réponse de la faculté', en: 'Faculty response', ar: 'إجابة الكلية' })}</TH>
                  <TH>{t({ fr: 'Statut', en: 'Status', ar: 'الحالة' })}</TH>
                  <TH>{t({ fr: 'Soumis le', en: 'Submitted', ar: 'تاريخ الإرسال' })}</TH>
                  <TH />
                </tr>
              </THead>
              <tbody>
                {list.data.data.map((exchange) => (
                  <TR key={exchange.id}>
                    <TD>
                      <span className="font-medium text-ink">{exchange.departmentName}</span>
                      <div className="text-xs text-muted">{exchange.facultyName}</div>
                    </TD>
                    <TD className="text-[13px] text-ink-2">{fullName(exchange.author)}</TD>
                    <TD>
                      <Badge tone={exchange.hasIssue ? 'danger' : 'neutral'} dot>
                        {exchange.hasIssue
                          ? t({ fr: 'Oui', en: 'Yes', ar: 'نعم' })
                          : t({ fr: 'Non', en: 'No', ar: 'لا' })}
                      </Badge>
                    </TD>
                    <TD className="max-w-xs">
                      <p className="line-clamp-3 text-[13px] text-ink-2">
                        {exchange.description ??
                          t({ fr: 'Aucun point signalé', en: 'No point reported', ar: 'لا توجد نقطة مُبلَّغة' })}
                      </p>
                    </TD>
                    <TD className="max-w-xs">
                      <p className={exchange.response ? 'line-clamp-3 text-[13px] text-ink-2' : 'text-[13px] text-muted'}>
                        {exchange.response ??
                          t({ fr: 'En attente de la faculté', en: 'Awaiting the faculty', ar: 'بانتظار الكلية' })}
                      </p>
                    </TD>
                    <TD>
                      <ExchangeStatusBadge status={exchange.status} />
                    </TD>
                    <TD className="whitespace-nowrap text-[13px] text-muted">{formatDate(exchange.submittedAt)}</TD>
                    <TD>
                      {can.respondToExchange(user) ? (
                        <Button size="sm" onClick={() => setResponseTarget(exchange)}>
                          {exchange.response
                            ? t({ fr: 'Modifier', en: 'Update', ar: 'تعديل' })
                            : t({ fr: 'Répondre', en: 'Respond', ar: 'رد' })}
                        </Button>
                      ) : null}
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
            <Pagination meta={list.data.meta} onPage={setPage} />
          </>
        )}
      </Panel>

      {submitOpen && <SubmitDialog onClose={() => setSubmitOpen(false)} />}
      {responseTarget && <RespondDialog exchange={responseTarget} onClose={() => setResponseTarget(null)} />}
    </RequireRole>
  );
}
