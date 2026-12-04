# Base de données

PostgreSQL 15+ (testé en 17). Accès via `pg` avec du SQL paramétré — pas d’ORM. Schéma défini par
les migrations de [`database/migrations`](../database/migrations) ; [`database/schema.sql`](../database/schema.sql)
en est l’instantané consolidé.

## Extensions

| Extension | Usage |
|---|---|
| `pgcrypto` | `gen_random_uuid()` — toutes les clés primaires sont des UUID |
| `btree_gist` | Égalité (`room_id WITH =`) dans les contraintes d’exclusion GiST |
| `citext` | E-mails insensibles à la casse |

## Types énumérés

`user_role`, `room_type`, `room_status`, `booking_status`, `booking_type`, `booking_source`,
`arbitration_status`, `arbitration_decision`, `maintenance_status`, `maintenance_urgency`,
`maintenance_category`, `intervention_status`, `storage_driver` — mêmes valeurs que les constantes de
`packages/shared/src/constants`.

## Tables

| Table | Rôle | Points clés |
|---|---|---|
| `faculties`, `departments` | Organisation | `departments.faculty_id` |
| `users` | Comptes | `email citext UNIQUE`, `role`, `department_id`, `faculty_id`, `is_service_account` (clients API) |
| `user_buildings` | Périmètre des agents ATS | PK (`user_id`, `building_id`) |
| `refresh_tokens` | Sessions | hachés (SHA-256), `family_id` pour la détection de réutilisation |
| `buildings` | Bâtiments | `faculty_id`, nombre d’étages |
| `rooms` | Salles | `capacity` / `max_capacity` (`CHECK max ≥ capacity`), `status`, département gestionnaire, responsable (labo) |
| `equipment`, `room_equipment` | Équipements | catalogue (données de référence) + quantité par salle |
| `priority_rules` | Règles de priorité configurables | une ligne par `booking_type` : priorité, validation requise, arbitrage autorisé, rôles autorisés, durée max, préavis |
| `bookings` | Réservations | `period tstzrange` générée, **contrainte d’exclusion**, `priority` figée à la création, source (`web`/`api`) + `external_ref` idempotent, signalement maintenance (`flagged_ticket_id`) |
| `booking_events` | Historique des statuts | chronologie affichée sur la fiche réservation |
| `arbitrations`, `arbitration_conflicts` | Arbitrages | une demande prioritaire ↔ n réservations contestées ; un seul arbitrage `pending` par demande |
| `maintenance_tickets` | Tickets | numéro `MT-AAAA-NNNNN` (séquence), urgence, catégorie, prestataire, devis, avancement, horodatage de chaque étape |
| `maintenance_ticket_events` | Chronologie des tickets | changements de statut, avancement, commentaires, devis… |
| `interventions` | Interventions planifiées | créneau prévu/réel, technicien, `blocks_room` |
| `room_blocks` | Indisponibilités | `period tstzrange`, `released_at` (fin anticipée), index GiST partiel sur les blocages actifs |
| `attachments` | Métadonnées des fichiers | `object_key` unique, MIME, taille, pilote (`s3`/`local`) — jamais le contenu |
| `notifications` | Notifications in-app | `read_at`, `data jsonb` (alternatives proposées, liens…) |
| `audit_logs` | Journal d’audit | acteur, action, objet, détails JSON, IP |
| `api_clients` | Modules externes (R2, R6, N1) | clé hachée + préfixe de recherche, compte de service, types autorisés, `scopes` (ex. `series:resolve` pour N1) |
| `booking_series` | Séries hebdomadaires soumises par un module (R2) | `series_ref` unique par client + `definition_hash` (rejeu idempotent), compte propriétaire, salle, créneau de la 1ʳᵉ occurrence, `until_date`, `interval_weeks`, `exclude_dates`, dates sautées (`skipped jsonb`) |
| `booking_series_occurrences` | Occurrences d’une série | rang, date locale, créneau prévu, `booking_id` (unique), `attempts`, `last_error jsonb` (code + alternatives), client et date de résolution. **Le statut n’est pas stocké** : il est dérivé de la réservation liée |
| `schema_migrations` | Versions appliquées | géré par le runner |

