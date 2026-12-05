'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { KeyRound } from 'lucide-react';
import { loginSchema, type UserRole } from '@r13/shared';
import { useAuth } from '@/providers/auth-provider';
import { ApiError } from '@/lib/api-client';
import { localizeIssues } from '@/lib/i18n/validation';
import { useI18n } from '@/providers/i18n-provider';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/states';

const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE !== 'false';
const DEMO_DOMAIN = 'univ-r13.test';
const DEMO_PASSWORD = 'Demo-2026!';
const DEMO_ACCOUNTS: { email: string; role: UserRole; name: string }[] = [
  { email: `etudiant@${DEMO_DOMAIN}`, role: 'student', name: 'Amina Benali' },
  { email: `enseignant@${DEMO_DOMAIN}`, role: 'teacher', name: 'Karim Haddad (Informatique)' },
  { email: `enseignant2@${DEMO_DOMAIN}`, role: 'teacher', name: 'Leïla Aït Ahmed (Mathématiques)' },
  { email: `gestionnaire.salles@${DEMO_DOMAIN}`, role: 'room_manager', name: 'Hocine Saidi' },
  { email: `resp.maintenance@${DEMO_DOMAIN}`, role: 'maintenance_manager', name: 'Malika Hamdi' },
  { email: `ats@${DEMO_DOMAIN}`, role: 'ats', name: 'Samir Boudiaf' },
  { email: `chef.departement@${DEMO_DOMAIN}`, role: 'department_head', name: 'Nadia Mansouri (Informatique)' },
  { email: `chef.math@${DEMO_DOMAIN}`, role: 'department_head', name: 'Abdelkader Ferhat (Mathématiques)' },
  { email: `doyen@${DEMO_DOMAIN}`, role: 'faculty_head', name: 'Rachid Belkacem' },
  { email: `rectorat@${DEMO_DOMAIN}`, role: 'rectorate', name: 'Farida Zerrouki' },
  { email: `directeur.labo@${DEMO_DOMAIN}`, role: 'lab_director', name: 'Mourad Cherif' },
];

function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
}

function LoginForm() {
  const { login, status } = useAuth();
  const { t, m } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (status === 'authenticated') router.replace(next);
  }, [status, next, router]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setErrors(localizeIssues(parsed.error.issues, t));
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await login(parsed.data);
      router.replace(next);
    } catch (err) {
      setFormError(err instanceof ApiError ? (m.errors[err.code] ?? err.message) : m.errors.NETWORK);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="mb-8 lg:hidden">
        <span className="flex size-9 items-center justify-center rounded-md bg-brand-600 text-sm font-bold text-white dark:bg-brand-500 dark:text-brand-950">R13</span>
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">{t({ fr: 'Connexion', en: 'Sign in', ar: 'تسجيل الدخول' })}</h1>
      <p className="mt-1 text-sm text-muted">
        {t({
          fr: 'Accédez à la gestion des salles avec votre compte universitaire.',
          en: 'Access room management with your university account.',
          ar: 'ادخل إلى إدارة القاعات بحسابك الجامعي.',
        })}
      </p>

      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        {formError && <Alert tone="danger">{formError}</Alert>}
        <Field label={t({ fr: 'Adresse e-mail', en: 'Email address', ar: 'البريد الإلكتروني' })} error={errors.email} required>
          {(p) => (
            <Input {...p} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="prenom.nom@univ.dz" dir="ltr" />
          )}
        </Field>
        <Field label={t({ fr: 'Mot de passe', en: 'Password', ar: 'كلمة المرور' })} error={errors.password} required>
          {(p) => (
            <Input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          )}
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={submitting}>
          {t({ fr: 'Se connecter', en: 'Sign in', ar: 'تسجيل الدخول' })}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted">
        {t({ fr: 'Étudiant·e sans compte ?', en: 'Student without an account?', ar: 'طالب بدون حساب؟' })}{' '}
        <Link href="/register" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
          {t({ fr: 'Créer un compte', en: 'Create an account', ar: 'إنشاء حساب' })}
        </Link>
      </p>

      {DEMO_MODE && (
        <div className="mt-8 rounded-lg border border-line bg-surface p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-ink-2">
            <KeyRound className="size-3.5" /> {t({ fr: 'Comptes de démonstration', en: 'Demo accounts', ar: 'حسابات تجريبية' })}
            <span className="font-normal text-muted">
              — {t({ fr: 'mot de passe', en: 'password', ar: 'كلمة المرور' })} {DEMO_PASSWORD}
            </span>
          </p>
          <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {DEMO_ACCOUNTS.map((a) => (
              <li key={a.email}>
                <button
                  type="button"
                  onClick={() => {
                    setEmail(a.email);
                    setPassword(DEMO_PASSWORD);
                    setErrors({});
                  }}
                  className="w-full rounded-md px-2 py-1.5 text-start hover:bg-subtle"
                >
                  <span className="block text-xs font-medium text-ink">{m.roles[a.role]}</span>
                  <span className="block truncate text-[11px] text-muted">{a.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
