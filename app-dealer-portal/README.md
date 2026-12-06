# app-dealer-portal — Elite Stone dealer portal

Cloned from `app-kiosk`, then separated: sign-in, native Rewards page, no idle reset, own session.
**Not deployed.** `vercel.json` has Git deployments disabled and there is no Vercel project.

Full picture, rules and go-live checklist: `docs/eliteos/dealer-portal-rewards.md`.

```bash
node backend-core/src/dealerPortal/dev/dealerPortalDevServer.mjs   # fictional in-memory API on :5290
npm run dev --prefix app-dealer-portal                             # http://127.0.0.1:5291
npm run dev --prefix app-rewards-admin                             # http://127.0.0.1:5292
```