## Contraintes d’intégrité notables

```sql
-- Aucune double réservation confirmée, même en accès concurrent ou direct
CONSTRAINT bookings_no_overlap EXCLUDE USING gist (room_id WITH =, period WITH &&) WHERE (status = 'confirmed');
CONSTRAINT bookings_time_chk CHECK (ends_at > starts_at);
CONSTRAINT rooms_max_capacity_chk CHECK (max_capacity >= capacity);
CREATE UNIQUE INDEX bookings_external_ref_uq ON bookings(api_client_id, external_ref) WHERE external_ref IS NOT NULL;
CREATE UNIQUE INDEX arbitrations_one_pending_uq ON arbitrations(incoming_booking_id) WHERE status = 'pending';
CONSTRAINT arbitrations_decision_chk CHECK ((status = 'resolved') = (decision IS NOT NULL));
CONSTRAINT booking_series_ref_uq UNIQUE (api_client_id, series_ref);
CONSTRAINT booking_series_occurrences_booking_uq UNIQUE (booking_id);  -- une réservation ↔ une occurrence
```

Statut dérivé d’une occurrence de série : `not_processed` (aucune réservation ni erreur : jamais tentée
ou en cours), sinon le statut de la réservation liée si elle est active (`confirmed`, `requested`,
`pending_arbitration`), sinon `unresolved` (réservation refusée/annulée ou tentative échouée), ou
`expired` si le créneau prévu est passé. Il reste donc juste après un arbitrage, une annulation ou un
déplacement sans aucun code de synchronisation.

Index principaux : GiST `(room_id, period)` partiel sur les réservations actives et sur les blocages
non libérés (recherche de chevauchements), B-tree sur statuts, dates, demandeur, salle ; triggers
`updated_at`.

## Transactions et verrous

- `withTransaction` (`apps/api/src/config/database.ts`) : `BEGIN … COMMIT/ROLLBACK`, effets de bord
  exécutés après commit.
- Verrou de ligne `rooms … FOR UPDATE` au début de toute opération d’occupation ; réservations
  verrouillées ensuite (`bookings … FOR UPDATE`).
- Séries : chaque occurrence est réservée dans **sa propre transaction** (succès partiel). L’occurrence
  est « réclamée » par un `UPDATE … WHERE` atomique (deux soumissions simultanées ne la traitent qu’une
  fois), puis liée à la réservation **dans la transaction de la réservation** après un
  `SELECT … FOR UPDATE` de l’occurrence : deux résolutions concurrentes ne peuvent pas aboutir toutes
  les deux.
- Les erreurs PostgreSQL sont traduites : `23P01` → `409 BOOKING_CONFLICT`, `23505` → `409 CONFLICT`,
  `40P01`/`40001` → `409` (réessayer), `23503`/`23514`/`22P02` → `400`.

## Migrations

```bash
npm run db:migrate   # applique les fichiers manquants, chacun dans sa transaction
npm run db:schema    # régénère database/schema.sql
```

Ajouter une migration : créer `database/migrations/NNN_description.sql` (numéro croissant). Les
migrations déjà appliquées ne doivent pas être modifiées.

## Données de démonstration

`npm run db:seed` (base vide) ou `npm run db:reset` (vide les tables métier, restaure les données de
référence et recharge). Le seed refuse de s’exécuter si `NODE_ENV=production`.

| Fichier | Contenu |
|---|---|
| `buildings.seed.ts` | Faculté FSEI, 4 départements, blocs A (amphithéâtres), B (pédagogique), C (laboratoires) |
| `users.seed.ts` | 7 comptes de démonstration (un par rôle), 3 chefs de département, ATS, enseignants, étudiants, comptes de service R2/R6 et leurs clés API |
| `rooms.seed.ts` | 40 salles réalistes (6 amphis, TD, labos, réunion, visioconférence, omnisports) et leurs équipements |
| `maintenance.seed.ts` | 10 tickets (tous statuts), interventions, blocages, chronologies ; 2 salles en maintenance |
| `bookings.seed.ts` | 150 réservations sur la semaine en cours et la suivante (emploi du temps hebdomadaire, examens, réunions, événements, utilisation libre), statuts variés, réservations impactées par les maintenances planifiées, arbitrage en attente |

