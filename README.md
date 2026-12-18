# appstorehelsy-tracker

Gallery category tracker for Google Play: daily installs, new apps, rising apps and country chart ranks.
Runs by itself every day on GitHub Actions (no Claude tokens), and publishes a page to BunnyCDN.

## Aa tool shu kare chhe (Gujarati)

- Roj **03:47 (India samay)** GitHub automatic chalave chhe (jo GitHub e te chhodi didhu hoy to 06:47 e bijo prayatna).
- Te uparant **darek 4 kalake** (08:37, 12:37, 16:37, 20:37, 00:37 India samay) khali install na aankda tapase chhe (`scripts/quick.mjs`).
- Google Play mathi gallery apps shodhe chhe: keyword search (12 desh), top charts (22 desh), "similar apps", gallery developers ni biji apps.
- Darek app na **kul install no saacho aankdo** saachve chhe (`data/history.json`).
- **Roj na install (worldwide)**: Google darek app no saacho install aankdo kudka ma badle chhe, darek app no samay alag.
  18 Dec 2026 na check (05:27–11:30 UTC) ma: 05:27–07:27 ma 23 apps, 07:27–11:23 ma 25 apps no aankdo badlayo, banne ma khali 2
  (motu pagluu, pachhi ~3 kalake nanu). Dharana: darek app no lagbhag divas ma ek update.
  Etle tracker darek aankdo `data/ticks.json` ma saachve chhe (`scripts/ticks.mjs`), ane roj na install = Google na
  chhella be update vachche umerayela install, 24 kalak pramane. Navi track thayeli app mate: Google no pahelo update.
  (Juni rit "aaj − kaal" 15 kalak na gaap ma kyarek aakha divas na install ×1.6 batavti, kyarek 0.)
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
| `scripts/quick.mjs` | Darek 4 kalake khali install na aankda (`data/ticks.json`) |
| `scripts/ticks.mjs` | Google na aankda na update parthi roj na install; `scripts/ticks.test.mjs` tena test |
| `scripts/build.mjs` | Roj/7 divas/30 divas na aankda gane chhe → `site/data.json` |
| `scripts/upload.mjs` | Page ane data BunnyCDN par mukhe chhe (`index.html` = nani shell, page = `app.js?v=...`, jethi CDN cache juno page na batave; `scripts/shell.mjs`) |
| `scripts/add-app.mjs` | "+ Add app" ni request (GitHub issue) mujab app umere chhe |
| `scripts/geo.mjs` | Desh pramane install no andaaj (model na formula); `scripts/geo.test.mjs` tena test (`npm test`) |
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
  sarerash chhe, aaj no nahi (jem ke Gallery by Google: sarerash ~734K/divas, saacho ~2.7K/divas), etle Google no pahelo
  update aave tyaa sudhi "—".
- Tapas (18 Dec 2026): saachvela chart kram live Google Play sathe 85% ±5 ma, top-10 ma 29/34 bilkul sarkha; Play na potana
  app-page badge sathe pan sarkha.

## Desh pramane install no andaaj (estimate)

- Google Play darek app no khali **ek j, duniya bhar no** saacho install aankdo aape chhe. Desh pramane aankda Google aaptu nathi.
- Tracker te saacha aankda ne desho ma **vehnche** chhe (andaaj): 22 desh na Top Free chart kram (chhella 7 divas),
  review lakhnar na phone ni bhasha (dar 14 divase, 14 bhasha), ane darek desh nu Google Play nu kad.
- Badha desh + "Other English-speaking" + "Other Spanish-speaking" + "Other Arabic-speaking" + "Rest of the world" no sarvaado
  = saacho duniya no aankdo. Page par desh no "Total" = duniya no saacho Total × desh no bhag (0.01% sudhi gol);
  desh no Total roj na snapshot vachche na umera jetlo (lagbhag teni "Daily" jetlo) vadhe; te data/geo-state.json ma rahe chhe.
