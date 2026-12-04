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
