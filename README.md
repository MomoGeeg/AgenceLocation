# Régie · Holding Group

Application de gestion locative en français. Elle couvre les bailleurs, biens, locataires, baux, paiements et quittances au format imprimable.

## Déploiement sur Vercel

1. Importez le dépôt GitHub dans Vercel. Le preset **Other** et le dossier public sont définis dans `vercel.json`.
2. Depuis le Marketplace, connectez une base Redis dédiée à l’environnement Production. Régie accepte `REDIS_URL` ainsi que les variables REST d’Upstash `KV_REST_API_URL` et `KV_REST_API_TOKEN` ou `UPSTASH_REDIS_REST_URL` et `UPSTASH_REDIS_REST_TOKEN`. Si les deux modes sont configurés, Régie utilise l’API REST. Pour les données réelles, utilisez une connexion chiffrée (`rediss://` ou API REST HTTPS).
3. Créez dans Vercel la variable secrète de production `REGIE_SETUP_KEY`, contenant au moins 24 caractères aléatoires. Redéployez après la configuration des variables.
4. Ouvrez l’URL HTTPS publique de l’application. Utilisez le code d’activation pour créer le compte de l’agence et choisissez votre mot de passe. Après la création du compte, retirez le code d’activation de la configuration et redéployez. Le compte, les dossiers et les sessions sont conservés dans Redis.
5. Pour installer Régie, utilisez le menu d’installation de Chrome ou Edge sur ordinateur et Android. Sur iPhone, utilisez **Partager → Sur l’écran d’accueil** dans Safari.

Les comptes, sessions et dossiers sont propres à la base connectée. Gardez les identifiants de la base de production hors des environnements de prévisualisation. Les données sont accessibles en ligne après connexion. L’écran **Réglages** permet d’importer une sauvegarde JSON créée avec le MVP local et d’exporter une copie des données. Le mode hébergé accepte jusqu’à 3 Mo de données par enregistrement.

## Exécution locale

Lancez `node serveur.cjs` avec Node.js 22 ou supérieur et ouvrez http://127.0.0.1:8787. Le guide [DEMARRAGE.md](DEMARRAGE.md) couvre aussi le mode réseau local. Les données réelles et les fichiers d’identifiants restent dans des emplacements ignorés par Git.

La commande `npm run check` vérifie la syntaxe JavaScript.

[Configuration Vercel](https://vercel.com/docs/project-configuration/vercel-json) · [Redis sur Vercel](https://vercel.com/docs/redis) · [Intégration Upstash](https://upstash.com/docs/redis/howto/vercelintegration)
