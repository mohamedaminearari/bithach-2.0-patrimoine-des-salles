# Scénario de démonstration

Durée : ~12 minutes. Prérequis : `docker compose up --build` (ou `npm run dev` + `npm run db:reset`).
Mot de passe de tous les comptes : **`Demo-2026!`** — la page de connexion propose un remplissage en
un clic de chaque compte de démonstration.

Conseil : ouvrir **deux navigateurs** (ou une fenêtre normale + une fenêtre privée) côte à côte :
**A** pour les actions, **B** sur le calendrier.

| # | Étape | Compte / navigateur | Où | Résultat attendu |
|---|---|---|---|---|
| 1 | Rechercher une salle de 40 places avec vidéoprojecteur | Enseignant (A) | *Annuaire des salles* : capacité minimale `40`, équipement *Vidéoprojecteur*, cocher *Vérifier la disponibilité* et choisir un créneau futur | Liste filtrée, état *Libre / Occupée* par salle |
| 2 | Réserver la salle (ex. B-101) | Enseignant (A) | bouton *Réserver* → intitulé, type *Cours réguliers*, *Confirmer la réservation* | « Réservation confirmée » |
| 7–8 | Voir la réservation apparaître ailleurs | Étudiante (B) | *Calendrier d’occupation*, bâtiment *Bloc B*, semaine du créneau | Pendant l’étape 2, le créneau apparaît **sans rafraîchir** (surbrillance) |
| 3–4 | Tenter la même salle au même créneau | Étudiante (B) | *Réserver une salle* (ou cliquer le créneau dans le calendrier), dérouler « salles occupées », choisir B-101, envoyer | Erreur *Ce créneau est déjà occupé* avec la réservation en place et **au moins 3 alternatives** (autres salles, autres créneaux) réservables en un clic |
| 5 | Réunion puis examen sur le même créneau | Enseignant (A) réserve une *Réunion* ; Doyen (A) demande un *Examen* sur la même salle et le même créneau (via la liste « salles occupées ») | *Réserver une salle* | La réunion est confirmée ; l’examen obtient « **Arbitrage de priorité requis** » — la réunion **n’est pas écrasée** |
| 6 | Notifications et arbitrage | Enseignant : cloche de notification (« Votre réservation fait l’objet d’un arbitrage ») ; Doyen ou Rectorat : *Arbitrages* | carte de conflit : *Accorder la priorité* + *Reloger automatiquement* + motivation → *Rendre l’arbitrage* | Examen confirmé, réunion déplacée vers une salle équivalente (ou annulée avec alternatives), tous notifiés, entrée dans le *Journal d’audit* |
| 9 | Signaler une panne de climatisation avec photo | Étudiante (téléphone ~360 px possible) | *Maintenance → Signaler une panne* : bâtiment, salle (ex. B-101 ou B-302), catégorie *Climatisation*, urgence *Élevée*, **photo** (appareil photo sur mobile) | Ticket `MT-AAAA-NNNNN` créé, agents ATS notifiés |
| 10 | Planifier l’intervention | Agent ATS | *Maintenance* → ticket → *Planifier l’intervention* (créneau couvrant une réservation existante, *Bloquer la salle* coché) | Ticket *Planifié* |
| 11 | Salle indisponible pendant les travaux | n’importe quel compte | tenter une réservation dans la période | `ROOM_BLOCKED` + alternatives ; le calendrier montre la bande hachurée *Maintenance* |
| 12–13 | Réservations impactées et alternatives | Agent ATS (fiche ticket) ou demandeur (fiche réservation) | section *Réservations impactées* | Chaque réservation chevauchante est signalée avec des salles de remplacement ; *Reloger* la déplace |
| 14 | Suivi et réception | Agent ATS | *Démarrer les travaux* (salle → *En maintenance*), curseur d’avancement, *Marquer terminé*, *Réceptionner les travaux* | Chronologie complète, déclarante notifiée à chaque étape |
| 15 | Salle de nouveau disponible | n’importe quel compte | fiche salle / annuaire | Statut *Disponible*, blocage levé, calendrier mis à jour en direct |
| 16 | Client R2 simulé | terminal | `npm run demo:r2` (ou `curl` de [api.md](api.md)) | Liste des salles libres, vérification groupée, création idempotente, conflit avec alternatives |

## Données déjà présentes (seed)

- 2 salles en maintenance (A-AMPHI5 sonorisation, B-104 infiltration) avec travaux en cours ;
- 2 interventions planifiées (B-301 climatisation, C-INFO2 postes informatiques) avec réservations
  impactées et notifications associées ;
- 1 arbitrage en attente (séance de rattrapage vs atelier du club informatique en C-011) visible par la
  cheffe de département Informatique, le doyen et le rectorat ;
- demandes en attente de validation (événements, utilisation libre) dans *Gestion des demandes* ;
- 36 séances importées « via l’API R2 ».

## Comptes utiles

| Rôle | E-mail |
|---|---|
| Étudiante | `etudiant@univ-r13.test` |
| Enseignant | `enseignant@univ-r13.test` |
| Agent ATS | `ats@univ-r13.test` |
| Cheffe de département | `chef.departement@univ-r13.test` |
| Doyen | `doyen@univ-r13.test` |
| Rectorat | `rectorat@univ-r13.test` |
| Directeur de laboratoire | `directeur.labo@univ-r13.test` |

## Réinitialiser entre deux démonstrations

```bash
npm run db:reset                 # hors conteneur
docker compose down -v && docker compose up --build   # conteneurs : repart d'une base vide
```
