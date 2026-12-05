-- =============================================================================
-- R13 — schéma consolidé (généré par `npm run db:schema`, ne pas modifier à la main)
-- Source de vérité : database/migrations/*.sql
-- =============================================================================

-- >>> 001_initial_schema.sql
-- =============================================================================
-- R13 – Patrimoine & occupation des salles
-- Migration 001 : schéma initial
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;    -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS btree_gist;  -- équivalence (=) dans les contraintes d'exclusion GiST
CREATE EXTENSION IF NOT EXISTS citext;      -- e-mails insensibles à la casse

-- -----------------------------------------------------------------------------
-- Types énumérés
-- -----------------------------------------------------------------------------
CREATE TYPE user_role AS ENUM (
  'student', 'teacher', 'ats', 'department_head', 'faculty_head', 'rectorate', 'lab_director'
);
CREATE TYPE room_type AS ENUM (
  'lecture_hall', 'tutorial_room', 'teaching_lab', 'meeting_room', 'videoconference_room', 'sports_facility'
);
CREATE TYPE room_status AS ENUM ('available', 'maintenance', 'inactive');
CREATE TYPE booking_status AS ENUM ('requested', 'confirmed', 'refused', 'cancelled', 'pending_arbitration');
CREATE TYPE booking_type AS ENUM ('class', 'exam', 'event', 'meeting', 'free_use');
CREATE TYPE booking_source AS ENUM ('web', 'api');
CREATE TYPE arbitration_status AS ENUM ('pending', 'resolved', 'cancelled');
CREATE TYPE arbitration_decision AS ENUM ('favor_incoming', 'keep_existing');
CREATE TYPE maintenance_status AS ENUM (
  'reported', 'qualified', 'planned', 'in_progress', 'completed', 'accepted', 'cancelled'
);
CREATE TYPE maintenance_urgency AS ENUM ('low', 'medium', 'high', 'critical');
CREATE TYPE maintenance_category AS ENUM (
  'hvac', 'electrical', 'plumbing', 'it_network', 'audiovisual', 'furniture', 'safety', 'cleaning', 'other'
);
CREATE TYPE intervention_status AS ENUM ('scheduled', 'in_progress', 'completed', 'cancelled');
CREATE TYPE storage_driver AS ENUM ('s3', 'local');

-- -----------------------------------------------------------------------------
-- updated_at automatique
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- Organisation
-- -----------------------------------------------------------------------------
CREATE TABLE faculties (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE departments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  faculty_id  uuid NOT NULL REFERENCES faculties(id) ON DELETE RESTRICT,
  code        text NOT NULL UNIQUE,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX departments_faculty_idx ON departments(faculty_id);

CREATE TABLE users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email               citext NOT NULL UNIQUE,
  password_hash       text NOT NULL,
  first_name          text NOT NULL,
  last_name           text NOT NULL,
  role                user_role NOT NULL DEFAULT 'student',
  department_id       uuid REFERENCES departments(id) ON DELETE SET NULL,
  faculty_id          uuid REFERENCES faculties(id) ON DELETE SET NULL,
  is_active           boolean NOT NULL DEFAULT true,
  is_service_account  boolean NOT NULL DEFAULT false,
  last_login_at       timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_role_idx ON users(role);
CREATE INDEX users_department_idx ON users(department_id);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE refresh_tokens (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id       uuid NOT NULL,
  token_hash      text NOT NULL UNIQUE,
  expires_at      timestamptz NOT NULL,
  revoked_at      timestamptz,
  replaced_by_id  uuid REFERENCES refresh_tokens(id) ON DELETE SET NULL,
  user_agent      text,
  ip_address      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens(user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens(family_id);

-- -----------------------------------------------------------------------------
-- Patrimoine
-- -----------------------------------------------------------------------------
CREATE TABLE buildings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  faculty_id   uuid REFERENCES faculties(id) ON DELETE SET NULL,
  code         text NOT NULL UNIQUE,
  name         text NOT NULL,
  address      text,
  description  text,
  floors       smallint NOT NULL DEFAULT 1 CHECK (floors >= 1),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER buildings_updated_at BEFORE UPDATE ON buildings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Périmètre bâtiment des agents ATS
CREATE TABLE user_buildings (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  building_id  uuid NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, building_id)
);
CREATE INDEX user_buildings_building_idx ON user_buildings(building_id);

CREATE TABLE rooms (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id          uuid NOT NULL REFERENCES buildings(id) ON DELETE RESTRICT,
  department_id        uuid REFERENCES departments(id) ON DELETE SET NULL,
  responsible_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  code                 text NOT NULL UNIQUE,
  name                 text NOT NULL,
  type                 room_type NOT NULL,
  floor                smallint NOT NULL DEFAULT 0,
  capacity             integer NOT NULL CHECK (capacity > 0),
  max_capacity         integer NOT NULL,
  status               room_status NOT NULL DEFAULT 'available',
  description          text,
  area_m2              numeric(8, 2) CHECK (area_m2 IS NULL OR area_m2 > 0),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rooms_max_capacity_chk CHECK (max_capacity >= capacity)
);
CREATE INDEX rooms_building_idx ON rooms(building_id);
CREATE INDEX rooms_department_idx ON rooms(department_id);
CREATE INDEX rooms_type_idx ON rooms(type);
CREATE INDEX rooms_status_idx ON rooms(status);
CREATE INDEX rooms_capacity_idx ON rooms(capacity);
CREATE INDEX rooms_responsible_idx ON rooms(responsible_user_id);
CREATE TRIGGER rooms_updated_at BEFORE UPDATE ON rooms FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE equipment (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code         text NOT NULL UNIQUE,
  label        text NOT NULL,
  description  text
);

CREATE TABLE room_equipment (
  room_id       uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  equipment_id  uuid NOT NULL REFERENCES equipment(id) ON DELETE RESTRICT,
  quantity      integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  PRIMARY KEY (room_id, equipment_id)
);
CREATE INDEX room_equipment_equipment_idx ON room_equipment(equipment_id);

-- -----------------------------------------------------------------------------
-- Règles de priorité (configurables)
-- -----------------------------------------------------------------------------
CREATE TABLE priority_rules (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_type             booking_type NOT NULL UNIQUE,
  priority                 smallint NOT NULL CHECK (priority BETWEEN 1 AND 99),
  label                    text NOT NULL,
  description              text,
  requires_approval        boolean NOT NULL DEFAULT false,
  can_trigger_arbitration  boolean NOT NULL DEFAULT true,
  allowed_roles            user_role[] NOT NULL CHECK (cardinality(allowed_roles) > 0),
  max_duration_minutes     integer NOT NULL DEFAULT 480 CHECK (max_duration_minutes > 0),
  min_notice_minutes       integer NOT NULL DEFAULT 0 CHECK (min_notice_minutes >= 0),
  updated_by_id            uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at               timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER priority_rules_updated_at BEFORE UPDATE ON priority_rules FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- Clients API externes (R2 emploi du temps, R6 événements scientifiques…)
-- -----------------------------------------------------------------------------
CREATE TABLE api_clients (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                    text NOT NULL UNIQUE,
  name                    text NOT NULL,
  key_prefix              text NOT NULL UNIQUE,
  key_hash                text NOT NULL,
  service_user_id         uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  allowed_booking_types   booking_type[] NOT NULL DEFAULT '{}',
  is_active               boolean NOT NULL DEFAULT true,
  last_used_at            timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- Maintenance
-- -----------------------------------------------------------------------------
CREATE SEQUENCE maintenance_ticket_seq START 1;

CREATE TABLE maintenance_tickets (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number         text NOT NULL UNIQUE
                        DEFAULT ('MT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('maintenance_ticket_seq')::text, 5, '0')),
  room_id               uuid NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  reporter_id           uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  assigned_to_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  equipment_id          uuid REFERENCES equipment(id) ON DELETE SET NULL,
  title                 text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
  description           text NOT NULL,
  category              maintenance_category NOT NULL DEFAULT 'other',
  urgency               maintenance_urgency NOT NULL DEFAULT 'medium',
  status                maintenance_status NOT NULL DEFAULT 'reported',
  provider_name         text,
  provider_contact      text,
  quote_amount          numeric(12, 2) CHECK (quote_amount IS NULL OR quote_amount >= 0),
  quote_reference       text,
  quote_approved        boolean,
  progress_percent      smallint NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  resolution_notes      text,
  cancellation_reason   text,
  qualified_at          timestamptz,
  planned_at            timestamptz,
  started_at            timestamptz,
  completed_at          timestamptz,
  accepted_at           timestamptz,
  accepted_by_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_tickets_room_idx ON maintenance_tickets(room_id);
CREATE INDEX maintenance_tickets_status_idx ON maintenance_tickets(status);
CREATE INDEX maintenance_tickets_reporter_idx ON maintenance_tickets(reporter_id);
CREATE INDEX maintenance_tickets_assigned_idx ON maintenance_tickets(assigned_to_id);
CREATE INDEX maintenance_tickets_created_idx ON maintenance_tickets(created_at DESC);
CREATE TRIGGER maintenance_tickets_updated_at BEFORE UPDATE ON maintenance_tickets FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE maintenance_ticket_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id    uuid NOT NULL REFERENCES maintenance_tickets(id) ON DELETE CASCADE,
  actor_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  event_type   text NOT NULL,
  from_status  maintenance_status,
  to_status    maintenance_status,
  message      text,
  data         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_ticket_events_ticket_idx ON maintenance_ticket_events(ticket_id, created_at);

CREATE TABLE interventions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id        uuid NOT NULL REFERENCES maintenance_tickets(id) ON DELETE CASCADE,
  status           intervention_status NOT NULL DEFAULT 'scheduled',
  scheduled_start  timestamptz NOT NULL,
  scheduled_end    timestamptz NOT NULL,
  actual_start     timestamptz,
  actual_end       timestamptz,
  provider_name    text,
  technician_name  text,
  notes            text,
  blocks_room      boolean NOT NULL DEFAULT true,
  created_by_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT interventions_time_chk CHECK (scheduled_end > scheduled_start)
);
CREATE INDEX interventions_ticket_idx ON interventions(ticket_id);
CREATE INDEX interventions_start_idx ON interventions(scheduled_start);
CREATE TRIGGER interventions_updated_at BEFORE UPDATE ON interventions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Périodes d'indisponibilité d'une salle (travaux, maintenance)
CREATE TABLE room_blocks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id          uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  ticket_id        uuid REFERENCES maintenance_tickets(id) ON DELETE SET NULL,
  intervention_id  uuid REFERENCES interventions(id) ON DELETE SET NULL,
  reason           text NOT NULL,
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  period           tstzrange GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
  released_at      timestamptz,
  created_by_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT room_blocks_time_chk CHECK (ends_at > starts_at)
);
CREATE INDEX room_blocks_active_period_gist ON room_blocks USING gist (room_id, period) WHERE released_at IS NULL;
CREATE INDEX room_blocks_ticket_idx ON room_blocks(ticket_id);

-- -----------------------------------------------------------------------------
-- Réservations
-- -----------------------------------------------------------------------------
CREATE TABLE bookings (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id              uuid NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  requester_id         uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  department_id        uuid REFERENCES departments(id) ON DELETE SET NULL,
  title                text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
  reason               text,
  booking_type         booking_type NOT NULL,
  priority             smallint NOT NULL CHECK (priority BETWEEN 1 AND 99),
  status               booking_status NOT NULL,
  headcount            integer NOT NULL CHECK (headcount > 0),
  required_equipment   text[] NOT NULL DEFAULT '{}',
  starts_at            timestamptz NOT NULL,
  ends_at              timestamptz NOT NULL,
  period               tstzrange GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
  source               booking_source NOT NULL DEFAULT 'web',
  api_client_id        uuid REFERENCES api_clients(id) ON DELETE SET NULL,
  external_ref         text,
  decided_by_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at           timestamptz,
  decision_note        text,
  cancelled_by_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at         timestamptz,
  cancellation_reason  text,
  flagged_ticket_id    uuid REFERENCES maintenance_tickets(id) ON DELETE SET NULL,
  flagged_at           timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bookings_time_chk CHECK (ends_at > starts_at),
  -- Garantie ultime contre la double réservation : deux réservations confirmées
  -- d'une même salle ne peuvent jamais se chevaucher, quelle que soit la concurrence.
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (room_id WITH =, period WITH &&) WHERE (status = 'confirmed')
);
CREATE INDEX bookings_requester_idx ON bookings(requester_id, starts_at DESC);
CREATE INDEX bookings_status_idx ON bookings(status);
CREATE INDEX bookings_room_start_idx ON bookings(room_id, starts_at);
CREATE INDEX bookings_starts_idx ON bookings(starts_at);
CREATE INDEX bookings_flagged_idx ON bookings(flagged_ticket_id) WHERE flagged_ticket_id IS NOT NULL;
CREATE INDEX bookings_active_period_gist ON bookings USING gist (room_id, period)
  WHERE status IN ('requested', 'confirmed', 'pending_arbitration');
CREATE UNIQUE INDEX bookings_external_ref_uq ON bookings(api_client_id, external_ref) WHERE external_ref IS NOT NULL;
CREATE TRIGGER bookings_updated_at BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE booking_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id   uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  actor_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  from_status  booking_status,
  to_status    booking_status NOT NULL,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_events_booking_idx ON booking_events(booking_id, created_at);

CREATE TABLE arbitrations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id              uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  incoming_booking_id  uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  status               arbitration_status NOT NULL DEFAULT 'pending',
  decision             arbitration_decision,
  reason               text NOT NULL,
  resolved_by_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  resolved_at          timestamptz,
  resolution_note      text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT arbitrations_decision_chk CHECK ((status = 'resolved') = (decision IS NOT NULL))
);
CREATE UNIQUE INDEX arbitrations_one_pending_uq ON arbitrations(incoming_booking_id) WHERE status = 'pending';
CREATE INDEX arbitrations_status_idx ON arbitrations(status, created_at);
CREATE TRIGGER arbitrations_updated_at BEFORE UPDATE ON arbitrations FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE arbitration_conflicts (
  arbitration_id  uuid NOT NULL REFERENCES arbitrations(id) ON DELETE CASCADE,
  booking_id      uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  PRIMARY KEY (arbitration_id, booking_id)
);
CREATE INDEX arbitration_conflicts_booking_idx ON arbitration_conflicts(booking_id);

-- -----------------------------------------------------------------------------
-- Pièces jointes (le contenu est stocké dans RustFS / S3, jamais en base)
-- -----------------------------------------------------------------------------
CREATE TABLE attachments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id       uuid NOT NULL REFERENCES maintenance_tickets(id) ON DELETE CASCADE,
  storage_driver  storage_driver NOT NULL,
  bucket          text,
  object_key      text NOT NULL UNIQUE,
  original_name   text NOT NULL,
  mime_type       text NOT NULL,
  size_bytes      integer NOT NULL CHECK (size_bytes > 0),
  uploaded_by_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attachments_ticket_idx ON attachments(ticket_id);

-- -----------------------------------------------------------------------------
-- Notifications & audit
-- -----------------------------------------------------------------------------
CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        text NOT NULL,
  title       text NOT NULL,
  body        text NOT NULL,
  link        text,
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications(user_id) WHERE read_at IS NULL;

CREATE TABLE audit_logs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_label  text,
  action       text NOT NULL,
  entity_type  text NOT NULL,
  entity_id    uuid,
  details      jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_idx ON audit_logs(created_at DESC);
CREATE INDEX audit_logs_entity_idx ON audit_logs(entity_type, entity_id);
CREATE INDEX audit_logs_actor_idx ON audit_logs(actor_id);

-- >>> 002_reference_data.sql
-- =============================================================================
-- Migration 002 : données de référence (nécessaires en production)
-- Catalogue d'équipements et règles de priorité par défaut.
-- =============================================================================

INSERT INTO equipment (code, label, description) VALUES
  ('projector',              'Vidéoprojecteur',          'Vidéoprojecteur fixe avec connectique HDMI'),
  ('interactive_whiteboard', 'Tableau blanc interactif', 'Tableau numérique interactif'),
  ('air_conditioning',       'Climatisation',            'Climatisation réversible'),
  ('network',                'Wi-Fi / réseau',           'Couverture Wi-Fi et prises réseau'),
  ('wheelchair_access',      'Accès PMR',                'Accessible aux personnes à mobilité réduite')
ON CONFLICT (code) DO NOTHING;

-- priority : 1 = priorité la plus haute
INSERT INTO priority_rules
  (booking_type, priority, label, description, requires_approval, can_trigger_arbitration, allowed_roles, max_duration_minutes, min_notice_minutes)
VALUES
  ('class', 1, 'Cours réguliers',
   'Enseignements inscrits à l''emploi du temps (CM, TD, TP).',
   false, true, '{teacher,ats,department_head,faculty_head,rectorate,lab_director}', 240, 0),
  ('exam', 2, 'Examens',
   'Contrôles, examens de fin de semestre et rattrapages.',
   false, true, '{teacher,ats,department_head,faculty_head,rectorate}', 300, 0),
  ('event', 3, 'Événements',
   'Conférences, soutenances, journées scientifiques. Soumis à validation.',
   true, true, '{student,teacher,ats,department_head,faculty_head,rectorate,lab_director}', 720, 60),
  ('meeting', 4, 'Réunions',
   'Réunions pédagogiques, conseils, jurys.',
   false, true, '{teacher,ats,department_head,faculty_head,rectorate,lab_director}', 240, 0),
  ('free_use', 5, 'Utilisation libre',
   'Travail en groupe, révisions, associations étudiantes. Soumis à validation.',
   true, false, '{student,teacher,ats,department_head,faculty_head,rectorate,lab_director}', 240, 0)
ON CONFLICT (booking_type) DO NOTHING;

-- >>> 003_booking_series.sql
-- =============================================================================
-- R13 — 003 : séries de réservations récurrentes (intégration R2 → R13 → N1)
--
-- Un module externe (R2) soumet une série hebdomadaire ; chaque occurrence passe
-- par le moteur de réservation habituel (règles, conflits, arbitrage). Les
-- occurrences non réservées restent « à résoudre » et un client autorisé (N1)
-- les résout en choisissant une autre salle ou un autre créneau.
--
-- Le statut d'une occurrence n'est pas stocké : il est dérivé de la réservation
-- liée (confirmée, en attente, en arbitrage, refusée/annulée ⇒ à résoudre), ce
-- qui reste cohérent après un arbitrage, une annulation ou un déplacement.
-- =============================================================================

-- Droits complémentaires des clients API (ex. 'series:resolve' pour N1).
ALTER TABLE api_clients ADD COLUMN scopes text[] NOT NULL DEFAULT '{}';

CREATE TABLE booking_series (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  api_client_id       uuid NOT NULL REFERENCES api_clients(id) ON DELETE CASCADE,
  series_ref          text NOT NULL,
  -- Empreinte de la définition : un rejeu identique est idempotent, une définition
  -- différente sous la même référence est refusée.
  definition_hash     text NOT NULL,
  -- Compte au nom duquel toutes les occurrences sont réservées (compte de service du client).
  requester_id        uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  room_id             uuid NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  title               text NOT NULL,
  reason              text,
  booking_type        booking_type NOT NULL,
  headcount           integer NOT NULL CHECK (headcount > 0),
  required_equipment  text[] NOT NULL DEFAULT '{}',
  first_starts_at     timestamptz NOT NULL,
  first_ends_at       timestamptz NOT NULL,
  until_date          date NOT NULL,
  interval_weeks      smallint NOT NULL DEFAULT 1 CHECK (interval_weeks BETWEEN 1 AND 4),
  exclude_dates       date[] NOT NULL DEFAULT '{}',
  -- Dates non générées : [{ "localDate": "2027-03-21", "reason": "EXCLUDED" | "PAST" }]
  skipped             jsonb NOT NULL DEFAULT '[]',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_series_time_chk CHECK (first_ends_at > first_starts_at),
  CONSTRAINT booking_series_ref_uq UNIQUE (api_client_id, series_ref)
);
CREATE INDEX booking_series_room_idx ON booking_series(room_id);
CREATE TRIGGER booking_series_updated_at BEFORE UPDATE ON booking_series FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE booking_series_occurrences (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id              uuid NOT NULL REFERENCES booking_series(id) ON DELETE CASCADE,
  -- Rang de la semaine dans la série (1 = première date) ; les dates sautées gardent leur rang.
  occurrence_index       smallint NOT NULL CHECK (occurrence_index >= 1),
  local_date             date NOT NULL,
  -- Créneau prévu par la série (la réservation effective peut avoir été déplacée).
  starts_at              timestamptz NOT NULL,
  ends_at                timestamptz NOT NULL,
  booking_id             uuid REFERENCES bookings(id) ON DELETE SET NULL,
  attempts               integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error             jsonb,
  resolved_by_client_id  uuid REFERENCES api_clients(id) ON DELETE SET NULL,
  resolved_at            timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_series_occurrences_time_chk CHECK (ends_at > starts_at),
  CONSTRAINT booking_series_occurrences_index_uq UNIQUE (series_id, occurrence_index),
  -- Une réservation appartient au plus à une occurrence.
  CONSTRAINT booking_series_occurrences_booking_uq UNIQUE (booking_id)
);
CREATE TRIGGER booking_series_occurrences_updated_at BEFORE UPDATE ON booking_series_occurrences
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- >>> 004_semester_series_property_contracts.sql
-- =============================================================================
-- R13 — 004 : séries semestrielles (web), confirmation QR et présence,
--             registre patrimonial hiérarchique, états des lieux annuels,
--             contrats de maintenance préventive et historique des coûts.
--
-- Principes :
-- - aucune entité existante n'est dupliquée : les occurrences restent des lignes de
--   `bookings`, les bâtiments/salles restent `buildings`/`rooms`, les interventions
--   restent des `maintenance_tickets` ;
-- - toutes les modifications de tables existantes sont additives (colonnes nullables
--   ou avec défaut) : les données en place et les modules R2/N1 ne changent pas.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- M6 — Séries semestrielles créées depuis l'interface web
--
-- Réutilise booking_series / booking_series_occurrences (migration 003) : une série
-- web n'a pas de client API (`source = 'web'`), porte les jours de la semaine choisis
-- et la date de début de semestre. Chaque occurrence est réservée par le moteur
-- habituel (règles, conflits, blocages de maintenance, arbitrage, validation).
-- -----------------------------------------------------------------------------
ALTER TABLE booking_series ALTER COLUMN api_client_id DROP NOT NULL;
ALTER TABLE booking_series ADD COLUMN source booking_source NOT NULL DEFAULT 'api';
-- Jours de la semaine (0 = dimanche … 6 = samedi, convention PostgreSQL `dow`).
ALTER TABLE booking_series ADD COLUMN weekdays smallint[] NOT NULL DEFAULT '{}';
ALTER TABLE booking_series ADD COLUMN starts_on date;
ALTER TABLE booking_series ADD COLUMN cancelled_at timestamptz;
ALTER TABLE booking_series ADD CONSTRAINT booking_series_source_chk
  CHECK ((source = 'api') = (api_client_id IS NOT NULL));
ALTER TABLE booking_series ADD CONSTRAINT booking_series_weekdays_chk
  CHECK (weekdays <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]);
ALTER TABLE booking_series ADD CONSTRAINT booking_series_web_shape_chk
  CHECK (source = 'api' OR (cardinality(weekdays) > 0 AND starts_on IS NOT NULL AND starts_on <= until_date));
CREATE INDEX booking_series_requester_idx ON booking_series(requester_id, created_at DESC) WHERE source = 'web';

-- -----------------------------------------------------------------------------
-- M6 — Confirmation QR et présence
--
-- Le QR code contient `<id du jeton>.<signature>` où la signature est un HMAC calculé
-- avec une clé serveur : aucun secret n'est stocké en base, le jeton ne contient aucune
-- donnée personnelle et il est révocable (revoked_at). Un jeton vise soit une
-- réservation, soit une série entière (enregistrement de l'occurrence en cours).
-- -----------------------------------------------------------------------------
CREATE TABLE booking_qr_tokens (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id     uuid REFERENCES bookings(id) ON DELETE CASCADE,
  series_id      uuid REFERENCES booking_series(id) ON DELETE CASCADE,
  issued_by_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  issued_at      timestamptz NOT NULL DEFAULT now(),
  revoked_at     timestamptz,
  revoked_by_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  revoke_reason  text,
  CONSTRAINT booking_qr_tokens_target_chk CHECK ((booking_id IS NULL) <> (series_id IS NULL))
);
-- Au plus un jeton actif par réservation et par série.
CREATE UNIQUE INDEX booking_qr_tokens_active_booking_uq ON booking_qr_tokens(booking_id)
  WHERE revoked_at IS NULL AND booking_id IS NOT NULL;
CREATE UNIQUE INDEX booking_qr_tokens_active_series_uq ON booking_qr_tokens(series_id)
  WHERE revoked_at IS NULL AND series_id IS NOT NULL;

-- Présence constatée : au plus un enregistrement par réservation (empêche la réutilisation du QR).
CREATE TABLE booking_checkins (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id        uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  token_id          uuid REFERENCES booking_qr_tokens(id) ON DELETE SET NULL,
  checked_in_by_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  method            text NOT NULL CHECK (method IN ('qr', 'manual')),
  checked_in_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_checkins_booking_uq UNIQUE (booking_id)
);
CREATE INDEX booking_checkins_time_idx ON booking_checkins(checked_in_at);

-- -----------------------------------------------------------------------------
-- M8 — Registre patrimonial : Université → Campus → Bâtiment → Niveau → Salle
--
-- Les niveaux ne sont pas des entités séparées : ils sont déduits de `buildings.floors`
-- et de `rooms.floor`. `building_floors` ne porte que des métadonnées optionnelles.
-- -----------------------------------------------------------------------------
CREATE TABLE campuses (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{1,20}$'),
  name             text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 160),
  university_name  text NOT NULL DEFAULT 'Université Badji Mokhtar — Annaba',
  city             text,
  address          text,
  description      text,
  latitude         numeric(9, 6) CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude        numeric(9, 6) CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER campuses_updated_at BEFORE UPDATE ON campuses FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE buildings ADD COLUMN campus_id uuid REFERENCES campuses(id) ON DELETE SET NULL;
ALTER TABLE buildings ADD COLUMN construction_year smallint
  CHECK (construction_year IS NULL OR construction_year BETWEEN 1800 AND 2200);
ALTER TABLE buildings ADD COLUMN gross_area_m2 numeric(10, 2) CHECK (gross_area_m2 IS NULL OR gross_area_m2 > 0);
CREATE INDEX buildings_campus_idx ON buildings(campus_id);

CREATE TABLE building_floors (
  building_id  uuid NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  level        smallint NOT NULL CHECK (level BETWEEN -3 AND 60),
  label        text CHECK (label IS NULL OR char_length(label) <= 80),
  area_m2      numeric(10, 2) CHECK (area_m2 IS NULL OR area_m2 > 0),
  notes        text,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (building_id, level)
);
CREATE TRIGGER building_floors_updated_at BEFORE UPDATE ON building_floors FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TYPE property_document_kind AS ENUM ('building_plan', 'floor_plan', 'technical', 'report', 'other');

-- Plans et documents stockés dans RustFS/S3 (même mécanisme que les pièces jointes).
CREATE TABLE property_documents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id      uuid NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  floor_level      smallint CHECK (floor_level IS NULL OR floor_level BETWEEN -3 AND 60),
  kind             property_document_kind NOT NULL DEFAULT 'other',
  title            text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 160),
  description      text,
  -- Plan illustratif / non officiel : affiché comme tel dans l'interface.
  is_illustrative  boolean NOT NULL DEFAULT false,
  storage_driver   storage_driver NOT NULL,
  bucket           text,
  object_key       text NOT NULL UNIQUE,
  original_name    text NOT NULL,
  mime_type        text NOT NULL,
  size_bytes       integer NOT NULL CHECK (size_bytes > 0),
  uploaded_by_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX property_documents_building_idx ON property_documents(building_id, floor_level);

-- -----------------------------------------------------------------------------
-- M8 — États des lieux annuels des bâtiments
-- -----------------------------------------------------------------------------
CREATE TYPE condition_rating AS ENUM ('good', 'fair', 'poor', 'critical');
CREATE TYPE assessment_status AS ENUM ('draft', 'completed');

CREATE TABLE building_assessments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id      uuid NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  year             smallint NOT NULL CHECK (year BETWEEN 2000 AND 2200),
  inspection_date  date NOT NULL,
  inspector_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  inspector_name   text NOT NULL CHECK (char_length(inspector_name) BETWEEN 2 AND 160),
  overall_rating   condition_rating NOT NULL,
  summary          text,
  status           assessment_status NOT NULL DEFAULT 'draft',
  created_by_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  completed_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT building_assessments_year_uq UNIQUE (building_id, year),
  CONSTRAINT building_assessments_date_chk CHECK (extract(year FROM inspection_date)::int = year),
  CONSTRAINT building_assessments_completed_chk CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);
CREATE TRIGGER building_assessments_updated_at BEFORE UPDATE ON building_assessments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE building_assessment_findings (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id       uuid NOT NULL REFERENCES building_assessments(id) ON DELETE CASCADE,
  room_id             uuid REFERENCES rooms(id) ON DELETE SET NULL,
  floor_level         smallint CHECK (floor_level IS NULL OR floor_level BETWEEN -3 AND 60),
  category            maintenance_category NOT NULL DEFAULT 'other',
  rating              condition_rating NOT NULL,
  risk                maintenance_urgency NOT NULL DEFAULT 'medium',
  description         text NOT NULL CHECK (char_length(description) BETWEEN 3 AND 4000),
  recommended_action  text,
  estimated_cost      numeric(12, 2) CHECK (estimated_cost IS NULL OR estimated_cost >= 0),
  -- Ticket de maintenance existant ou créé depuis le constat.
  ticket_id           uuid REFERENCES maintenance_tickets(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX building_assessment_findings_assessment_idx ON building_assessment_findings(assessment_id);
CREATE INDEX building_assessment_findings_ticket_idx ON building_assessment_findings(ticket_id) WHERE ticket_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- M9 — Contrats de maintenance préventive, échéancier et dépenses
-- -----------------------------------------------------------------------------
CREATE TYPE contract_frequency AS ENUM ('weekly', 'monthly', 'quarterly', 'semiannual', 'annual');
-- `expired` / `upcoming` ne sont pas stockés : ils sont déduits des dates.
CREATE TYPE contract_status AS ENUM ('draft', 'active', 'suspended', 'terminated');

CREATE TABLE maintenance_contracts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference         text NOT NULL UNIQUE CHECK (char_length(reference) BETWEEN 2 AND 60),
  title             text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
  provider_name     text NOT NULL CHECK (char_length(provider_name) BETWEEN 2 AND 160),
  provider_contact  text,
  description       text,
  category          maintenance_category NOT NULL DEFAULT 'other',
  -- Équipements / ouvrages couverts (ex. « climatiseurs, extincteurs »).
  covered_assets    text,
  starts_on         date NOT NULL,
  ends_on           date NOT NULL,
  frequency         contract_frequency NOT NULL,
  annual_amount     numeric(12, 2) NOT NULL DEFAULT 0 CHECK (annual_amount >= 0),
  status            contract_status NOT NULL DEFAULT 'active',
  created_by_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT maintenance_contracts_dates_chk CHECK (ends_on >= starts_on)
);
CREATE INDEX maintenance_contracts_dates_idx ON maintenance_contracts(starts_on, ends_on);
CREATE TRIGGER maintenance_contracts_updated_at BEFORE UPDATE ON maintenance_contracts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE maintenance_contract_buildings (
  contract_id  uuid NOT NULL REFERENCES maintenance_contracts(id) ON DELETE CASCADE,
  building_id  uuid NOT NULL REFERENCES buildings(id) ON DELETE RESTRICT,
  PRIMARY KEY (contract_id, building_id)
);
CREATE INDEX maintenance_contract_buildings_building_idx ON maintenance_contract_buildings(building_id);

-- `overdue` n'est pas stocké : tâche planifiée dont l'échéance est passée.
CREATE TYPE preventive_task_status AS ENUM ('planned', 'done', 'skipped', 'cancelled');

CREATE TABLE preventive_tasks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id      uuid NOT NULL REFERENCES maintenance_contracts(id) ON DELETE CASCADE,
  building_id      uuid NOT NULL REFERENCES buildings(id) ON DELETE RESTRICT,
  due_on           date NOT NULL,
  title            text NOT NULL,
  status           preventive_task_status NOT NULL DEFAULT 'planned',
  -- Intervention réalisée via le circuit de maintenance existant.
  ticket_id        uuid REFERENCES maintenance_tickets(id) ON DELETE SET NULL,
  completed_at     timestamptz,
  completed_by_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT preventive_tasks_occurrence_uq UNIQUE (contract_id, building_id, due_on),
  CONSTRAINT preventive_tasks_done_chk CHECK ((status = 'done') = (completed_at IS NOT NULL))
);
CREATE INDEX preventive_tasks_due_idx ON preventive_tasks(status, due_on);
CREATE INDEX preventive_tasks_ticket_idx ON preventive_tasks(ticket_id) WHERE ticket_id IS NOT NULL;
CREATE TRIGGER preventive_tasks_updated_at BEFORE UPDATE ON preventive_tasks FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TYPE expense_kind AS ENUM ('contract_fee', 'intervention', 'parts', 'other');

-- Dépenses réelles. Un ticket dont le devis approuvé n'a pas de dépense enregistrée est
-- compté une seule fois, sur la base de son devis (voir le service des coûts).
CREATE TABLE maintenance_expenses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id        uuid NOT NULL REFERENCES buildings(id) ON DELETE RESTRICT,
  contract_id        uuid REFERENCES maintenance_contracts(id) ON DELETE SET NULL,
  ticket_id          uuid REFERENCES maintenance_tickets(id) ON DELETE SET NULL,
  task_id            uuid REFERENCES preventive_tasks(id) ON DELETE SET NULL,
  category           maintenance_category NOT NULL DEFAULT 'other',
  kind               expense_kind NOT NULL DEFAULT 'other',
  amount             numeric(12, 2) NOT NULL CHECK (amount >= 0),
  incurred_on        date NOT NULL,
  description        text NOT NULL CHECK (char_length(description) BETWEEN 3 AND 500),
  invoice_reference  text,
  recorded_by_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_expenses_building_idx ON maintenance_expenses(building_id, incurred_on);
CREATE INDEX maintenance_expenses_contract_idx ON maintenance_expenses(contract_id) WHERE contract_id IS NOT NULL;
CREATE INDEX maintenance_expenses_ticket_idx ON maintenance_expenses(ticket_id) WHERE ticket_id IS NOT NULL;
CREATE INDEX maintenance_expenses_date_idx ON maintenance_expenses(incurred_on);

-- -----------------------------------------------------------------------------
-- M7 — Outil de calcul d'occupation : durée totale (secondes) d'un multirange temporel.
-- Utilisé pour « heures réservées ∩ heures d'ouverture − blocages de maintenance ».
-- -----------------------------------------------------------------------------
CREATE FUNCTION tstzmultirange_seconds(mr tstzmultirange) RETURNS double precision
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT COALESCE(sum(extract(epoch FROM upper(r) - lower(r))), 0)::double precision FROM unnest(mr) AS r
  $$;

-- >>> 005_v2_enum_values.sql
-- =============================================================================
-- R13 — 005 : nouvelles valeurs d'énumérations exigées par le CDC V2.0
--
-- PostgreSQL n'autorise pas l'utilisation d'une valeur d'enum ajoutée dans la
-- même transaction : ces ajouts sont isolés dans leur propre migration et ne
-- sont utilisés qu'à partir de la migration 006.
-- =============================================================================

-- Profils V2.0 : A3 « gestionnaire de salles (faculté) » et A3 « responsable maintenance ».
-- Le rôle existant `ats` devient l'A3 « agent de maintenance » ; `faculty_head` = N2 (doyen / SG).
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'room_manager';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'maintenance_manager';

-- Fiche salle V2.0 : type « labo » distinct de la salle de TP.
ALTER TYPE room_type ADD VALUE IF NOT EXISTS 'laboratory' AFTER 'teaching_lab';

-- Motifs V2.0 (RE-01) : soutenance et rattrapage.
ALTER TYPE booking_type ADD VALUE IF NOT EXISTS 'defense' BEFORE 'meeting';
ALTER TYPE booking_type ADD VALUE IF NOT EXISTS 'makeup' AFTER 'meeting';

-- >>> 006_v2_core.sql
-- =============================================================================
-- R13 — 006 : mise à niveau CDC V2.0 (schéma)
--
-- Toutes les modifications sont additives ou converties sans perte :
--   * réglages chiffrés réglables par le rectorat (RG-04/05/07/10/12/13) ;
--   * horloge de démonstration (relances 48 h et escalades) ;
--   * horaires d'ouverture par bâtiment (RG-05) ;
--   * capacité en examen (RG-07) ;
--   * calendrier universitaire, dérogations N2, grilles Ramadan (RG-04) ;
--   * semestres et attribution des salles aux départements (RG-02 / RG-03, M2) ;
--   * réservations : type de séance, EDT, usage réel, déplacement, relance (RG-06/09/10/11) ;
--   * appels R2 (RG-11) ;
--   * maintenance : échelle d'urgence V2, échéance, escalade, récurrence, bien concerné, coût (RG-12/13/14) ;
--   * inventaire du mobilier et mouvements (RG-15) ;
--   * journal : motif, état avant / après (RG-16) ;
--   * e-mails sortants (N-02) ;
--   * séries R2 : portée département, semestre, métadonnées de cours (W4).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Réglages chiffrés (valeurs par défaut du CDC, réglables par le rectorat)
-- Pas de clé étrangère vers users : la table de référence survit aux remises à zéro.
-- -----------------------------------------------------------------------------
CREATE TABLE rule_settings (
  key            text PRIMARY KEY,
  value          jsonb NOT NULL,
  description    text NOT NULL,
  updated_by_id  uuid,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- Horloge applicative (démonstration) : décalage appliqué aux relances et escalades.
-- -----------------------------------------------------------------------------
CREATE TABLE app_clock (
  id              boolean PRIMARY KEY DEFAULT true CHECK (id),
  offset_seconds  bigint NOT NULL DEFAULT 0 CHECK (offset_seconds >= 0),
  updated_by_id   uuid,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app_clock (id) VALUES (true) ON CONFLICT DO NOTHING;

CREATE FUNCTION app_now() RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT now() + COALESCE((SELECT offset_seconds FROM app_clock WHERE id), 0) * interval '1 second'
$$;

-- Minutes depuis minuit (heure locale) d'un instant.
CREATE FUNCTION local_minute(ts timestamptz, tz text) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT (extract(hour FROM ts AT TIME ZONE tz) * 60 + extract(minute FROM ts AT TIME ZONE tz))::int
$$;

-- -----------------------------------------------------------------------------
-- RG-05 : horaires d'ouverture par bâtiment (minutes depuis minuit, heure locale).
-- Un bâtiment sans ligne suit l'horaire par défaut (réglage `opening_hours.default`) ;
-- un bâtiment avec des lignes est fermé les jours absents.
-- -----------------------------------------------------------------------------
CREATE TABLE building_opening_hours (
  building_id   uuid NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  weekday       smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  open_minute   smallint NOT NULL CHECK (open_minute BETWEEN 0 AND 1440),
  close_minute  smallint NOT NULL CHECK (close_minute BETWEEN 0 AND 1440),
  PRIMARY KEY (building_id, weekday),
  CONSTRAINT building_opening_hours_order_chk CHECK (close_minute > open_minute)
);

-- -----------------------------------------------------------------------------
-- RG-07 : capacité en examen (NULL = ratio par défaut de la capacité nominale)
-- -----------------------------------------------------------------------------
ALTER TABLE rooms ADD COLUMN exam_capacity integer;
ALTER TABLE rooms ADD CONSTRAINT rooms_exam_capacity_chk
  CHECK (exam_capacity IS NULL OR (exam_capacity > 0 AND exam_capacity <= max_capacity));

CREATE FUNCTION effective_exam_capacity(p_exam integer, p_capacity integer) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    p_exam,
    GREATEST(1, floor(p_capacity * COALESCE(
      (SELECT (value #>> '{}')::numeric FROM rule_settings WHERE key = 'rooms.exam_capacity_ratio'), 0.5)))::int)
$$;

-- -----------------------------------------------------------------------------
-- RG-04 : calendrier universitaire (référentiel du rectorat, commun avec R2)
-- -----------------------------------------------------------------------------
CREATE TYPE calendar_period_kind AS ENUM ('holiday', 'vacation', 'exam_period', 'ramadan');

CREATE TABLE calendar_periods (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind           calendar_period_kind NOT NULL,
  label          text NOT NULL CHECK (char_length(label) BETWEEN 2 AND 160),
  starts_on      date NOT NULL,
  ends_on        date NOT NULL,
  academic_year  text,
  source         text NOT NULL DEFAULT 'manual' CHECK (source IN ('kit', 'import', 'manual')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT calendar_periods_dates_chk CHECK (ends_on >= starts_on),
  CONSTRAINT calendar_periods_uq UNIQUE (kind, starts_on, ends_on)
);
CREATE INDEX calendar_periods_range_gist ON calendar_periods USING gist (daterange(starts_on, ends_on, '[]'));

-- Dérogation accordée par N2 (faculté) ou N3 (salles centrales) pour une date fermée.
CREATE TABLE calendar_derogations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  faculty_id     uuid REFERENCES faculties(id) ON DELETE CASCADE,
  room_id        uuid REFERENCES rooms(id) ON DELETE CASCADE,
  on_date        date NOT NULL,
  reason         text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 500),
  granted_by_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX calendar_derogations_date_idx ON calendar_derogations(on_date);

-- Grilles horaires des départements (normale / Ramadan) : pendant le Ramadan, les séances EDT
-- suivent la grille Ramadan du département (même rang de créneau).
CREATE TYPE timetable_grid AS ENUM ('normal', 'ramadan');
CREATE TABLE department_timetable_slots (
  department_id  uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  grid           timetable_grid NOT NULL,
  slot_index     smallint NOT NULL CHECK (slot_index BETWEEN 1 AND 20),
  start_minute   smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1440),
  end_minute     smallint NOT NULL CHECK (end_minute BETWEEN 0 AND 1440),
  PRIMARY KEY (department_id, grid, slot_index),
  CONSTRAINT department_timetable_slots_order_chk CHECK (end_minute > start_minute)
);

-- -----------------------------------------------------------------------------
-- RG-02 / M2 : semestres et attribution des salles de faculté aux départements
-- -----------------------------------------------------------------------------
CREATE TABLE semesters (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]{2,30}$'),
  label          text NOT NULL,
  academic_year  text NOT NULL,
  starts_on      date NOT NULL,
  ends_on        date NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT semesters_dates_chk CHECK (ends_on > starts_on),
  CONSTRAINT semesters_no_overlap EXCLUDE USING gist (daterange(starts_on, ends_on, '[]') WITH &&)
);

CREATE TYPE assignment_plan_status AS ENUM ('draft', 'published');
CREATE TABLE room_assignment_plans (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  faculty_id           uuid NOT NULL REFERENCES faculties(id) ON DELETE CASCADE,
  semester_id          uuid NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
  status               assignment_plan_status NOT NULL DEFAULT 'draft',
  -- Incrémentée à chaque publication et à chaque modification après publication.
  version              integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  copied_from_plan_id  uuid REFERENCES room_assignment_plans(id) ON DELETE SET NULL,
  created_by_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  published_by_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  published_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT room_assignment_plans_uq UNIQUE (faculty_id, semester_id),
  CONSTRAINT room_assignment_plans_published_chk CHECK ((status = 'published') = (published_at IS NOT NULL))
);
CREATE TRIGGER room_assignment_plans_updated_at BEFORE UPDATE ON room_assignment_plans
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- department : salle attribuée à un département ; faculty : gardée par la faculté ;
-- shared : amphi partagé par créneaux hebdomadaires (room_assignment_slots).
CREATE TYPE room_assignment_mode AS ENUM ('department', 'faculty', 'shared');
CREATE TABLE room_assignments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id        uuid NOT NULL REFERENCES room_assignment_plans(id) ON DELETE CASCADE,
  room_id        uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  mode           room_assignment_mode NOT NULL,
  department_id  uuid REFERENCES departments(id) ON DELETE RESTRICT,
  note           text,
  updated_by_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT room_assignments_uq UNIQUE (plan_id, room_id),
  CONSTRAINT room_assignments_department_chk CHECK ((mode = 'department') = (department_id IS NOT NULL))
);
CREATE INDEX room_assignments_room_idx ON room_assignments(room_id);
CREATE INDEX room_assignments_department_idx ON room_assignments(department_id) WHERE department_id IS NOT NULL;

CREATE TABLE room_assignment_slots (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id  uuid NOT NULL REFERENCES room_assignments(id) ON DELETE CASCADE,
  department_id  uuid NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  weekday        smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_minute   smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1440),
  end_minute     smallint NOT NULL CHECK (end_minute BETWEEN 0 AND 1440),
  CONSTRAINT room_assignment_slots_order_chk CHECK (end_minute > start_minute),
  -- AT-02 : deux départements ne peuvent pas recevoir le même créneau d'un amphi partagé.
  CONSTRAINT room_assignment_slots_no_overlap EXCLUDE USING gist (
    assignment_id WITH =, weekday WITH =, int4range(start_minute::int, end_minute::int) WITH &&)
);
CREATE INDEX room_assignment_slots_department_idx ON room_assignment_slots(department_id);

/**
 * Attribution effective d'une salle sur un créneau : plan publié de la faculté propriétaire
 * pour le semestre couvrant la date locale du début. `department_id` est le département
 * attributaire (salle attribuée, ou créneau partagé qui contient entièrement l'intervalle),
 * NULL si la salle est gardée par la faculté sur ce créneau. Aucune ligne : pas de plan publié.
 */
