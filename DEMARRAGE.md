# Régie · Gestion locative

## Essayer le parcours

Dans la vue d’ensemble, cliquez sur **Explorer la démo** pour charger des fiches fictives. Ouvrez **Loyers**, encaissez le solde d’un paiement partiel, puis cliquez sur **Quittance**. Après avoir émis la quittance, utilisez **Imprimer / enregistrer en PDF**. Les réglages permettent d’effacer les fiches de démonstration.

## Démarrer sur Windows

1. Décompressez l’archive dans un dossier où vous pouvez écrire. Il faut Node.js 22 ou plus récent. Régie fonctionne sans installation de paquets.
2. Lancez **Lancer sur ce PC.cmd** pour une utilisation sur cet ordinateur ou **Lancer sur PC et mobile.cmd** pour permettre l’accès sur le réseau local. Utilisez une seule fenêtre de serveur pour le dossier de données.
3. Sur l’ordinateur serveur, ouvrez **http://127.0.0.1:8787** et créez l’identifiant de l’agence.
4. Pour utiliser le téléphone, connectez-le au même réseau Wi-Fi privé et ouvrez l’adresse affichée dans la fenêtre du serveur. Connectez-vous avec le compte de l’agence. Si Windows affiche un choix de pare-feu, autorisez l’accès sur le réseau privé.
5. Laissez l’ordinateur allumé et la fenêtre du serveur ouverte pendant l’utilisation.

Sur un autre système, les commandes depuis le dossier Régie sont `node serveur.cjs` pour l’ordinateur et `node serveur.cjs --lan` pour le réseau local.

## Enregistrer votre premier bail

1. Dans **Réglages**, renseignez le nom et les coordonnées de l’agence, puis choisissez la devise avant de créer le premier bail.
2. Ajoutez un bailleur, un bien associé et un locataire. Créez le bail avec les dates, le loyer, les charges et le jour d’échéance.
3. Dans **Loyers**, choisissez le mois. Chaque bail couvrant le mois crée une échéance au montant mensuel prévu. Pour un mois partiel, ouvrez **Détail → Ajuster les montants** et saisissez les montants convenus. Vous pouvez enregistrer plusieurs versements sur une échéance.
4. Une fois le total reçu, émettez la quittance et imprimez-la ou choisissez l’enregistrement en PDF dans le dialogue d’impression. Les quittances déjà émises restent accessibles dans **Quittances**.

## Sauvegardes et périmètre

Les données partagées sont conservées dans `donnees/agence.json` à côté du serveur. Dans **Réglages**, vous pouvez exporter et restaurer les fiches au format JSON. La restauration remplace les fiches courantes et le compte de connexion du serveur reste en place. Le fichier exporté contient des données personnelles. Conservez-le dans un emplacement dont l’accès est limité à l’agence.

Le MVP utilise un compte d’agence unique. Le mode réseau local utilise HTTP et doit rester sur un réseau privé de confiance. Un accès depuis Internet demanderait un hébergement HTTPS et une configuration adaptée. Les quittances émises figent les montants et les coordonnées imprimés. Le MVP permet d’annuler un paiement tant que sa quittance est encore à émettre. Le modèle de quittance est générique et peut être adapté aux mentions requises dans le pays de l’agence.