Le générateur est déterministe (graine fixe) et place les créneaux selon les plages horaires de la
faculté (08:00–09:30, 09:40–11:10, …) dans le fuseau `APP_TIMEZONE`, sans jamais créer de
chevauchement confirmé.

## CDC V2.0 (migrations 005 à 007)

Migrations additives : aucune table supprimée. `005_v2_enum_values.sql` ajoute les valeurs d’énumération
(rôles `room_manager`, `maintenance_manager` ; type de salle `laboratory` ; types de réservation
`defense`, `makeup`). `006_v2_core.sql` crée les tables et fonctions ci-dessous ; `007_v2_reference_data.sql`
(idempotente) installe les valeurs chiffrées par défaut et les priorités V2.

| Table / fonction | Rôle |
|---|---|
| `rule_settings` | Valeurs chiffrées réglables par le rectorat (délais RG-10, ratio d’examen RG-07, horaires par défaut RG-05, délais d’intervention RG-12, récurrence RG-13) |
| `app_clock`, `app_now()` | Horloge de l’application (avance de démonstration) — utilisée par les relances et les escalades uniquement |
| `building_opening_hours` | RG-05 : horaires par bâtiment et par jour |
| `calendar_periods`, `calendar_derogations` | RG-04 : fériés, vacances, examens, Ramadan ; dérogations N2 par date (faculté ou salle) |
| `department_timetable_slots` | Grilles horaires normale et Ramadan par département |
| `semesters` | Semestres (contrainte d’exclusion `semesters_no_overlap`) |
| `room_assignment_plans`, `room_assignments`, `room_assignment_slots` | M2 : attribution par faculté et semestre (brouillon / publié, version) ; créneaux partagés d’un amphi, **contrainte d’exclusion** `room_assignment_slots_no_overlap` (un créneau n’appartient qu’à un département) |
| `room_assignment_at(room, start, end, tz)` | RG-03 : département gestionnaire d’une salle au moment de la réservation (attribution publiée) |
| `room_departments_on(room, day)` | Départements attributaires d’une salle à une date (périmètres de lecture) |
| `inventory_assets`, `inventory_movements` | RG-15 : biens (numéro R7 MGx unique), historique des déplacements |
| `r2_call_events` | RG-11 : ouverture de l’appel des séances R2 (une par séance) |
| `email_outbox` | N-02 : e-mails écrits dans la transaction métier, envoyés après COMMIT ; `dedupe_key` unique par destinataire |
| `effective_exam_capacity(exam, capacity)` | RG-07 : capacité d’examen explicite ou ratio par défaut |

Colonnes ajoutées : `rooms.exam_capacity` ; `api_clients.channel` (`edt`, `events`, `other`) et
`allowed_faculty_ids` ; `bookings.session_kind`, `is_edt`, `usage_status`, `usage_declared_*`, `moved_at`,
`moved_from_room_id`, `reminder_sent_at`, `calendar_derogation_id` ; `maintenance_tickets.due_at` (déclencheur
selon l’urgence), `escalation_level`, `escalated_at`, `is_recurrent`, `is_blocking`, `final_cost`,
`inventory_asset_id` ; `audit_logs.reason`, `before_state`, `after_state` ; `booking_series.department_id`,
`semester_id`, `session_kind`, `course` ; `priority_rules.exam_period_priority` (RG-08).

L’ancienne échelle d’urgence est renommée `risk_level` (constats des états des lieux) ; les tickets utilisent
`urgent` / `important` / `normal` (24 h / 72 h / 7 j). Les fichiers du kit sont importés par
`npm run kit:import` ([`database/kit-import.ts`](../database/kit-import.ts)).
