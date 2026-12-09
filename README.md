# Prépa Concours

Plateforme privée de préparation aux concours : gestion de PDF, bibliothèque de QCM, entraînements et résultats personnels. L’application utilise Next.js et Supabase.

## Variables d’environnement

Créer `.env.local` à la racine du projet et renseigner les variables requises :

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

Ne pas ajouter de clé `service_role` ou autre clé secrète côté client.

## Commandes

```bash
npm install
npm run dev
npm run lint
npm run build
npm start
```

Le serveur de développement est disponible sur `http://localhost:3000`.