CREATE FUNCTION room_assignment_at(p_room uuid, p_start timestamptz, p_end timestamptz, p_tz text)
RETURNS TABLE (plan_id uuid, semester_id uuid, mode room_assignment_mode, department_id uuid)
LANGUAGE sql STABLE AS $$
  SELECT p.id, s.id, COALESCE(a.mode, 'faculty'::room_assignment_mode),
         CASE a.mode
           WHEN 'department' THEN a.department_id
           WHEN 'shared' THEN (
             SELECT sl.department_id FROM room_assignment_slots sl
              WHERE sl.assignment_id = a.id
                AND sl.weekday = extract(dow FROM p_start AT TIME ZONE p_tz)::int
                AND (p_start AT TIME ZONE p_tz)::date = (p_end AT TIME ZONE p_tz)::date
                AND sl.start_minute <= local_minute(p_start, p_tz)
                AND sl.end_minute >= local_minute(p_end, p_tz)
              LIMIT 1)
           ELSE NULL
         END
    FROM rooms r
    JOIN buildings b ON b.id = r.building_id
    JOIN semesters s ON (p_start AT TIME ZONE p_tz)::date BETWEEN s.starts_on AND s.ends_on
    JOIN room_assignment_plans p ON p.semester_id = s.id AND p.faculty_id = b.faculty_id AND p.status = 'published'
    LEFT JOIN room_assignments a ON a.plan_id = p.id AND a.room_id = r.id
   WHERE r.id = p_room
