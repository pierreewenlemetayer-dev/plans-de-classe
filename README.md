# Plans de classe

Vos plans de classe en quelques clics.

**Gratuit · Hors connexion · Sans inscription**

Application de bureau pour les enseignants, en développement. Tauri 2, Svelte, TypeScript, Rust et SQLite. Toutes les données pédagogiques restent locales. Aucun compte, serveur ou télémétrie.

## Version 0.2.0 — Mes classes

Version de test : accueil, thème clair/sombre mémorisé, création et renommage de 20 classes au maximum, liste des élèves, saisie manuelle ou import CSV/TSV avec prévisualisation, tri et recherche, sexe, placement, bavardage et placement seul, retrait et réintégration. La base SQLite est migrée avec sauvegarde préalable ; chaque modification actualise la sauvegarde du jour (sept copies quotidiennes maximum).

Les groupes, relations, transferts, fiches individuelles, suppression définitive, restauration des sauvegardes, salles et plans ne sont pas encore réalisés. Ne pas saisir de données réelles tant que l'application et la gestion complète du cycle des données n'ont pas été validées.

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
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri dev
```

Sous macOS : `npm run tauri build -- --bundles dmg`. Les installateurs de test sont signés ad hoc, non notariés par Apple. Aucune signature payante. Le logiciel n'est pas encore validé sur les systèmes cibles.
