# Audit V2.0 — état de départ (avant mise à niveau)

Audit réalisé le 2026-12-04 sur la branche `main` (commit `44498dd`), **avant toute modification**, en
comparant le code réel (API, schéma SQL, seeds, tests, interface) au cahier des charges
*CDC Hackathon R13 V2.0*. Ligne de base mesurée : 85 tests d'intégration verts, `typecheck` et `lint`
sans erreur.

Statuts : **IMPLEMENTED** (complet et vérifié), **PARTIAL** (existe, critère d'acceptation incomplet),
**MISSING**, **INCORRECT** (contredit V2.0), **UNVERIFIED** (pas de preuve / pas de test).

L'état final après mise à niveau, avec les preuves (fichiers, tests), est dans
[`v2-traceability.md`](v2-traceability.md).

## Règles métier RG-01 → RG-16

| ID | Attendu V2.0 | Existant (emplacement) | Statut | Écart exact | Correctif minimal prévu | Tests requis |
|---|---|---|---|---|---|---|
| RG-01 | Chaque salle appartient à une faculté (8) ou au rectorat (salles centrales) | `buildings.faculty_id` nullable ; seed : 1 seule faculté, aucune salle centrale | PARTIAL | Pas de propriétaire explicite exposé, pas de salles centrales ni de 8 facultés | Propriétaire dérivé (faculté / rectorat) exposé dans les DTO ; bâtiment rectorat + 2 salles centrales ; 8 facultés au seed | Fiche salle expose le propriétaire ; salle centrale gérée par N3 |
| RG-02 | Attribution par semestre par N2, amphi partagé par créneaux hebdo, salle non attribuée gérée par la faculté, R2 limité aux salles du département | `rooms.department_id` statique | MISSING | Aucune notion de semestre, de plan d'attribution, de créneau partagé, de publication | Tables `semesters`, `room_assignment_plans`, `room_assignments`, `room_assignment_slots` + fonctions SQL d'attribution effective | Copie, édition, partage, publication, portée R2 |
| RG-03 | Gestionnaire : chef du dpt attributaire / gestionnaire de salles faculté / rectorat | `canManageRoom` par rôle (ATS par bâtiment, chef par `department_id`, labo…) | INCORRECT | Pas de rôle « gestionnaire de salles », l'ATS et le directeur de labo valident, pas de dépendance au semestre | Rôle `room_manager`, gestionnaire calculé à la date de la réservation | Matrice de validation |
| RG-04 | Jours fériés/vacances refusés sauf dérogation N2 ; séries R2 sautent fériés/vacances ; grille Ramadan pour l'EDT | Aucun calendrier ; `excludeDates` manuel dans les séries | MISSING | Pas de calendrier universitaire, pas de dérogation, pas de Ramadan | Tables `calendar_periods`, `calendar_derogations`, `department_timetable_slots` ; import du fichier calendrier | Refus jour férié, dérogation, saut des séries, décalage Ramadan |
| RG-05 | Par bâtiment, dim–jeu 07:30–18:30, ven/sam fermés ; hors ouverture refusé | Variables d'env. `OPENING_HOUR=8`, `CLOSING_HOUR=19`, `CLOSED_WEEKDAYS=5` utilisées pour alternatives/statistiques/séries R2 uniquement | INCORRECT | Mauvaises valeurs, samedi ouvert, pas par bâtiment, réservation unitaire non contrôlée | Table `building_opening_hours` + défaut réglable ; contrôle bloquant dans le moteur | Refus vendredi, avant 07:30, après 18:30 |
| RG-06 | Chevauchement, maintenance, capacité, type compatible (CM/TD/TP/visio) | Chevauchement (exclusion GiST + verrou), blocage maintenance, capacité max, équipements | PARTIAL | Pas de compatibilité de type d'usage, pas de contrôle calendrier/ouverture | `sessionKind` (cm/td/tp/visio) + matrice de compatibilité | Refus type incompatible |
| RG-07 | Capacités nominale, maximale, examen (50 % par défaut, réglable par salle) ; EMD → capacité examen | `capacity`, `max_capacity` | PARTIAL | Pas de capacité examen | `rooms.exam_capacity` (NULL ⇒ ratio réglable) ; examens contrôlés sur la capacité examen | EMD > capacité examen refusé |
| RG-08 | Hors examens : cours > examens > manifestations > soutenances > réunions ; en période d'examens : examens > cours > reste ; arbitrage par le gestionnaire (N2 entre deux départements) | `priority_rules` (1 rang), arbitrage existant | PARTIAL | Pas de rang en période d'examens, pas de types soutenance/rattrapage, arbitre = chef/doyen/rectorat sans gestionnaire de salles | Colonne `exam_period_priority`, types `defense`/`makeup`, arbitre = gestionnaire RG-03 ou N2 si inter-départements | Inversion en période d'examens, arbitrage |
| RG-09 | Enseignants, chefs, directeurs de labo, R6, faculté, rectorat ; **pas les étudiants** ; toute réservation hors EDT validée par le gestionnaire | Étudiants autorisés pour `event`/`free_use` ; validation seulement pour `event`/`free_use` | INCORRECT | Les étudiants peuvent réserver ; cours/réunions confirmés sans validation | Retrait des étudiants ; validation obligatoire hors EDT (sauf si le demandeur est lui-même gestionnaire) | Étudiant 403 ; réunion enseignant ⇒ `requested` |
| RG-10 | ≥ 24 h, ≤ 90 j (hors EDT et R6) ; relance auto à 48 h | `min_notice_minutes` par type (0 ou 60 min) | PARTIAL | Pas de 24 h/90 j, pas de relance 48 h | Réglages `booking_min_notice_hours`/`booking_max_advance_days` ; job de relance | 23 h refusé, 91 j refusé, relance à 48 h (horloge) |
| RG-11 | Aucune libération auto ; séance R2 utilisée ssi appel ouvert ; réservation hors EDT déclarée utilisée/non ; taux réel vs réservé | Check-in QR/manuel, analytics « usage constaté » | PARTIAL | Pas d'appels R2, pas de déclaration d'usage | Table `r2_call_events`, API d'appels R2, `bookings.usage_status` + déclaration | Séance R2 sans appel = non utilisée |
| RG-12 | Délais : urgent 24 h, important 72 h, normal 7 j | Urgences `low/medium/high/critical`, pas d'échéance | MISSING | Pas d'échéance, mauvaise échelle | Enum `urgent/important/normal`, `due_at` calculé (réglable) | Échéance calculée |
| RG-13 | Délai dépassé → responsable maintenance ; doublé → SG faculté ; 3 pannes/30 j → alerte | Escalade « non qualifié depuis 4 h » | INCORRECT | Ni niveaux d'escalade, ni récurrence | `escalation_level`, job d'escalade (horloge de démo), détection de récurrence | Escalades 1 et 2, 3e panne |
| RG-14 | Intervention bloquante ⇒ salle indisponible ; réservations (y compris EDT) signalées avec alternatives | Blocage + signalement + alternatives au demandeur | PARTIAL | Chef de département non notifié pour les séances touchées | Notification au chef de département | Notifications RG-14 |
| RG-15 | N° d'inventaire (commun R7 MGx), local, déplacement tracé | Aucun inventaire de mobilier | MISSING | — | Tables `inventory_assets`, `inventory_movements` + API | Déplacement visible avec historique |
| RG-16 | Attribution, validation, arbitrage, statut de ticket, mouvement d'inventaire horodatés avec auteur et motif | `audit_logs` (action, détails) ; validation/arbitrage/maintenance partiellement | PARTIAL | Pas de colonnes avant/après/motif, pas d'audit des transitions de ticket « qualification/annulation », pas d'attribution/inventaire | Colonnes `reason`, `before_state`, `after_state` ; audit systématique | Entrées d'audit par action |

## Modules M1 → M9

| ID | Attendu | Existant | Statut | Écart | Correctif | Tests |
|---|---|---|---|---|---|---|
| SA-01 | Arborescence université → faculté/rectorat → bâtiment → étage → local ; fiche bâtiment (surface, année, état, horaires) | `/property/tree` université → campus → bâtiment → niveau → salle | PARTIAL | Niveau « faculté/rectorat » absent, pas d'horaires | Arborescence par propriétaire + horaires d'ouverture | Arbre et propriétaire |
| SA-02 | Fiche salle : type (amphi/TD/TP/labo/réunion/visio), capacités nominale/max/examen, équipements (VP, TBI, clim, PMR, réseau, visio), statut ; écriture gestionnaire, lecture tous | Pas de labo, pas de visio en équipement, pas de capacité examen ; écriture ATS/chef/labo | PARTIAL | Types/équipements/capacité manquants, rôles d'écriture incorrects | Type `laboratory`, équipement `videoconference`, `exam_capacity`, écriture gestionnaire de salles / N2 / N3 | CRUD par rôle |
| SA-03 | Inventaire du mobilier par local, déplacements tracés | — | MISSING | — | Module `inventory` | Déplacement + historique |
| SA-04 | Recherche multicritère (type, capacité normale/examen, équipements, bâtiment, créneau libre) < 300 ms | `/rooms` (type, capacité, équipements, bâtiment, créneau) | PARTIAL | Pas de capacité examen ; perf non mesurée | Filtre `minExamCapacity` ; test de performance | < 300 ms sur le jeu de démo |
| AT-01..04 | Écran d'attribution, partage d'amphi, copie modifiable, validation/publication notifiée et tracée | — | MISSING | — | Module `assignments` + écran | W1 complet |
| RE-01 | Demande (salle, date, début, fin, motif, effectif, équipements) ; étudiant refusé | Formulaire + API ; étudiant autorisé pour certains types | INCORRECT | Étudiant peut réserver | Interdiction serveur | 403 étudiant |
| RE-02 | Contrôles bloquants (chevauchement, maintenance, capacité, type, fériés/vacances, ouverture, délais) ; aucun chevauchement même concurrent ; message nommant la règle | Chevauchement/maintenance/capacité ; contrainte d'exclusion | PARTIAL | Type, calendrier, ouverture, délais manquants ; règle non nommée | Contrôles + champ `rule` (RG-xx) dans l'erreur | Un test par règle + concurrence |
| RE-03 | ≥ 3 alternatives, en priorité dans les salles accessibles au demandeur ; un clic applique | Alternatives (autre salle / autre créneau) + bouton | PARTIAL | Pas de priorité « salles accessibles », alternatives non filtrées par règles (ouverture/calendrier/type) | Classement par portée du demandeur + filtrage RG | ≥ 3 alternatives valides |
| RE-04 | Examen sur créneau de réunion ⇒ arbitrage, demandeur déplacé notifié | Implémenté | PARTIAL | Arbitre gestionnaire de salles absent, priorité période d'examens absente | Voir RG-08 | Arbitrage examen/réunion |
| RE-05 | Validation gestionnaire, relance 48 h ; statuts demandée/confirmée/refusée/annulée (déplacée) | Validation par « managers » ; pas de relance | PARTIAL | Voir RG-03/RG-10 | Job de relance + statut « déplacée » | Relance |
| RE-06 | Annulation ⇒ créneau libre immédiatement | Implémenté | IMPLEMENTED | — | — | Test existant |
| CA-01 | Vues jour/semaine/mois ; filtres salle, bâtiment, département attributaire | Vues + filtres salle/bâtiment | PARTIAL | Filtre département attributaire absent | Filtre `departmentId` (attribution) | Filtre |
| CA-02 | Temps réel (deux navigateurs) | Socket.IO | IMPLEMENTED | — | — | Test existant |
| CA-03 | Code couleur par usage et statut, légende | Couleurs par type | UNVERIFIED | Légende à vérifier | Légende visible | Revue UI |
| CA-04 | Taux réservé et taux réel par salle ; séance R2 sans appel = non utilisée | Analytics mensuelles (check-in QR) | PARTIAL | Définition « réel » non conforme RG-11 | Moteur d'occupation commun | Séance sans appel |
| MA-01 | Panne : local, équipement ou bien, description, photos, urgence ; n° ticket, accusé, échéance | Tout sauf bien d'inventaire et échéance | PARTIAL | Bien, échéance, urgences V2 | Voir RG-12/RG-15 | Échéance |
| MA-02 | Qualification/planification par le responsable maintenance (date, agent/prestataire, devis, bloquant) ; déclarant notifié | Par « managers » (ATS, chef, labo…) | INCORRECT | Pas de rôle responsable maintenance | Rôle `maintenance_manager` | Matrice maintenance |
| MA-03 | Statut, %, réception, clôture ; timeline visible du déclarant | Implémenté (événements) | PARTIAL | Timeline W3 à étapes non affichée | Timeline | — |
| MA-04 | Escalade auto au dépassement puis au double (horloge avancée) | — | MISSING | — | Job + horloge de démo | Escalades |
| MA-05 | 3e déclaration en 30 j ⇒ alerte | — | MISSING | — | Récurrence | 3e panne |
| MA-06 | Indisponibilité pendant intervention bloquante + signalement aux titulaires (alternatives) | Implémenté (demandeurs) | PARTIAL | Chef de département non notifié | Voir RG-14 | — |
| MA-07 | Historique et coûts cumulés par local, visibles sur la fiche salle | Historique des tickets par salle ; coûts par bâtiment | PARTIAL | Coût final par ticket et cumul par salle absents | `final_cost` + cumul | Cumul |
| AP-01 | Salles attribuées à un département/entité pour un semestre (types, capacités, équipements) — OpenAPI | — | MISSING | — | `GET /external/rooms` | Portée |
| AP-02 | Disponibilité : libre/occupée/maintenance/fermée/férié + règle | `POST /availability/check` (BOOKED, MAINTENANCE_BLOCK…) | PARTIAL | Pas de fermé/férié, pas de règle | Champ `status` + `rule` | Chaque statut |
| AP-03 | Réservation/annulation R2 (séances, EMD, séries) et R6 ; idempotence ; série ⇒ liste des conflits | Création + séries + idempotence ; pas d'annulation externe | PARTIAL | Annulation externe absente ; séries sans portée département/fériés | Voir W4 | W4 complet |
| N-01 | Notifications in-app par profil, non-lus, exactement les événements du tableau | Centre + compteur ; types non alignés | PARTIAL | Destinataires non conformes au tableau (ex. arbitrage, attribution, escalades) | Routage par événement | Matrice N-01 |
| N-02 | E-mail escalades et pannes récurrentes via SMTP de test | — | MISSING | — | Outbox + SMTP (Mailpit) | Test SMTP |
| D-01..05 | Fiche salle PDF ; plan d'occupation hebdo ; inventaire PDF/CSV ; rapport mensuel PDF/CSV ; tableau d'attribution | CSV côté client (rapports) | MISSING | Pas de PDF, pas d'inventaire, pas d'attribution | Module `exports` (PDF/CSV serveur) | Contenu/format |
| TB-01..04 | Tableaux de bord N1, maintenance, N2, N3, cohérents entre eux et avec R2 | Tableau de bord générique | MISSING | — | Module `dashboards` sur moteur d'occupation commun | Réconciliation |

## Workflows

| ID | Statut | Écart |
|---|---|---|
| W1 | MISSING | Pas d'attribution semestrielle |
| W2 | PARTIAL | Contrôles RG-04/05/06/10 absents, validation non systématique, pas de déclaration d'usage, pas de timeline |
| W3 | PARTIAL | Échéance, escalades, récurrence, responsable vs agent, timeline |
| W4 | PARTIAL | Série R2 existante (idempotence, conflits, résolution) mais sans portée département/attribution, sans saut des fériés/vacances, sans Ramadan, sans capacité examen, réponse sans ventilation réservées/sautées/conflits |

## RBAC

| Point V2.0 | Statut | Écart |
|---|---|---|
| A1 ne réserve pas | INCORRECT | `event`/`free_use` ouverts aux étudiants |
| A3 gestionnaire de salles / responsable maintenance / agent distincts | INCORRECT | Un seul rôle `ats` |
| N1 valide et voit l'occupation de **ses** salles attribuées | PARTIAL | Portée statique `rooms.department_id` |
| N2 attribue et arbitre entre départements | PARTIAL | Pas d'attribution |
| N4 réserve (labo, R6) mais ne valide pas et ne gère pas la maintenance | INCORRECT | N4 valide et gère la maintenance |
| Tableaux de bord : A3 ◎, N1/N2/N3 ✓, A1/A2/N4 ✗ | MISSING | — |
| Pas d'escalade de périmètre par changement d'identifiant | PARTIAL | Contrôles de portée présents mais à revoir avec l'attribution |

## Exigences non fonctionnelles

| Thème | Statut | Écart |
|---|---|---|
| Aucune double réservation (concurrence) | IMPLEMENTED | Exclusion GiST + verrou de salle + test concurrent |
| Auth, RBAC serveur, journal | PARTIAL | Voir RBAC / RG-16 |
| Premier affichage < 1,5 s, recherche < 300 ms | UNVERIFIED | Aucune mesure |
| Déclaration de panne avec photo dès 360 px | UNVERIFIED | À vérifier |
| Français | IMPLEMENTED | — |
| Clavier, contrastes, PMR critère de recherche | PARTIAL | PMR = équipement `wheelchair_access` filtrable ; accessibilité clavier non vérifiée |
| API REST OpenAPI versionnée idempotente | PARTIAL | Contrat V2 (attribution, annulation, appels, séries enrichies) absent |

## Données du kit

Aucun fichier du kit officiel n'est présent dans le dépôt ni sur le poste. Le seed actuel : 1 faculté,
4 départements, 3 bâtiments, 40 salles, 150 réservations, 10 tickets — sans calendrier, sans inventaire,
sans fichier d'appels R2, sans attribution du semestre précédent, sans salles centrales.