$$;

/** Départements ayant une attribution (salle entière ou créneau partagé) sur la salle à une date. */
CREATE FUNCTION room_departments_on(p_room uuid, p_day date) RETURNS uuid[] LANGUAGE sql STABLE AS $$
  SELECT COALESCE(array_agg(DISTINCT x.d), '{}')
    FROM (
      SELECT CASE WHEN a.mode = 'department' THEN a.department_id ELSE sl.department_id END AS d
        FROM rooms r
        JOIN buildings b ON b.id = r.building_id
        JOIN semesters s ON p_day BETWEEN s.starts_on AND s.ends_on
        JOIN room_assignment_plans p ON p.semester_id = s.id AND p.faculty_id = b.faculty_id AND p.status = 'published'
        JOIN room_assignments a ON a.plan_id = p.id AND a.room_id = r.id
        LEFT JOIN room_assignment_slots sl ON sl.assignment_id = a.id AND a.mode = 'shared'
       WHERE r.id = p_room
    ) x
   WHERE x.d IS NOT NULL
$$;

-- -----------------------------------------------------------------------------
-- Clients API : canal (EDT R2, manifestations R6, autre) et périmètre de facultés
-- -----------------------------------------------------------------------------
ALTER TABLE api_clients ADD COLUMN channel text NOT NULL DEFAULT 'other'
  CHECK (channel IN ('edt', 'events', 'other'));
