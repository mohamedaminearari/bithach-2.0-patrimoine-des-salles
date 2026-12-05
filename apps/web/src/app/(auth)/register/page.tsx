'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { registerSchema } from '@r13/shared';
import { useAuth } from '@/providers/auth-provider';
import { useDepartments } from '@/features/rooms/api';
import { ApiError } from '@/lib/api-client';
import { localizeIssues } from '@/lib/i18n/validation';
import { useI18n } from '@/providers/i18n-provider';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/states';

export default function RegisterPage() {
  const { register } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const departments = useDepartments();
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', password: '', departmentId: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = registerSchema.safeParse({ ...form, departmentId: form.departmentId || undefined });
    if (!parsed.success) {
      setErrors(localizeIssues(parsed.error.issues, t));
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await register(parsed.data);
      router.replace('/dashboard');
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors);
        setFormError(err.message);
      } else setFormError(t({ fr: 'Serveur injoignable.', en: 'Server unreachable.', ar: 'تعذّر الوصول إلى الخادم.' }));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">
        {t({ fr: 'Créer un compte étudiant', en: 'Create a student account', ar: 'إنشاء حساب طالب' })}
      </h1>
      <p className="mt-1 text-sm text-muted">
        {t({
          fr: 'Les comptes enseignants et personnels sont attribués par l’administration.',
          en: 'Teacher and staff accounts are issued by the administration.',
          ar: 'تُمنح حسابات الأساتذة والموظفين من طرف الإدارة.',
        })}
      </p>
      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        {formError && <Alert tone="danger">{formError}</Alert>}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t({ fr: 'Prénom', en: 'First name', ar: 'الاسم الأول' })} error={errors.firstName} required>
            {(p) => <Input {...p} autoComplete="given-name" value={form.firstName} onChange={set('firstName')} />}
          </Field>
          <Field label={t({ fr: 'Nom', en: 'Last name', ar: 'اللقب' })} error={errors.lastName} required>
            {(p) => <Input {...p} autoComplete="family-name" value={form.lastName} onChange={set('lastName')} />}
          </Field>
        </div>
        <Field label={t({ fr: 'E-mail universitaire', en: 'University email', ar: 'البريد الجامعي' })} error={errors.email} required>
          {(p) => <Input {...p} type="email" autoComplete="email" value={form.email} onChange={set('email')} dir="ltr" />}
        </Field>
        <Field label={t({ fr: 'Département', en: 'Department', ar: 'القسم' })} error={errors.departmentId}>
          {(p) => (
            <Select {...p} value={form.departmentId} onChange={set('departmentId')}>
              <option value="">—</option>
              {departments.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          label={t({ fr: 'Mot de passe', en: 'Password', ar: 'كلمة المرور' })}
          error={errors.password}
          hint={t({
            fr: '10 caractères minimum, avec majuscule, minuscule et chiffre.',
            en: 'At least 10 characters, including upper case, lower case and a digit.',
            ar: '10 أحرف على الأقل، تشمل حرفًا كبيرًا وصغيرًا ورقمًا.',
          })}
          required
        >
          {(p) => <Input {...p} type="password" autoComplete="new-password" value={form.password} onChange={set('password')} />}
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={submitting}>
          {t({ fr: 'Créer mon compte', en: 'Create my account', ar: 'إنشاء حسابي' })}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        {t({ fr: 'Déjà inscrit·e ?', en: 'Already registered?', ar: 'مسجّل بالفعل؟' })}{' '}
        <Link href="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
          {t({ fr: 'Se connecter', en: 'Sign in', ar: 'تسجيل الدخول' })}
        </Link>
      </p>
    </>
  );
}
