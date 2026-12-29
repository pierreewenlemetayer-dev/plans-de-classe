# Plans de classe

Vos plans de classe en quelques clics.

**Gratuit · Hors connexion · Sans inscription**

Application de bureau pour les enseignants, en développement. Tauri 2, Svelte, TypeScript, Rust et SQLite. Toutes les données pédagogiques restent locales. Aucun compte, serveur ou télémétrie.

## Version 0.1.0 — fondations

Cette version de test propose l'accueil, la navigation, le thème clair/sombre et la mémorisation de ce réglage dans SQLite, avec rotation de sept sauvegardes quotidiennes. Les trois rubriques sont prévues pour les versions suivantes : elles ne permettent pas encore de créer des classes, des salles ou des plans. Ne pas saisir de données réelles tant que l'application n'a pas été validée.

- [Cahier des charges](docs/cahier-des-charges.md)
- [Compilations macOS](../../actions) : les installateurs de test sont dans les artefacts des exécutions réussies.
- [Licence GPL v3](LICENSE)

## Développement

Prérequis : Node.js 22, Rust stable et les [dépendances de Tauri 2](https://v2.tauri.app/start/prerequisites/). Depuis la racine :

```sh
npm ci
npm run icons
npm run check
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri dev
```

Sous macOS : `npm run tauri build -- --bundles dmg`. Les installateurs de test sont signés ad hoc, non notariés par Apple. Aucune signature payante. Le logiciel n'est pas encore validé sur les systèmes cibles.