-- Vide = toutes les facultés.
ALTER TABLE api_clients ADD COLUMN allowed_faculty_ids uuid[] NOT NULL DEFAULT '{}';
UPDATE api_clients SET channel = 'edt' WHERE code = 'R2';
UPDATE api_clients SET channel = 'events' WHERE code = 'R6';

-- -----------------------------------------------------------------------------
-- Réservations
-- -----------------------------------------------------------------------------
CREATE TYPE session_kind AS ENUM ('cm', 'td', 'tp', 'visio');
CREATE TYPE booking_usage AS ENUM ('unknown', 'used', 'not_used');

ALTER TABLE bookings
  -- RG-06 : usage de la séance (CM, TD, TP, visio) pour la compatibilité du type de salle.
  ADD COLUMN session_kind session_kind,
  -- RG-09/10/11 : séance de l'emploi du temps (R2), exemptée de validation et de délais.
  ADD COLUMN is_edt boolean NOT NULL DEFAULT false,
  -- RG-11 : usage déclaré par le réservant (hors EDT).
  ADD COLUMN usage_status booking_usage NOT NULL DEFAULT 'unknown',
  ADD COLUMN usage_declared_at timestamptz,
  ADD COLUMN usage_declared_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  -- Statut « déplacée » : réservation confirmée déplacée vers une autre salle (arbitrage, maintenance).
  ADD COLUMN moved_at timestamptz,
  ADD COLUMN moved_from_room_id uuid REFERENCES rooms(id) ON DELETE SET NULL,
  -- RG-10 : relance automatique du gestionnaire à 48 h.
  ADD COLUMN reminder_sent_at timestamptz,
  -- RG-04 : dérogation N2 utilisée pour une date fermée.
  ADD COLUMN calendar_derogation_id uuid REFERENCES calendar_derogations(id) ON DELETE SET NULL;
