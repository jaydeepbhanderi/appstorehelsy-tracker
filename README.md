# appstorehelsy-tracker

Gallery category tracker for Google Play: daily installs, new apps, rising apps and country chart ranks.
Runs by itself every day on GitHub Actions (no Claude tokens), and publishes a page to BunnyCDN.

## Aa tool shu kare chhe (Gujarati)

- Roj **03:47 (India samay)** GitHub automatic chalave chhe (jo GitHub e te chhodi didhu hoy to 06:47 e bijo prayatna).
- Google Play mathi gallery apps shodhe chhe: keyword search (12 desh), top charts (22 desh), "similar apps", gallery developers ni biji apps.
- Darek app na **kul install no saacho aankdo** saachve chhe (`data/history.json`).
- **Roj na install** = aaj na kul install − kaal na kul install.
- Page English ma chhe, app card nu grid. 2 mukhya vibhag: **Daily installs** (filter: All apps · Rising · Stable · My apps) ane
  **New apps** (30 divas). Banne ni niche desh na tab (🌍 All countries, 🇮🇳 India, ...).
- Darek card par: Daily (roj na install), Total (kul install), 7-day avg, Released, Updated (app no chhello Play update), Rating,
  ane desh na chart rank.

## App jaate umervi (+ Add app)

1. Page par **+ Add app** dabavo.
2. Play Store link (Share → Copy link) paste karo, pachhi **Send to GitHub**.
3. GitHub khulse: lilu **Create** button dabavo.
4. 2-3 minute ma app **My apps** ma aavi jashe. GitHub issue ma pan jawab aavshe ane issue bandh thashe.

Andar shu thay chhe: page "Add app: <app id>" naam no issue banave chhe. `.github/workflows/add-app.yml` te vanche chhe
(khali repo malik ke collaborator na issue), app ne `config.json` → `watchlist` ma umere chhe, page fari banavi Bunny par mukhe chhe,
ane issue ma jawab aapi bandh kare chhe. Watchlist ni apps roj tapasay chhe, bhale te gallery niyam ma na aave.

## Files

| File | Kaam |
|---|---|
| `config.json` | Keywords, desh, niyam (navi app = 30 divas, follow = roj 2,000+ install), Bunny settings, watchlist |
| `scripts/collect.mjs` | Google Play mathi data lave chhe |
| `scripts/build.mjs` | Roj/7 divas/30 divas na aankda gane chhe → `site/data.json` |
| `scripts/upload.mjs` | Page ane data BunnyCDN par mukhe chhe |
| `scripts/add-app.mjs` | "+ Add app" ni request (GitHub issue) mujab app umere chhe |
| `site/index.html` | Tool nu page |
| `data/` | Juno data (itihas). Roj GitHub pote save kare chhe. |
| `.github/workflows/daily.yml` | Roj nu automatic kaam |
| `.github/workflows/add-app.yml` | Page parthi aavti "Add app" request nu kaam |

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

## Desh pramane data

- Google Play darek app no **ek j, duniya bhar no** install aankdo aape chhe. Desh pramane saacha install khali app na developer ne
  Play Console ma dekhay. AppstoreSpy jeva paid tool desh pramane install no *andaaj* (model estimate) aape chhe.
- Etle tracker darek desh mate **saacho Play Store kram** saachve chhe: Top Free chart (Photography, Tools, Productivity,
  Video Players, Personalization; top 200) ane English "gallery" search (top 30). 22 desh, roj ek vaar.
- Desh no tab pasand karo to banne vibhag ma khali te desh ma dekhati apps aave. ▲/▼ = chart ma ~7 divas (sharuaat ma 1 divas) ma kram no ferfar.
- Desh pasand karya pachhi card ni niche te desh no kram (chart # ane "gallery" search #) vadri (blue) chip ma aave.
  Card na "Daily 🌐" ane "Total 🌐" aakhi duniya na install chhe, te desh na nahi (🌐 = worldwide).
- "~" andaaj (kul install ÷ release pachhi na divas) khali 60 divas sudhi ni navi apps mate. Juni apps mate e aakhi umar no
  sarerash chhe, aaj no nahi, etle saacho roj no aankdo (bija update pachhi) aave tyaa sudhi "-".
- Tapas (18 Dec 2026): saachvela chart kram live Google Play sathe 85% ±5 ma, top-10 ma 29/34 bilkul sarkha; Play na potana
  app-page badge sathe pan sarkha.

Notes: install counts are global (Google does not publish per-country installs). Country data = top chart and search positions.
