# appstorehelsy-tracker

Gallery category tracker for Google Play: daily installs, new apps, rising apps and country chart ranks.
Runs by itself every day on GitHub Actions (no Claude tokens), and publishes a page to BunnyCDN.

## Aa tool shu kare chhe (Gujarati)

- Roj **03:47 (India samay)** GitHub automatic chalave chhe.
- Google Play mathi gallery apps shodhe chhe: keyword search (12 desh), top charts (22 desh), "similar apps", gallery developers ni biji apps.
- Darek app na **kul install no saacho aankdo** saachve chhe (`data/history.json`).
- **Roj na install** = aaj na kul install − kaal na kul install.
- Page par 5 vibhag: 🔥 Follow karo · 📈 Roj na top · 🆕 Navi apps (30 divas) · 🏆 Stable · 🌍 Desh.

## Files

| File | Kaam |
|---|---|
| `config.json` | Keywords, desh, niyam (navi app = 30 divas, follow = roj 2,000+ install), Bunny settings, watchlist |
| `scripts/collect.mjs` | Google Play mathi data lave chhe |
| `scripts/build.mjs` | Roj/7 divas/30 divas na aankda gane chhe → `site/data.json` |
| `scripts/upload.mjs` | Page ane data BunnyCDN par mukhe chhe |
| `site/index.html` | Tool nu page |
| `data/` | Juno data (itihas). Roj GitHub pote save kare chhe. |
| `.github/workflows/daily.yml` | Roj nu automatic kaam |

## BunnyCDN setup

1. `config.json` ma `bunny.storageHost` (jem ke `sg.storage.bunnycdn.com`), `bunny.storageZone` ane `bunny.siteUrl` bharo.
2. GitHub → repository → Settings → Secrets and variables → Actions → **New repository secret**
   - Name: `BUNNY_STORAGE_PASSWORD`
   - Secret: Bunny storage zone no password (FTP & API Access). **Account API key nahi.**

Password vagar pan data roj save thay chhe; khali Bunny upload chhodi de chhe.

## Hathe chalavvu (developer mate)

```bash
npm ci
node scripts/collect.mjs && node scripts/build.mjs
```

Notes: install counts are global (Google does not publish per-country installs). Country data = top chart and search positions.
