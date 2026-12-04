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