CREATE INDEX bookings_requested_idx ON bookings(created_at) WHERE status = 'requested';
CREATE INDEX bookings_edt_idx ON bookings(starts_at) WHERE is_edt;

-- -----------------------------------------------------------------------------
-- RG-11 : ouverture des appels R2 (une séance R2 est « utilisée » si son appel a été ouvert)
-- -----------------------------------------------------------------------------
CREATE TABLE r2_call_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id     uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  api_client_id  uuid REFERENCES api_clients(id) ON DELETE SET NULL,
  external_ref   text,
  opened_at      timestamptz NOT NULL,
  source         text NOT NULL DEFAULT 'api' CHECK (source IN ('api', 'file')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT r2_call_events_booking_uq UNIQUE (booking_id)
);

-- -----------------------------------------------------------------------------
-- RG-15 : inventaire du mobilier (numéro commun avec R7 MGx) et mouvements tracés
-- -----------------------------------------------------------------------------
CREATE TYPE asset_condition AS ENUM ('new', 'good', 'fair', 'poor', 'out_of_service');
CREATE TABLE inventory_assets (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_number  text NOT NULL UNIQUE CHECK (inventory_number ~ '^[A-Z0-9]+(-[A-Z0-9]+)+$'),
  designation       text NOT NULL CHECK (char_length(designation) BETWEEN 2 AND 160),
  category          text NOT NULL DEFAULT 'mobilier' CHECK (char_length(category) BETWEEN 2 AND 60),
  condition         asset_condition NOT NULL DEFAULT 'good',
  entry_date        date NOT NULL,
  room_id           uuid NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  unit_value        numeric(12, 2) CHECK (unit_value IS NULL OR unit_value >= 0),
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_assets_room_idx ON inventory_assets(room_id);
CREATE TRIGGER inventory_assets_updated_at BEFORE UPDATE ON inventory_assets FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE inventory_movements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id      uuid NOT NULL REFERENCES inventory_assets(id) ON DELETE CASCADE,
  -- NULL : entrée dans l'inventaire.
  from_room_id  uuid REFERENCES rooms(id) ON DELETE SET NULL,
  to_room_id    uuid NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  moved_at      timestamptz NOT NULL DEFAULT now(),
  moved_by_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  reason        text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 500),
  CONSTRAINT inventory_movements_rooms_chk CHECK (from_room_id IS DISTINCT FROM to_room_id)
);
CREATE INDEX inventory_movements_asset_idx ON inventory_movements(asset_id, moved_at);
CREATE INDEX inventory_movements_rooms_idx ON inventory_movements(to_room_id, from_room_id);

