# Our Downloader

Extension open source pour Chrome, Edge et Brave (Chromium, Manifest V3), destinée à repérer les médias directement accessibles sur une page et à faciliter leur téléchargement.

## Fonctionnalités actuelles

- Détection des réponses réseau vidéo et audio après autorisation des hôtes par le navigateur.
- Analyse ponctuelle des éléments média, liens et ressources de la page.
- Reconnaissance des fichiers directs, des playlists HLS (`.m3u8`) et des manifestes MPEG-DASH (`.mpd`).
- Liste des médias dans le popup et le gestionnaire, avec téléchargement des fichiers audio/vidéo directs.
- Écriture sérialisée du stockage pour éviter les pertes lorsque plusieurs réponses réseau arrivent simultanément.

Les playlists HLS et les manifestes DASH sont identifiés, mais leur traitement adaptatif n'est pas encore implémenté. Aucun DRM, chiffrement, mécanisme d'authentification ou contrôle d'accès n'est contourné. L'utilisateur doit disposer des droits nécessaires pour télécharger le contenu.

## Développement

Prérequis : Node.js 20+ et npm.

```bash
npm install
npm run typecheck
npm run build
```

Le dossier généré est `dist/`. Pour charger l'extension, ouvre `chrome://extensions` ou `brave://extensions`, active le mode développeur puis sélectionne **Charger l'extension non empaquetée** et choisis `dist/`. Sur Edge : `edge://extensions`.

## Permissions

- `webRequest` : observer les métadonnées des réponses réseau.
- `downloads` : utiliser le gestionnaire de téléchargement du navigateur.
- `storage` : conserver les médias détectés pendant la session.
- `tabs` et `scripting` : analyser l'onglet actif à la demande.
- `host_permissions` HTTP(S) : nécessaires à l'observation réseau sur les sites web.

## Limites

Les URL blob, les flux protégés ou les médias nécessitant une session particulière peuvent ne pas être téléchargeables. Les flux adaptatifs et les extracteurs spécialisés seront développés séparément.