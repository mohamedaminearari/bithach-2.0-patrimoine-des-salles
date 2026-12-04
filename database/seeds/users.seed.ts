import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { DEMO_PASSWORD, type SeedFn } from './context';

type Role = 'student' | 'teacher' | 'ats' | 'department_head' | 'faculty_head' | 'rectorate' | 'lab_director' | 'room_manager' | 'maintenance_manager';

interface SeedUser {
  key: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  department?: string;
  faculty?: boolean;
  buildings?: string[];
  serviceAccount?: boolean;
}

export const DEMO_DOMAIN = 'univ-r13.test';

/** Demo API keys (development only — documented in the README). */
export const DEMO_API_KEYS = {
  R2: 'r13_R2demo01_kD8f3Lq9ZtX2mW7pV4sN',
  R6: 'r13_R6demo01_hY5cJ1rB8nQ6vT3eG0aU',
  N1: 'r13_N1demo01_pW4xK9mR2tB7vL5nQ8jZ',
} as const;

/**
 * Demo accounts required by the CDC V2.0 (§3): 2 teachers, 2 department heads of the same faculty,
 * 1 lab director, 1 dean (N2), 1 faculty room manager and 1 maintenance manager (A3), 1 maintenance
 * agent (A3), 1 student and 1 rectorate account (N3). Extra staff and students make the data realistic.
 */
const users: SeedUser[] = [
  // Demo accounts (one per profile)
  { key: 'student', email: `etudiant@${DEMO_DOMAIN}`, firstName: 'Amina', lastName: 'Benali', role: 'student', department: 'INFO' },
  { key: 'teacher', email: `enseignant@${DEMO_DOMAIN}`, firstName: 'Karim', lastName: 'Haddad', role: 'teacher', department: 'INFO' },
  { key: 'teacher2', email: `enseignant2@${DEMO_DOMAIN}`, firstName: 'Leïla', lastName: 'Aït Ahmed', role: 'teacher', department: 'MATH' },
  { key: 'roomManager', email: `gestionnaire.salles@${DEMO_DOMAIN}`, firstName: 'Hocine', lastName: 'Saidi', role: 'room_manager', faculty: true },
  { key: 'maintManager', email: `resp.maintenance@${DEMO_DOMAIN}`, firstName: 'Malika', lastName: 'Hamdi', role: 'maintenance_manager', faculty: true },
  { key: 'ats', email: `ats@${DEMO_DOMAIN}`, firstName: 'Samir', lastName: 'Boudiaf', role: 'ats', buildings: ['A', 'B', 'C'] },
  { key: 'deptHead', email: `chef.departement@${DEMO_DOMAIN}`, firstName: 'Nadia', lastName: 'Mansouri', role: 'department_head', department: 'INFO' },
  { key: 'headMath', email: `chef.math@${DEMO_DOMAIN}`, firstName: 'Abdelkader', lastName: 'Ferhat', role: 'department_head', department: 'MATH' },
  { key: 'dean', email: `doyen@${DEMO_DOMAIN}`, firstName: 'Rachid', lastName: 'Belkacem', role: 'faculty_head', faculty: true },
  { key: 'rector', email: `rectorat@${DEMO_DOMAIN}`, firstName: 'Farida', lastName: 'Zerrouki', role: 'rectorate' },
  { key: 'labDirector', email: `directeur.labo@${DEMO_DOMAIN}`, firstName: 'Mourad', lastName: 'Cherif', role: 'lab_director', department: 'INFO' },

  // Other staff
  { key: 'ats2', email: `y.merabet@${DEMO_DOMAIN}`, firstName: 'Yacine', lastName: 'Merabet', role: 'ats', buildings: ['C'] },
  { key: 'headPhys', email: `z.belaid@${DEMO_DOMAIN}`, firstName: 'Zohra', lastName: 'Belaïd', role: 'teacher', department: 'MATH' },
  { key: 'headChim', email: `a.slimani@${DEMO_DOMAIN}`, firstName: 'Ahmed', lastName: 'Slimani', role: 'teacher', department: 'INFO' },
  { key: 'labPhys', email: `s.djebbar@${DEMO_DOMAIN}`, firstName: 'Samia', lastName: 'Djebbar', role: 'teacher', department: 'MATH' },

  // Teachers
  { key: 't1', email: `l.aitahmed@${DEMO_DOMAIN}`, firstName: 'Leïla', lastName: 'Aït Ahmed', role: 'teacher', department: 'MATH' },
  { key: 't2', email: `s.kaci@${DEMO_DOMAIN}`, firstName: 'Sofiane', lastName: 'Kaci', role: 'teacher', department: 'MATH' },
  { key: 't3', email: `h.ouali@${DEMO_DOMAIN}`, firstName: 'Hakim', lastName: 'Ouali', role: 'teacher', department: 'INFO' },
  { key: 't4', email: `m.saadi@${DEMO_DOMAIN}`, firstName: 'Meriem', lastName: 'Saadi', role: 'teacher', department: 'INFO' },
  { key: 't5', email: `o.benyahia@${DEMO_DOMAIN}`, firstName: 'Omar', lastName: 'Benyahia', role: 'teacher', department: 'MATH' },
  { key: 't6', email: `n.touati@${DEMO_DOMAIN}`, firstName: 'Nabil', lastName: 'Touati', role: 'teacher', department: 'INFO' },
  { key: 't7', email: `l.hamidi@${DEMO_DOMAIN}`, firstName: 'Lynda', lastName: 'Hamidi', role: 'teacher', department: 'INFO' },
  { key: 't8', email: `d.rahmani@${DEMO_DOMAIN}`, firstName: 'Djamel', lastName: 'Rahmani', role: 'teacher', department: 'MATH' },
  { key: 't9', email: `i.bouzid@${DEMO_DOMAIN}`, firstName: 'Imane', lastName: 'Bouzid', role: 'teacher', department: 'INFO' },
  { key: 't10', email: `k.mokrani@${DEMO_DOMAIN}`, firstName: 'Kamel', lastName: 'Mokrani', role: 'teacher', department: 'MATH' },

  // Students
  { key: 's1', email: `y.khelifi@${DEMO_DOMAIN}`, firstName: 'Yasmine', lastName: 'Khelifi', role: 'student', department: 'INFO' },
  { key: 's2', email: `r.amrani@${DEMO_DOMAIN}`, firstName: 'Riad', lastName: 'Amrani', role: 'student', department: 'MATH' },
  { key: 's3', email: `s.mebarki@${DEMO_DOMAIN}`, firstName: 'Sarah', lastName: 'Mebarki', role: 'student', department: 'MATH' },
  { key: 's4', email: `i.lounis@${DEMO_DOMAIN}`, firstName: 'Inès', lastName: 'Lounis', role: 'student', department: 'INFO' },
  { key: 's5', email: `a.boukhari@${DEMO_DOMAIN}`, firstName: 'Anis', lastName: 'Boukhari', role: 'student', department: 'INFO' },
  { key: 's6', email: `m.larbi@${DEMO_DOMAIN}`, firstName: 'Mehdi', lastName: 'Larbi', role: 'student', department: 'INFO' },

  // Service accounts used by external modules (cannot log in)
  { key: 'svcR2', email: `svc.r2@${DEMO_DOMAIN}`, firstName: 'R2', lastName: 'Emploi du temps', role: 'teacher', serviceAccount: true },
  { key: 'svcR6', email: `svc.r6@${DEMO_DOMAIN}`, firstName: 'R6', lastName: 'Événements scientifiques', role: 'teacher', serviceAccount: true },
  { key: 'svcN1', email: `svc.n1@${DEMO_DOMAIN}`, firstName: 'N1', lastName: 'Résolution des conflits', role: 'teacher', serviceAccount: true },
];

