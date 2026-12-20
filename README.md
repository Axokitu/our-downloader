# Our Downloader

Extension open source pour Chrome, Edge et Brave (Chromium, Manifest V3), destinée à repérer les médias directement accessibles sur une page et à faciliter leur téléchargement.

## Fonctionnalités

- Détection des ressources vidéo, audio et sous-titres présentes dans les réponses réseau ou le HTML de la page.
- Reconnaissance des fichiers directs, des playlists HLS (`.m3u8`) et des manifestes MPEG-DASH (`.mpd`).
- Analyse des playlists HLS VOD : choix de la qualité vidéo, de la piste audio et des sous-titres.
- Assemblage des pistes vidéo, audio et sous-titres sélectionnées dans un seul fichier Matroska (`.mkv`).
- Remuxage sans réencodage des pistes vidéo et audio : la qualité originale est conservée. Les sous-titres WebVTT/SRT sont intégrés comme piste sélectionnable.
- Téléchargement et suivi de progression dans le popup et le gestionnaire, avec commandes de pause/reprise entre les segments et d'annulation (y compris pendant l'assemblage).
- Affichage du volume réellement transféré et du débit moyen pendant le téléchargement. Le pourcentage reste une estimation fondée sur le nombre de segments, car la taille totale exacte n'est pas toujours annoncée par les serveurs HLS.
- Nouvelle tentative automatique (jusqu'à trois essais) en cas d'erreur réseau temporaire ou de réponse HTTP temporaire (408, 425, 429, 500, 502, 503, 504), avec prise en compte de `Retry-After` lorsque le serveur le fournit. Les erreurs définitives ne sont pas répétées.
- Diagnostic complémentaire de l'accès depuis la page : un refus CORS dans ce test n'empêche pas nécessairement le téléchargement depuis le contexte de l'extension.

Le moteur FFmpeg WebAssembly est empaqueté localement dans l'extension : aucun code de traitement n'est chargé depuis un CDN. Son premier démarrage peut prendre quelques secondes. Le moteur est volumineux (environ 24 Mo de WebAssembly).

## Sécurité et limites

- Aucun DRM, chiffrement HLS, mécanisme d'authentification ou contrôle d'accès n'est contourné. Les playlists HLS chiffrées sont refusées.
- Les flux HLS en direct ne sont pas pris en charge ; seuls les flux VOD terminés peuvent être assemblés.
- Les URL blob, les flux protégés ou les médias nécessitant une session particulière peuvent rester inaccessibles.
- Le remuxage consomme de la mémoire, car les segments sont assemblés localement dans le navigateur. Respecte la limite de taille configurée.
- L'utilisateur doit disposer des droits nécessaires pour télécharger le contenu.

## Développement

Prérequis : Node.js 20+ et npm.

```bash
npm install
npm run typecheck
npm run build
```

Le dossier généré est `dist/`. Pour charger l'extension, ouvre `chrome://extensions` ou `brave://extensions`, active le mode développeur puis sélectionne **Charger l'extension non empaquetée** et choisis `dist/`. Sur Edge : `edge://extensions`.

Le build copie automatiquement les fichiers FFmpeg WebAssembly depuis les dépendances npm vers `dist/vendor/`.

## Dépendances et licences

- `@ffmpeg/ffmpeg` : MIT.
- `@ffmpeg/core` : GPL-2.0-or-later. La distribution d'une version compilée de l'extension doit respecter les obligations de cette licence ; consulter les textes de licence des dépendances avant toute redistribution.

## Permissions

- `webRequest` : observer les métadonnées des réponses réseau.
- `downloads` : utiliser le gestionnaire de téléchargement du navigateur.
- `storage` : conserver les médias détectés et l'historique.
- `tabs` et `scripting` : analyser l'onglet actif à la demande.
- `offscreen` : effectuer le traitement média dans un document hors écran.
- `host_permissions` HTTP(S) : nécessaires à l'observation réseau et à la lecture des médias accessibles.


### Version 0.3.3 — détection des flux adaptatifs YouTube

- Le scanner relève les URL de flux audio/vidéo `googlevideo.com` déjà chargées par la page YouTube, en s'appuyant sur les ressources réellement demandées par le lecteur.
- Ces flux sont identifiés comme adaptatifs et affichés séparément : ils ne sont pas présentés comme des fichiers autonomes téléchargeables, car YouTube peut les fournir en fragments et avec des paramètres temporaires.
- Aucun déchiffrement de signature, contournement de DRM ou reconstruction d'URL protégée n'est effectué. L'assemblage de ces flux reste à implémenter dans une étape ultérieure.
- Correction du passage du contexte de téléchargement aux tentatives de récupération de segments.


### Version 0.3.4 — détection réseau YouTube

- Détection des requêtes vers les URL `/videoplayback` des hôtes `googlevideo.com`, à partir du type MIME ou du paramètre MIME de l'URL.
- Les flux adaptatifs sont signalés comme tels et ne sont pas proposés comme des fichiers MP4 autonomes.
