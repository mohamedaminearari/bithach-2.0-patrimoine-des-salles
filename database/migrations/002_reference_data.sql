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
