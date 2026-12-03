'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { registerSchema } from '@r13/shared';
import { useAuth } from '@/providers/auth-provider';
import { useDepartments } from '@/features/rooms/api';
import { ApiError } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/states';

export default function RegisterPage() {
  const { register } = useAuth();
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
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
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
      } else setFormError('Serveur injoignable.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Créer un compte étudiant</h1>
      <p className="mt-1 text-sm text-muted">
        Les comptes enseignants et personnels sont attribués par l’administration.
      </p>
      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        {formError && <Alert tone="danger">{formError}</Alert>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Prénom" error={errors.firstName} required>
            {(p) => <Input {...p} autoComplete="given-name" value={form.firstName} onChange={set('firstName')} />}
          </Field>
          <Field label="Nom" error={errors.lastName} required>
            {(p) => <Input {...p} autoComplete="family-name" value={form.lastName} onChange={set('lastName')} />}
          </Field>
        </div>
        <Field label="E-mail universitaire" error={errors.email} required>
          {(p) => <Input {...p} type="email" autoComplete="email" value={form.email} onChange={set('email')} />}
        </Field>
        <Field label="Département" error={errors.departmentId}>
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
        <Field label="Mot de passe" error={errors.password} hint="10 caractères minimum, avec majuscule, minuscule et chiffre." required>
          {(p) => <Input {...p} type="password" autoComplete="new-password" value={form.password} onChange={set('password')} />}
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={submitting}>
          Créer mon compte
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        Déjà inscrit·e ?{' '}
        <Link href="/login" className="font-medium text-brand-600 hover:text-brand-700">
          Se connecter
        </Link>
      </p>
    </>
  );
}