export const seedUsers: SeedFn = async (client, ctx) => {
  const hash = await bcrypt.hash(DEMO_PASSWORD, 12);
  const disabledHash = await bcrypt.hash(randomBytes(32).toString('hex'), 12);
  for (const u of users) {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, department_id, faculty_id, is_service_account)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        u.email,
        u.serviceAccount ? disabledHash : hash,
        u.firstName,
        u.lastName,
        u.role,
        u.department ? ctx.departments[u.department] : null,
        u.faculty || u.department ? ctx.facultyId : null,
        !!u.serviceAccount,
      ],
    );
    ctx.users[u.key] = rows[0].id;
    for (const b of u.buildings ?? []) {
      await client.query('INSERT INTO user_buildings (user_id, building_id) VALUES ($1, $2)', [rows[0].id, ctx.buildings[b]]);
    }
  }

  // channel: `edt` = timetable (R2, W4), `events` = manifestations (R6).
  const clients: [keyof typeof DEMO_API_KEYS, string, string, string[], string[], 'edt' | 'events' | 'other'][] = [
    ['R2', 'R2 — Emploi du temps', 'svcR2', ['class', 'exam'], [], 'edt'],
    ['R6', 'R6 — Manifestations', 'svcR6', ['event', 'meeting', 'defense'], [], 'events'],
    // Legacy resolver (V1): in V2 the department head resolves the conflicts in R2, which resubmits them.
    ['N1', 'N1 — Résolution des conflits', 'svcN1', ['class', 'exam'], ['series:resolve'], 'edt'],
  ];
  for (const [code, name, userKey, types, scopes, channel] of clients) {
    const key = DEMO_API_KEYS[code];
    await client.query(
      `INSERT INTO api_clients (code, name, key_prefix, key_hash, service_user_id, allowed_booking_types, scopes, channel)
       VALUES ($1, $2, $3, $4, $5, $6::booking_type[], $7::text[], $8)`,
      [code, name, key.split('_').slice(0, 2).join('_'), createHash('sha256').update(key).digest('hex'), ctx.users[userKey], types, scopes, channel],
    );
  }
};
