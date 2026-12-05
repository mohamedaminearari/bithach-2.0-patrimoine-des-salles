import type { Translate } from './index';

/** Minimal shape shared by Zod v4 issues (we avoid depending on Zod internals here). */
interface IssueLike {
  path?: PropertyKey[];
  code?: string;
  origin?: string;
  format?: string;
  minimum?: number | bigint;
  type?: string;
}

const required = {
  fr: 'Ce champ est obligatoire.',
  en: 'This field is required.',
  ar: 'هذا الحقل مطلوب.',
};
const invalidEmail = {
  fr: 'Adresse e-mail invalide.',
  en: 'Invalid email address.',
  ar: 'البريد الإلكتروني غير صالح.',
};
const tooShort = {
  fr: 'Cette valeur est trop courte.',
  en: 'This value is too short.',
  ar: 'هذه القيمة قصيرة جدًا.',
};
const tooLong = {
  fr: 'Cette valeur est trop longue.',
  en: 'This value is too long.',
  ar: 'هذه القيمة طويلة جدًا.',
};
const invalid = {
  fr: 'Valeur invalide.',
  en: 'Invalid value.',
  ar: 'قيمة غير صالحة.',
};

/** Turns Zod issues into field → localized message pairs, so validation never leaks French. */
export function localizeIssues(issues: readonly IssueLike[], t: Translate): Record<string, string> {
  return Object.fromEntries(
    issues.map((issue) => {
      const field = String(issue.path?.[0] ?? 'form');
      let message = invalid;
      if (issue.code === 'invalid_type' && issue.origin === 'string') message = required;
      else if (issue.code === 'invalid_format' && (issue.format === 'email' || issue.origin === 'email')) message = invalidEmail;
      else if (issue.code === 'invalid_string' && (issue.format === 'email' || issue.origin === 'email')) message = invalidEmail;
      else if (issue.code === 'too_small') message = tooShort;
      else if (issue.code === 'too_big') message = tooLong;
      return [field, t(message)];
    }),
  );
}
