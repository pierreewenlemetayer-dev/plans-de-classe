# Plans de classe

Vos plans de classe en quelques clics.

**Gratuit · Hors connexion · Sans inscription**

Application de bureau pour les enseignants, en développement. Tauri 2, Svelte, TypeScript, Rust et SQLite. Toutes les données pédagogiques restent locales. Aucun compte, serveur ou télémétrie.

## Version 0.8.0 — Moteur de placement, version de développement

Version de test : accueil, thème clair/sombre mémorisé, création et renommage de 20 classes au maximum, liste des élèves, saisie manuelle ou import CSV/TSV avec prévisualisation, tri et recherche, sexe, placement, bavardage et placement seul, retrait et réintégration. Groupes avec appartenance multiple et sans duplication des fiches ; fiches individuelles et relations réciproques, avec avertissement de contradiction. La base SQLite est migrée avec sauvegarde préalable ; chaque modification actualise la sauvegarde du jour (sept copies quotidiennes maximum).

Les paramètres permettent de consulter les copies quotidiennes et les copies de sécurité, créer un fichier portable .plcbackup, examiner une sauvegarde avant de la restaurer et confirmer le remplacement intégral. Chaque restauration exige une copie de sécurité préalable. Les sauvegardes de schémas antérieurs reconnus sont migrées dans une copie en mémoire sans modifier le fichier sélectionné. Les fichiers ne sont pas chiffrés. L'import vérifie la signature de l'application (quand disponible), la structure, les contraintes d'intégrité et les références ; limite provisoire de 256 Mio par fichier. Les exports n'écrasent jamais un fichier existant.

La restauration d’urgence, si la base active empêche le démarrage, et la gestion des plans (écran de génération, édition, historique et impression) ne sont pas encore réalisées. Ne pas saisir de données réelles tant que l'application et la gestion complète du cycle des données n'ont pas été validées.

- [Cahier des charges](docs/cahier-des-charges.md)
- [Compilations macOS](../../actions) : les installateurs de test sont dans les artefacts des exécutions réussies.
- [Licence GPL v3](LICENSE)

## Développement

Prérequis : Node.js 22, Rust stable et les [dépendances de Tauri 2](https://v2.tauri.app/start/prerequisites/). Depuis la racine :

```sh
npm ci
npm run icons
npm run check
npm test
npm run build
npx playwright install chromium
npm run test:ui
cargo test --manifest-path tests/storage/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri dev
```

Les tests Playwright utilisent uniquement des noms fictifs et une interface de stockage simulée. Les tests Rust exécutent les modules SQLite réels, indépendamment de l’interface.

Sous macOS : `npm run tauri build -- --bundles dmg`. Les installateurs de test sont signés ad hoc, non notariés par Apple. Aucune signature payante. Le logiciel n'est pas encore validé sur les systèmes cibles.

### Cycle de vie des élèves et des classes

Depuis la fiche individuelle, transfert vers une autre classe sans changer l’identité, les caractéristiques ou le statut de retrait. Les anciennes appartenances aux groupes et les relations sont retirées. La suppression définitive d’un élève ou d’une classe exige une confirmation explicite ; elle élimine les données et références, purge toutes les copies internes anciennes avant validation et actualise la sauvegarde du jour. Les exports externes et les sauvegardes du système ne sont pas touchés ; il ne s’agit pas d’un effacement physique garanti. La base est verrouillée contre une seconde instance du logiciel à partir de cette version.

### Éditeur de salles

Salles indépendantes des classes, création libre ou à partir de rangées, U et îlots ; déplacement magnétique, rotation, sélection multiple et duplication de mobilier, places bloquées et zones de placement modifiables. Sauvegarde automatique après chaque action terminée. Les identifiants de mobilier restent stables. La détection automatique des zones et la géométrie des voisinages restent à affiner sur des salles réelles ; le moteur de placement est désormais développé, mais pas encore relié à cet écran.

### Géométrie et annulation

Les zones automatiques correspondent désormais aux deux premières bandes de places (tolérance d’une case), avec correction manuelle. Le voisinage symétrique différencie même table, immédiat (écarts par axe ≤5 et distance ≤6,5), plus distant (≤7,5) et suffisant au-delà. Les seuils restent à confronter à des salles réelles. Deux tables individuelles jointives, alignées et orientées de même façon forment un binôme uniquement si le rapprochement est non ambigu. Le panneau de place permet de visualiser son voisinage. Annulation/rétablissement des 50 dernières modifications géométriques par salle durant la session, y compris suppression de mobilier ; les identifiants restaurés ne peuvent pas être réattribués à un autre mobilier. La restauration d’une sauvegarde efface cet historique de session.

### Moteur de placement

Moteur TypeScript autonome, capable d’analyser et de générer un plan à partir de la salle, des élèves actifs, des critères et des verrous. Le calcul peut fonctionner dans un Web Worker annulable. L’interface de génération et l’enregistrement des plans ne sont pas encore disponibles. Voir [le fonctionnement et les limites du moteur](docs/moteur-placement.md).