-- -----------------------------------------------------------------------------
-- Maintenance : échelle d'urgence V2 (urgent / important / normal), échéance (RG-12),
-- escalade (RG-13), récurrence, bien d'inventaire concerné, caractère bloquant, coût final.
--
-- L'ancienne échelle (low / medium / high / critical) reste utilisée pour le niveau de
-- risque des constats d'état des lieux : le type est renommé `risk_level`.
-- -----------------------------------------------------------------------------
ALTER TYPE maintenance_urgency RENAME TO risk_level;
CREATE TYPE maintenance_urgency AS ENUM ('urgent', 'important', 'normal');
ALTER TABLE maintenance_tickets ALTER COLUMN urgency DROP DEFAULT;
ALTER TABLE maintenance_tickets ALTER COLUMN urgency TYPE maintenance_urgency USING (
  CASE urgency::text WHEN 'critical' THEN 'urgent' WHEN 'high' THEN 'important' ELSE 'normal' END
)::maintenance_urgency;
ALTER TABLE maintenance_tickets ALTER COLUMN urgency SET DEFAULT 'normal';

ALTER TABLE maintenance_tickets
  ADD COLUMN due_at timestamptz,
  ADD COLUMN escalation_level smallint NOT NULL DEFAULT 0 CHECK (escalation_level BETWEEN 0 AND 2),
  ADD COLUMN escalated_at timestamptz,
  ADD COLUMN is_recurrent boolean NOT NULL DEFAULT false,
  ADD COLUMN is_blocking boolean NOT NULL DEFAULT false,
  ADD COLUMN final_cost numeric(12, 2) CHECK (final_cost IS NULL OR final_cost >= 0),
  ADD COLUMN inventory_asset_id uuid REFERENCES inventory_assets(id) ON DELETE SET NULL;
