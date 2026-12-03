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
