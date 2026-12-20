# Our Downloader

Extension open source pour Chrome, Edge et Brave (Chromium, Manifest V3), destinée à repérer les médias directement accessibles sur une page et à faciliter leur téléchargement.

## État actuel

Socle initial en développement : détection des réponses réseau vidéo/audio après autorisation explicite du domaine, analyse ponctuelle du DOM et des ressources de la page, téléchargement des fichiers directs et interface popup/gestionnaire.

Les playlists HLS sont reconnues mais pas encore assemblées ni téléchargées. Aucun DRM, chiffrement, mécanisme d'authentification ou contrôle d'accès n'est contourné. L'utilisateur doit disposer des droits nécessaires pour télécharger le contenu.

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
- Permissions d'hôtes optionnelles : l'accès au domaine est demandé au moment où l'utilisateur lance une analyse.

## Limites

Les URL blob, les flux protégés ou les médias nécessitant une session particulière peuvent ne pas être téléchargeables. Les flux adaptatifs et les extracteurs spécialisés seront développés séparément.