CREATE INDEX maintenance_tickets_due_idx ON maintenance_tickets(due_at) WHERE status IN ('reported', 'qualified', 'planned', 'in_progress');

/** RG-12 : délai d'intervention (heures) d'une urgence, réglable par le rectorat. */
CREATE FUNCTION maintenance_deadline_hours(u maintenance_urgency) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT (value ->> u::text)::numeric FROM rule_settings WHERE key = 'maintenance.deadline_hours'),
    CASE u WHEN 'urgent' THEN 24 WHEN 'important' THEN 72 ELSE 168 END)
$$;

/** Échéance calculée à la déclaration, recalculée si la qualification change l'urgence. */
CREATE FUNCTION maintenance_tickets_set_due() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.due_at IS NULL OR (TG_OP = 'UPDATE' AND NEW.urgency IS DISTINCT FROM OLD.urgency) THEN
    NEW.due_at := NEW.created_at + maintenance_deadline_hours(NEW.urgency) * interval '1 hour';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER maintenance_tickets_due BEFORE INSERT OR UPDATE OF urgency, due_at ON maintenance_tickets
  FOR EACH ROW EXECUTE FUNCTION maintenance_tickets_set_due();

UPDATE maintenance_tickets SET due_at = NULL;  -- déclenche le calcul pour les tickets existants
ALTER TABLE maintenance_tickets ALTER COLUMN due_at SET NOT NULL;

-- -----------------------------------------------------------------------------
-- RG-16 : motif et états avant / après dans le journal
-- -----------------------------------------------------------------------------
ALTER TABLE audit_logs
  ADD COLUMN reason text,
  ADD COLUMN before_state jsonb,
  ADD COLUMN after_state jsonb;

-- -----------------------------------------------------------------------------
-- N-02 : e-mails sortants (outbox) — insérés dans la transaction métier, envoyés après
-- validation : un échec SMTP ne peut jamais annuler la réservation ou le ticket.
-- -----------------------------------------------------------------------------
CREATE TABLE email_outbox (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  to_user_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  to_address   text NOT NULL,
  subject      text NOT NULL,
  body         text NOT NULL,
  event_type   text NOT NULL,
  dedupe_key   text NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts     integer NOT NULL DEFAULT 0,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz,
  CONSTRAINT email_outbox_dedupe_uq UNIQUE (to_address, dedupe_key)
);
CREATE INDEX email_outbox_pending_idx ON email_outbox(created_at) WHERE status = 'pending';

