# ECU Analyse

Application de bureau qui lit les journaux **ECU Talk** d’une Nissan Sunny N14 (moteur GA14DE, calculateur ECCS), trace les courbes, repère les anomalies avec des règles propres au GA14DE et rédige un rapport d’atelier. L’interprétation par IA est optionnelle : sans elle, rien ne quitte l’ordinateur.

![Écran d’analyse d’un fichier](docs/img/analyse.webp)

**Documentation complète :** ouvrez [`docs/index.html`](docs/index.html) dans un navigateur. Elle fonctionne hors ligne et couvre le guide d’utilisation et la référence technique.

## Fonctionnalités

- **Import** de fichiers CSV ou de dossiers entiers, avec la date lue dans le nom du fichier (`ecutalk342026_3.csv` → 03/04/2026, segment 3).
- **Courbes synchronisées** : régime, vitesse, eau, tension, sonde O2 et 11 autres mesures, plus 11 signaux tout-ou-rien, avec zoom et curseur commun.
- **11 règles GA14DE** : ralenti, surchauffe, ventilateur, charge, démarrage, sonde O2, A/F Alpha, débitmètre, contact de ralenti. Tous les seuils se règlent dans l’app.
- **Sessions** : les fichiers d’un même trajet sont mis bout à bout et comparés.
- **Rapport d’atelier** pour un fichier, une session ou un lot, exporté en Markdown, HTML, PDF ou CSV d’événements.
- **IA au choix** : Mammouth AI, Anthropic, OpenAI, Google Gemini ou un service compatible OpenAI. Seul un dossier compact, modifiable avant l’envoi, est transmis.
- **Données locales** : bibliothèque SQLite, clés API dans le trousseau du système.

## Démarrage rapide

Prérequis : [TinyJS](https://tinyjs.app) 0.73.0 ou plus récent. `curl` est recommandé pour l’IA (présent par défaut sur Linux et macOS). Node.js sert uniquement aux tests.

```bash
cd ecu_analyse
tinyjs dev      # fenêtre de développement, rechargée à chaque modification
tinyjs build    # application dans dist/
npm test        # tests du moteur sur les journaux d’exemple
```

Aucune dépendance npm n’est nécessaire.

## Arborescence

```text
ecu_analyse/
├── tinyjs.json          Identité de l’app, version, extensions ouvertes
├── src/
│   ├── backend/         txiki.js : fichiers, SQLite, trousseau, appels IA
│   ├── frontend/        Page de l’app : écrans, courbes, styles
│   └── shared/          Fonctions pures : lecture CSV, statistiques, règles, rapport
├── tests/               Tests Node du moteur
├── ecutalk/             Neuf journaux d’exemple utilisés par les tests
├── assets/              Icône de l’application
├── types/               Types TinyJS pour l’éditeur
└── docs/                Documentation HTML et captures
```

Le code de `src/shared/` n’a accès ni au disque ni au réseau : la page et les tests l’importent tel quel. Le détail est dans la section [Architecture](docs/index.html#architecture) de la documentation.

## Tests

`npm test` lance `tests/engine.test.mjs` sur les neuf journaux de `ecutalk/` (57 871 lignes) : lecture de l’horloge, dates tirées du nom de fichier, passage de minuit, statistiques et alertes attendues par fichier, découpage en sessions et décimation des courbes. La sortie se termine par `tous les tests passent`.

## Données

La bibliothèque (`bibliotheque.sqlite`) et les réglages (`store.json`) sont dans le dossier de données de l’application, par exemple `~/.local/share/com.moatrax.ecu-analyse/` sous Linux. Les clés API sont rangées dans le trousseau du système, jamais en clair.

## Avertissement

Les seuils par défaut sont des points de départ à valider avec le manuel d’atelier. Le rapport sépare les faits mesurés des hypothèses ; il ne remplace pas un diagnostic sur le véhicule.