- Vishwas: High (mota desh ±×1.5), Medium (±×2), Low (fakt disha, ×3 ke vadhu). Jya chart ke review nathi tya
  "desh no andaaj nathi".
- Angreji (India, US, UK, Philippines, Pakistan, Nigeria, Bangladesh), Spanish ane Arabic desho ne review thi alag nathi
  padi shakata; chart rank vagar te ek "group" line ma aave chhe.
- Roj na saacha aankda aave pachhi tool pote rank-curve (b) ane chart bahar na install ni tapas kare chhe (data/geo-calib.json).

Market sizes (`config.json → geo.M`, Google Play downloads, billions/year):

| code | B/yr | source | type (range) |
|---|---|---|---|
| in | 18.0 | AppTweak Market Intelligence, Google Play country table, Nov 2024–Nov 2025 (apptweak.com/en/reports/app-downloads-by-country; read via reprints ripenapps.com/blog/google-play-store-statistics, axis-intelligence.com) | published |
| br | 7.7 | same | published |
| us | 5.8 | same | published |
| id | 5.7 | same | published |
| mx | 3.8 | same | published |
| ph | 2.6 | same | published |
| tr | 2.4 | same | published |
| pk | 2.3 | same | published |
| eg | 1.8 | same | published |
| de | 1.7 | same | published |
| vn | 1.25 | Sensor Tower Q4 2022 Data Digest + Android users × downloads/user, scaled to the Appfigures total | estimate (1.0–1.6) |
| ru | 1.25 | Sensor Tower via Vedomosti/retail.ru: 2.4B both stores 2024, ~70 % Android, scaled | estimate (1.0–2.0) |
| ng | 1.25 | Google, Aug 2025 (allafrica.com) + Android users × downloads/user | estimate (1.0–2.6) |
| bd | 1.1 | DataReportal Digital 2025 Bangladesh + StatCounter Android share | estimate (0.8–1.5) |
| fr | 1.0 | scaled from Germany by Android users | estimate (0.8–1.3) |
| it | 1.0 | scaled from Germany by Android users | estimate (0.8–1.3) |
| th | 1.0 | smartphone users × StatCounter Android share × downloads/user | estimate (0.8–1.4) |
| es | 0.9 | scaled from Germany by Android users | estimate (0.7–1.2) |
| gb | 0.85 | netguru blog (2.5B both stores 2024) + Android share, scaled from Germany | estimate (0.7–1.1) |
| jp | 0.75 | Sensor Tower × Adjust Japan 2024 report (2.5B both stores 2023, 45 % Android for games) | estimate (0.6–1.0) |
| kr | 0.75 | Business of Apps (1.9B both stores 2023) × ~65 % GP; Sensor Tower H1 2024 −17 % | estimate (0.6–1.0) |
| sa | 0.65 | smartphone users × StatCounter Android share × downloads/user | estimate (0.5–0.9) |
| rest of world | 17.85 | Appfigures via TechCrunch, 18 Dec 2024: Google Play 81.4B in 2024, minus the 22 above. Split by device language: en 5.19, es 3.82, ar 2.24, pt 0.31, fr 1.52, ru 0.84, de 0.20, other 3.71 | estimate |

- Only the *shares* matter (the worldwide number comes from Google), so differences in vendor scale (Sensor Tower runs about 25–35 % above Appfigures/AppTweak) do not matter.
- Language mix per country: our own probe, 16–17 Dec 2026, one local fintech or government app per country (PhonePe, JazzCash, GCash, bKash, OPay, InstaPay, Absher, DANA, MoMo, K PLUS, e-Devlet, Gosuslugi, CAIXA Tem, BBVA México, CaixaBank, Venmo, NHS App, Sparkasse, SNCF Connect, IO, PayPay, Toss).
- Update this table once a year and bump `geo.version`.

Notes: install counts are global (Google does not publish per-country installs). Country data = top chart and search positions, plus a per-country estimate (worldwide installs split by chart ranks, review languages and market size; see "Desh pramane install no andaaj").