-- -----------------------------------------------------------------------------
-- W4 : séries R2 rattachées à un département et à un semestre, métadonnées du cours
-- -----------------------------------------------------------------------------
ALTER TABLE booking_series
  ADD COLUMN department_id uuid REFERENCES departments(id) ON DELETE RESTRICT,
  ADD COLUMN semester_id uuid REFERENCES semesters(id) ON DELETE RESTRICT,
  ADD COLUMN session_kind session_kind,
  ADD COLUMN course jsonb NOT NULL DEFAULT '{}'::jsonb;
-- Occurrence décalée sur la grille Ramadan du département (RG-04).
ALTER TABLE booking_series_occurrences ADD COLUMN adjustment text;

-- -----------------------------------------------------------------------------
-- RG-08 : rang de priorité en période d'examens (NULL = même rang que hors examens)
-- -----------------------------------------------------------------------------
ALTER TABLE priority_rules ADD COLUMN exam_period_priority smallint
  CHECK (exam_period_priority IS NULL OR exam_period_priority BETWEEN 1 AND 99);

-- >>> 007_v2_reference_data.sql
-- =============================================================================
-- R13 — 007 : données de référence V2.0 (idempotent, rejoué après une remise à zéro)
--
-- Valeurs par défaut du CDC V2.0, réglables ensuite par le rectorat :
--   * réglages chiffrés (délais, capacités, horaires, maintenance) ;
--   * équipement « visioconférence » ;
--   * règles de priorité : rangs hors examens / en période d'examens (RG-08),
--     soutenance et rattrapage, retrait des étudiants (RG-09), validation hors EDT.
-- =============================================================================

INSERT INTO rule_settings (key, value, description) VALUES
  ('booking.min_notice_hours', '24', 'RG-10 — préavis minimal (heures) des réservations hors EDT et R6'),
  ('booking.max_advance_days', '90', 'RG-10 — horizon maximal (jours) des réservations hors EDT et R6'),
  ('booking.approval_reminder_hours', '48', 'RG-10 — relance automatique du gestionnaire sans réponse (heures)'),
  ('rooms.exam_capacity_ratio', '0.5', 'RG-07 — capacité en examen par défaut (part de la capacité nominale)'),
  ('rooms.large_room_min_capacity', '80', 'RG-06 — capacité nominale minimale d''une « grande salle » acceptée pour un CM'),
  ('opening_hours.default', '{"weekdays": [0, 1, 2, 3, 4], "open": "07:30", "close": "18:30"}',
   'RG-05 — horaires d''ouverture par défaut des bâtiments (0 = dimanche)'),
  ('maintenance.deadline_hours', '{"urgent": 24, "important": 72, "normal": 168}',
   'RG-12 — délais d''intervention par urgence (heures)'),
  ('maintenance.recurrence', '{"count": 3, "windowDays": 30}',
   'RG-13 — nombre de pannes sur une fenêtre glissante déclenchant l''alerte « panne récurrente »')
ON CONFLICT (key) DO NOTHING;

INSERT INTO equipment (code, label, description) VALUES
  ('videoconference', 'Visioconférence', 'Caméra, micro et écran de visioconférence')
ON CONFLICT (code) DO NOTHING;

-- Nouveaux motifs (RE-01).
INSERT INTO priority_rules
  (booking_type, priority, exam_period_priority, label, description, requires_approval, can_trigger_arbitration,
   allowed_roles, max_duration_minutes, min_notice_minutes)
VALUES
  ('defense', 4, 4, 'Soutenances', 'Soutenances de mémoire et de thèse. Validées par le gestionnaire de la salle.',
   true, true, '{teacher,department_head,faculty_head,rectorate,lab_director,room_manager}', 300, 0),
  ('makeup', 6, 6, 'Rattrapages', 'Séances de rattrapage hors emploi du temps. Validées par le gestionnaire de la salle.',
   true, true, '{teacher,department_head,faculty_head,rectorate,room_manager}', 240, 0)
ON CONFLICT (booking_type) DO NOTHING;

-- RG-08 : hors examens — cours > examens > manifestations > soutenances > réunions > rattrapages > libre ;
-- en période d'examens — examens > cours > le reste. Seules les valeurs encore égales aux
-- anciennes valeurs par défaut sont modifiées (les réglages du rectorat sont conservés).
UPDATE priority_rules SET priority = 5 WHERE booking_type = 'meeting' AND priority = 4;
UPDATE priority_rules SET priority = 7 WHERE booking_type = 'free_use' AND priority = 5;
UPDATE priority_rules SET exam_period_priority = CASE booking_type
    WHEN 'exam' THEN 1 WHEN 'class' THEN 2 ELSE priority END
  WHERE exam_period_priority IS NULL;

-- RG-09 : les étudiants ne réservent pas ; le gestionnaire de salles (A3) réserve ;
-- toute réservation hors EDT est validée par le gestionnaire de la salle (RG-03).
UPDATE priority_rules SET allowed_roles = array_remove(allowed_roles, 'student'::user_role);
UPDATE priority_rules SET allowed_roles = array_append(allowed_roles, 'room_manager'::user_role)
  WHERE NOT ('room_manager'::user_role = ANY(allowed_roles));
UPDATE priority_rules SET allowed_roles = array_append(allowed_roles, 'maintenance_manager'::user_role)
  WHERE booking_type = 'meeting' AND NOT ('maintenance_manager'::user_role = ANY(allowed_roles));
UPDATE priority_rules SET allowed_roles = array_remove(allowed_roles, 'ats'::user_role)
  WHERE booking_type IN ('class', 'exam');
UPDATE priority_rules SET allowed_roles = array_append(allowed_roles, 'teacher'::user_role)
  WHERE booking_type = 'exam' AND NOT ('teacher'::user_role = ANY(allowed_roles));
UPDATE priority_rules SET requires_approval = true;
UPDATE priority_rules SET label = 'Manifestations', description = 'Conférences, journées scientifiques, manifestations R6.'
  WHERE booking_type = 'event' AND label = 'Événements';
-- RG-10 : le préavis de 24 h est un réglage global ; l'ancien préavis par type (60 min) est absorbé.
UPDATE priority_rules SET min_notice_minutes = 0 WHERE booking_type = 'event' AND min_notice_minutes = 60;

-- >>> 008_department_exchanges.sql
-- =============================================================================
-- R13 — 008 : échanges département / faculté
--
-- Canal officiel entre le chef de département (N1) et le doyen (N2) :
--   * le chef de département signale un point (ou confirme qu'il n'y en a pas) ;
--   * la faculté répond officiellement, la réponse reste lisible par le département.
--
-- `faculty_id` est figé à la soumission : le périmètre historique ne change pas si
-- le département est ultérieurement rattaché à une autre faculté.
-- =============================================================================

CREATE TYPE exchange_status AS ENUM ('pending', 'answered');

CREATE TABLE department_exchanges (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id    uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  faculty_id       uuid NOT NULL REFERENCES faculties(id) ON DELETE CASCADE,
  author_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  has_issue        boolean NOT NULL,
  description      text,
  response         text,
  status           exchange_status NOT NULL DEFAULT 'pending',
  submitted_at     timestamptz NOT NULL DEFAULT now(),
  responded_at     timestamptz,
  responded_by_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT department_exchanges_description_chk CHECK (
    (has_issue AND description IS NOT NULL AND length(btrim(description)) > 0)
    OR (NOT has_issue AND description IS NULL)
  ),
  -- `responded_by_id` is nullable once the responder account is deleted (FK SET NULL),
  -- but the answer itself must always exist with its timestamp.
  CONSTRAINT department_exchanges_response_chk CHECK (
    (status = 'pending' AND response IS NULL AND responded_at IS NULL AND responded_by_id IS NULL)
    OR (status = 'answered' AND response IS NOT NULL AND length(btrim(response)) > 0
        AND responded_at IS NOT NULL)
  )
);

CREATE INDEX department_exchanges_department_idx ON department_exchanges(department_id, submitted_at DESC);
CREATE INDEX department_exchanges_faculty_idx ON department_exchanges(faculty_id, submitted_at DESC);
