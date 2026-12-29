# appstorehelsy-tracker

**PlayStoreSPY**: a personal Google Play tracker by topic (Gallery, Calendar, PDF reader): worldwide daily installs,
new apps found automatically every 3 hours, rising apps and country chart ranks; the Market (Google Play's charts, once a
day) and a live Search of Google Play with account pages (also an account's removed apps).
Runs by itself on GitHub Actions (no Claude tokens) and publishes a page to BunnyCDN.

Panel: https://appstore.helsyreports.com/ (email code thi login; juno address https://appstorehelsy-tracker.b-cdn.net/ bandh chhe).

## Aa tool shu kare chhe

- Google Play par **topic** pramane apps ni yaadi rakhe chhe. Atyare 3 topic: **Gallery**, **Calendar**, **PDF reader**
  (page par aa kram ma; Gallery pehlu khule chhe).
- Darek topic ma khali **shuddh** apps: jem ke Gallery ma khali gallery ane album apps. Calculator vault, HideU, Keepsafe,
  photo lock/hide apps, editor, cleaner, slideshow ane photo-sharing apps **nathi** aavti.
- Darek app no **roj na install (worldwide)**: Google darek app no saacho install aankdo divas ma lagbhag ek vaar badle
  chhe (darek app no samay alag). Tracker darek 3 kalake aankda tapase chhe ane Google na chhella be update vachche
  umerayela install, aakha divas pramane batave chhe (`scripts/ticks.mjs`). **Total** = Google no saacho kul aankdo.
  Vadhu: niche "Roj na install: aa aankdo shu chhe".
- **Navi apps jaate aave chhe**: "+ Add app" button have nathi. Topic ma navi app aave to tracker te pote shodhi ne
  umere chhe (niche "Navi apps kevi rite male chhe" juo).
- Page English ma chhe: nana app tile nu ghattu grid (1280 px screen par line ma ~7), "Details" table view, ane darek app
  nu alag details page. Upar 4 vibhag: **Topics**, **Market**, **Search** ane **Ads**.

## Page par shu chhe

- **Be search, be alag kaam**:
  - Darek page par sauthi upar **"Search all of Google Play"** (Live): Google Play ne tarat puchhe chhe, koi pan app, game ke
    developer mate (niche "Search" juo).
  - List ni upar nanu khanu **"Filter these 333 apps"**: khali kholeli list ma shodhe chhe. Shabd lakho tyare ek line kahe chhe
    ketli apps mali ("40 of these 333 apps match vault. The filter looks only in this list."), ane te j shabd aakha Google Play ma
    shodhvani link aape chhe.
- **Country button** (filter ni baju ma; pasand karya pehla "All countries", Market ane Search ma "Worldwide"): dabavo to badha desh
  ni yaadi flag sathe khule chhe, Topics ma darek desh ni apps no aankdo pan. Desh pasand karya pachhi button par tenu flag ane naam
  hoy chhe (phone par khali flag).
- Upar **topic na card**: darek card ma topic nu naam, ketli apps ("282 apps") ane aaje tracker e ketli navi apps shodhi
  (**"+15 today"**, lila akshar ma; 0 hoy to grey): badhi, juni release ni pan (New apps ma Released "Any" karo to "Found
  today" ma aa j aankdo dekhay chhe).
  Kholelo topic blue card ma hoy chhe. Tame chhelli vaar joyu tya pachhi navi apps mali hoy to naam pase **"N new"** badge
  aave chhe (aa tamara browser ma yaad rahe chhe). One-time topic na card par ghadiyal hoy chhe ane "+N today" nathi.
  Page chhello joyelo topic yaad rakhe chhe. Card ni line baaju ma scroll thay chhe (phone par aangli thi, computer par
  mouse wheel thi).
- Darek topic ma 2 vibhag:
  - **Daily installs**: All apps · 🔥 Rising (navi app, roj 2,000+ install) · Stable (6 mahina thi juni). Sort: Daily
    (pehla, darek topic ma; desh pasand karo to te desh nu Daily), 7-day avg, Total. Roj no aankdo haju na hoy te apps
    Daily ma chhelle aave (total install pramane). Navi apps mate New apps vibhag chhe.
  - **New apps**: chhella 30 divas ma release thayeli apps (Released: **≤ 30 days** pehla thi; ≤ 7 days ke Any pan chhe: Any =
    sathe chhella 7 divas ma tracker e shodheli juni apps pan). Upar **"Found today N · Yesterday M · Last 7 days K"** (dabavo to
    khali te apps); aa aankda ane country button ni yaadi na aankda Released pramane badlay chhe. Sort: Daily (pehla, ahi pan; desh pasand
    karo to te desh nu Daily), Newest found, Newest released.
    "Found today" dabavo to pan sort badlatu nathi. Jene haju koi e install nathi kari (Google Play "0+" lakhe chhe) te app pan
    release tarikh khabar hoy to dekhay chhe: "0 installs", list ma chhelle, sauthi navi pehla. Darek tile par
    **"Found 19 Dec, 14:17 via 🇮🇳 New apps chart"** jevi line: tracker e app kyare ane kyathi shodhi.
- **Grid (tile)**: #kram, icon (navi app par NEW APP), naam, developer, genre + tag, patli line = roj na install (log scale,
  list ni top app sathe sarkhamani), "1.9B installs | 2.7K/day", "29 d release | upd 4 d", Top Free chart na 4 saara kram
  ("PK:7 BD:13 MX:16 IT:17"), rating ★ + ratings, ane "iap" / "ads" (Play page kahe to; roj na run pachhi aave chhe).
- **Tile no rang = app ketli juni** (release date): leelo ≤ 30 divas, vadri 1–3 mahina, peelo 3–12 mahina, gulabi 1–3 varas,
  safed tethi juni ke tarikh khabar nathi. Sort button pase legend ane **"Age colours"** switch (browser ma yaad rahe chhe).
  Rang sathe umar lakhi pan hoy chhe ("29 d release").
- **View: Grid / Details**: Details = table (Total, Daily, 7-day avg, Growth, 30 divas ni nani line, Released, Updated,
  Rating, chart kram, New apps ma Found). Rang = row ni dabi baaju ni patti. Pasand browser ma yaad rahe chhe.
- **App details page** (tile ke row dabavo): moto icon, developer nu naam (dabavo to tena account ni badhi apps, niche "Search" juo), "Open on Google Play", app id, **Play Console account** (developer na account no desh; niche "Developer na account no desh" juo), badha aankda (Daily ni rit ane Google
  no chhello count update), roj na install no chart, **What's new** (chhella update ma shu badlayu, developer na shabdo ma),
  **store listing** (icon, screenshots, custom listing ane desh pramane listing; niche "Store listing" juo), desh pramane
  andaaj nu table, desh pramane Top Free chart kram (▲/▼) ane search kram, ane "Why in this topic". "← Back", Esc ke browser
  Back thi list ma e j jagya e paachha (e j vibhag, desh, sort).
- **Screenshot motu jovu** (Topics, Market ane Search trane ma): screenshot dabavo to aakhi screen par khule chhe. Next / previous:
  button, ← → key, mobile ma swipe, Mac trackpad par be aangli aadi, ke niche na nana photo. Zoom: + ane − button, photo par click
  (mobile ma be vaar tap), mouse wheel, be aangli thi pinch; zoom ma photo khenchi ne farvo. Bandh: ✕, Esc, browser Back ke photo ni
  baju ma click.
- **AI button** (niche jamni baju, darek topic par): dabavo etle baju ma **AI analysis** khule: kaya desh na developers aa topic
  na ketla % install lye chhe ane temni ketli apps chhe, ane shu khas chhe (niche "Developer na account no desh" juo). Upar
  **Companies** dabavo to e j badhu company pramane (niche "Company na naam" juo).
- **Company nu naam**: malik ni yaadi ni company ni app hoy to card ni niche jambli patti ma company nu naam (niche "Company na naam" juo).
- **After call ni nishani**: call puro thay tyare potani screen kholti app na icon ni baju ma laal nishani ane "After call" (niche
  "After call ni nishani" juo).
- **Marketing sources** (app na page par button): app kya advertise thay chhe, kon paisa aape chhe, teni strategy tuk ma ane teni ads
  na video, photo ane text (niche "Marketing sources" juo).
- **Ads** (upar Topics, Market, Search ni baju ma, badha login ma): ghani apps ane company ni Google ads ek sathe. **Select apps**
  (darek list ni upar): list ma apps pasand karo ane temni ads ek sathe mangavo (niche "Ads" juo).
- Banne vibhag ma country button ane desh pramane install no andaaj (niche juo). Desh pasand karo to te desh na chart/search ma
  dekhati apps, ane tracker e je apps te desh na chart ke search ma shodhi te.
- Gallery app jema vault feature pan hoy (naam gallery, vault khali tagline ma) te **"+ vault"** nana tag sathe dekhay chhe.
- Page ni niche topic ni line: aa topic ma shu aave chhe ane shu nathi aavtu.
- Page khullu hoy ane navo data aave to "Newer data is ready · Show it" aave chhe; page fari kholo to navo data pote aave chhe.
- Link: `#gallery`, `#gallery/new`, `#calendar/hot`, `#pdf-reader/stable`, ek app: `#gallery/app/<appId>`. Juna link (`#top`,
  `#new`, `#mine`) Gallery khole chhe.

## Market (Trending, Top Free, Top New Release)

Page ni upar **Topics | Market** switch chhe. Market = aakhu Google Play (topic nahi): atyare kai apps ane games sauthi
vadhu install thay chhe, worldwide ane 22 desh pramane.

- **Trending**: roj na sauthi vadhu install vali apps (ke games). Worldwide: Google na saacha install aankda no roj no
  vadharo (chhella 3 divas ni sarerash). Desh pasand karo to: te desh na chart ni apps, te desh na andaaj install pramane
  ("est.": worldwide roj na install × desh no bhag; Google desh pramane aankdo aaptu nathi).
- **Top Free**: Google Play no potano Top Free chart, Google na kram ma (200 sudhi). Worldwide = 22 desh na chart bhega.
- **Top New Release**: Google Play no navi free apps no chart, Google na kram ma (lagbhag badhi chhella 30 divas ni).
- **Apps | Games | All categories**: upar rangin card, darek ma icon ane aankdo (Apps vadali, Games jambli). Ena pachhi
  darek category nu card, sauthi vadhu install vali pehla. Google Play ni badhi category chhe, apps ni 35 (Tools, Finance,
  Photography ... ane Kids, Watch apps, Watch faces) ane games ni 18 (Action, Puzzle, Racing ... ane Kids). Ek category
  pasand karo to Trending, Top Free ane Top New Release te category na dekhay, worldwide ane darek desh ma; "All
  categories" thi pachhu overall. Card ma ane yaadi ma aankdo = te category ni apps na roj na install (kul). Top Free /
  Top New = Google no te category no potano chart (100 sudhi).
- **Category shodhvi**: "All categories" kholo (tir par dabavo), upar search chhe: naam lakho ("photo") ke app no prakar
  ("gallery", "calendar", "ludo"), Apps ane Games banne ni malti category dekhay. Shabdo ni yaadi (`MCW`, page ma) sacha app na
  naam parthi banavi chhe.
- Country button, filter, Grid / Details, umar na rang: topic jevu j. ▲3 / ▼2 = aagla divas karta kram,
  "entered" = aagla divase aa list ma na hati.
- Tile dabavo to app nu page: total ane roj na install, chart (1 varas sudhi yaad), desh pramane andaaj, ane darek desh ma
  Top Free / Top New / Movers no kram (badhi apps ma) ane teni category ma kram.
- **24 kalak ma khali ek vaar** update thay chhe (India 06:07, GitHub modu kare to pachhi na kalak ma), be bhaag ma:
  pehla "All categories" (~150 request, ~3 minute), pachhi badhi category (~550 request, ~10-15 minute). Darek bhaag puro
  thay etle page par aave. Aa alag kaam chhe (`.github/workflows/market.yml`): topic na run, data ke page ne aadtu nathi,
  ane page Market no data tyare j vanche chhe jyare Market kholo (ek list ~50 KB, ek category badha desh sathe ~130 KB),
  etle panel dhimi padti nathi.
- **Modi apps**: 6 mathi 1 app na aa divas na install Google savar ni tapas pachhi umere chhe (23 Dec 2026, Instagram:
  tapas vakhte 44,221, be kalak pachhi bija 20.6 lakh). Tapas pachhi, 17:30 (India) sudhi, dar 2.5 kalake khali aavi apps
  fari puchhay chhe (~100 request). Tya sudhi te divas ganato nathi: card aagla divaso ni sarasari batave chhe.
- Pehla divase roj na install nathi (be tapas joie): tyare Trending = Top Free chart pramane. Biji tapas thi saacha aankda.
  "~" = navi app no andaaj (kul install ÷ release pachhi na divas).
- Kai apps gane chhe: 22 desh na Top Free, Top New ane Movers chart (200-200) ni badhi apps ane games, ~10,000 (chart
  mathi nikli jaay to 14 divas sudhi vadhu), ane darek category na Top Free ane Top New (100-100), kul ~54,000 (nikli jaay
  to 7 divas sudhi vadhu).
- Desh no andaaj (Market ma): desh nu maap × kram^-0.7. Badhi apps na chart ma (200) na hoy to category na chart mathi kram
  ganay chhe; kyay chart ma na hoy te desh ma ghanu ochhu (ek j desh ma chalti app no 90% jetlo bhag te j desh ma). 22 Dec
  2026 e topic ni 160 apps na saacha roj na aankda sathe tapasyu: saamanya rite 1.8 gana ni andar.
- **Removed apps**: je app 3 divas ni tapas ma na male, chhelle badha 22 desh ma pan nahi, te "removed" ganay chhe: list mathi nikle
  chhe pan chhella aankda sathe yaad rahe chhe (tena developer na account page mate, `m/r/`; account no number khabar na hoy to
  developer na naam thi). Athvadiye ek vaar (3 mahina pachhi mahine ek vaar) fari jovay chhe ke pachhi aavi ke nahi. 23 Dec 2026 e
  saacha data par trial: 2 divas ma ~5,900 mathi 31 apps gai hati, tapaseli 25 e 25 nu Play Store page bandh hatu.
- Data git ma nathi: Bunny par `m/` folder ma (`m/state.json.gz` = yaad, 7 divas ni copy `m/bak/`).
- Hathe fari tapas: GitHub → Actions → **PlayStoreSPY market** → Run workflow ("force" tick karo). Tema chart, rating vagere
  navu thay; roj na install divas ma ek j vaar ganay chhe. Sanje 17:30–23:30 (India) Google aankda badalto hoy chhe: tyare
  chalavyu hoy to te divas rat no run fari gane chhe.
- Link: `#market`, `#market/free/in`, `#market/new/games/us`, category: `#market/photography/in`,
  `#market/new/games/puzzle`, ek app: `#market/app/<appId>`.

## Search (Google Play ma live search, account na page)

- Koi pan page par upar na search ma shabd lakho (jem ke "gallery") ane Enter: Google Play ne tarat puchhay chhe (~1 second) ane
  apps roj na install pramane aave chhe. App ID ke Play Store ni link lakho to sidhi te app (ke te account) khule.
- **Worldwide** = US, India, Brazil ane Indonesia ni search bhegi; country button thi desh pasand karo to khali te desh ni search
  (Google ek desh ma ~250 apps sudhi j aape chhe). Install hammesha worldwide chhe. "Search US:1 IN:3" = Google ni search ma te app no kram.
- **Best matches** (pehla thi) = shabd app na naam ma chhe, athva Google e pehla 20 ma mukeli chhe. **All results** = Google
  je aape te badhu. Sort: Daily (pehla), Total, Google's order. **New apps** = 7, 30 ke 90 divas ma release thayeli.
  **Related** = Google na bija suchan.
- **Roj na install**: app koi topic ke Market ma hoy to saacho aankdo tarat (page ni `x.json` ane `m/x.json` mathi). Je app
  pehli vaar mali hoy te niche **"New to the panel"** ma aave chhe: release thi atyar sudhi nu average (grey, "avg"; 60 divas
  sudhi ni app mate andaaj "~"). Program darek mali app na install roj savare 06:00 (India) gane chhe (je app na install
  Google e tyare haju umerya na hoy te 3-3 kalake fari, 17:30 sudhi), etle navi mali app no saacho roj no aankdo bije ke
  trije divase savare aave chhe. 60 divas sudhi koi list ma na aave to te app pachhi mahine ek j vaar ganay chhe.
- **Account**: koi pan app page par (Topics, Market, Search) developer nu naam dabavo: te account ni badhi apps, kul install,
  roj na install, sauthi navi app, chhello update, tena New apps ane **Removed apps**.
- **Removed apps** (account page par): ketli ane kai apps Google Play parthi nikli gai. Google Play aavi yaadi aaptu nathi, etle
  panel pote nondh rakhe chhe: panel e pehla joyeli app 3 divas ni tapas ma na male, chhelle badha 22 desh ma pan nahi, to
  "Removed"; tya sudhi "Not found" (haju shodhay chhe). Chhella aankda ane chhellu store listing (panel e vanchyu hoy to) dekhay
  chhe. Nondh 23 Dec 2026 thi sharu chhe: tena pehla nikli gayeli apps khabar nathi. Koi account ni badhi apps yaad rahe te mate
  program topics ni badhi apps na account (~1,370) pote athvadiye ek vaar vanche chhe, ane koi pan account kholo to te pan yaad
  rahe chhe. Market ane topics ni nondh pan aa j page par bhegi dekhay chhe.
- **App page**: Google Play ni koi pan app: aankda, roj na install no chart (topic, Market ane Search mathi je itihas lambo hoy
  te), What's new, store listing (icon, screenshots, video, description), Market ma hoy to desh pramane andaaj ane kram. Market
  ni app na page par pan What's new ane aa store listing aave chhe, topic ni app na page par What's new. Developer na account no
  desh ahi pan dekhay chhe (**Play Console account**), ane account na page par naam niche dhvaj sathe.
- **24 kalak**: ek search, account ke app 24 kalak sudhi sachvelu tarat khule chhe; pachhi koi khole tyare Google ne fari puchhay
  chhe. Search na juna list 3 divas pachhi bhusai jaay chhe, account ane app na 60 divas pachhi (removed app nu chhellu listing
  rahe chhe). Google jawab na aape to chhellu sachvelu "Google Play does not answer right now" nondh sathe dekhay.
- **Kon kare chhe**: Cloudflare Worker **playstorespy-search** (`cloudflare/search.mjs`, D1 **playstorespy-search**, address
  `/search/...`), dar 5 minute no timer. Khali login vala ne jawab aape chhe. Claude na token ke GitHub vapratu nathi. Ek
  kalak ma vadhu ma vadhu 400 navi search; Google "dhime" kahe to 5 minute thobhe chhe. Navo code mukva:
  `cloudflare/deploy.py search`.
- **Khangi**: kone shu search karyu te kyay nondhatu nathi. Shabd khali list ni sathe (naam vagar) 3 divas rahe chhe; "Your
  latest searches" khali te browser ma chhe ("Clear" thi bhusay).
- Link: `#search/ww/gallery`, `#search/in/pdf%20reader/new`, account: `#search/dev/<account number>`, tena removed apps:
  `#search/dev/<account number>/removed`, ek app: `#search/app/<appId>`.

## Topics (`topics/<id>.json`)

| Topic | Shu aave chhe | Shu nathi aavtu |
|---|---|---|
| Gallery | Gallery ane album apps, phone company ni gallery, Google Photos jevi photo library | Vault/lock/hide apps, calculator vault, editor, cleaner, slideshow, FamilyAlbum jevi photo-sharing apps |
| Calendar | Calendar apps, Hijri, Panchang, Vietnamese lunar (Lịch Âm), shift calendar **pehla**. Pachhi, ek line ni niche, naam ma "calendar" hoy evi to-do list, notes ane habit apps | "Calendar" shabd vagar na planner/agenda/to-do, period/pregnancy tracker, birthday, countdown, moon phase |
| PDF reader | PDF reader/viewer, all-document reader (editor/scanner vala reader "+ editor" / "+ scanner" tag sathe) | Mukhya kaam editor, sign, scanner, converter hoy evi apps, office suite, ebook reader |
| Phone call & caller id | Dialer, caller ID, call blocker, call recorder jevi apps **pehla**. Pachhi, ek line ni niche, naam ma "call" hoy evi video chat, messenger, prank call, office ni apps | "Caller" ke "calling" no bijo arth hoy evi apps (bingo caller, darts caller, taxi, roll call) |
| Message | SMS ane message ni apps **pehla**. Pachhi, ek line ni niche, naam ma "SMS" ke "message" hoy evi theme, keyboard, shubhechha ane school ni apps | - |
| Video player | Video player apps **pehla** (naam ma "video" na hoy to pan: MX Player, VLC). Pachhi, ek line ni niche, evi apps jena naam ma video player pan hoy (video downloader, music player) | Khali music player, khali downloader, IPTV, TV channel ni apps, video editor |

- **"Pachhi" vali apps** (topic file ma `first`) hajaro mukhya apps ni pachhal hoy chhe. List ni upar teni ginti chhe ("then 41 that
  only have it as an extra"): te par click karo to khali e j dekhay, "Show all" thi pachhi badhi.
- **Badhi size ni apps aave chhe**, navi ke juni, nani ke moti (28 Dec 2026 thi; pehla 30 divas thi juni ane 1 lakh thi ochha install
  vali apps bahar raheti hati). Had joie to **Manage → Edit → "Apps older than 30 days"** (file ma `follow.minInstallsOld`): te
  thi nani juni app nikli jaay chhe, ane install had par pahonche to fari aave chhe (pehli vaar kyare mali hati te yaad rahe chhe).
- **Moti ane nani app** (`scripts/topics.mjs` `isMain`): moti = 1 lakh+ install, ke chhella 60 divas ma release thayeli ane 1,000+
  install. Baki nani: temno roj na install no aankdo, graph ane chart kram moti jevo j chhe. Farak khali aa: store listing kholo
  tyare j Google Play mathi aave chhe ("Store listing" juo), developer no desh athavadiye ek vaar ane after call Market ni apps jem
  (update aave tyare) tapasay chhe. Etle hajaro nani apps hoy to pan run ane page jhadapi rahe chhe.
- **Icon** Google na potana address thi dekhay chhe. App Google Play par na male tyare j teni icon file save thay chhe (`site/icons/`),
  jethi nikli gayeli app no icon pan rahe.
- Je app no install aankdo Google e haju aapyo j nathi (ekdam navi), te pehlo aankdo aave tyare page par aave chhe.
- **Naam, search na shabd, title na shabd ane bahar na shabd** page par **Manage → Edit** thi badlay chhe (niche "Topic ni vigat badalvi"
  juo). Title na shabd file ma `words.must` / `words.exclude` ma chhe. Hathe lakhela niyam (`rules`) teni sathe chale chhe:
  - `apart`: jodela naam shabd pramane vanchay ("FreeDrama" = "Free Drama").
  - `like`: lakhela shabd na biji rite lakhata roop (bija desh ni bhasha pan); te shabd kadhi nakho to te pan jaay.
  - `clear`: naam ekdam saaf hoy to Google Play ni koi pan category ni app aave (wallpaper, ringtone, keyboard ... sivay).
  - `about`: naam ma topic no shabd na hoy ("Getcontact", "GoodTV") pan app potani description ni pehli line o ma kahe ke te aa j
    kaam ni chhe, to aave (page par kaaran lakhelu hoy chhe). Naam ma saav halvo shabd to joie j (`about.title`, jem ke phone call
    mate "phone", "contact", "spam"), ane biji jaat na shabd hoy to na aave (`about.not` naam ma, `about.veto` description ma, jem ke
    internet calling, office phone). `about.first`: film ke live TV ni app je short drama ne khali ek vadhara tarike lakhe chhe
    ("movies, series & short dramas"), te na aave. `about.named`: biji category ni app jena naam ma topic no shabd ane biju pan hoy
    ("Short Drama & Video Player", Tools ma), te pan description ma topic nu kaam lakhelu hoy to aave.
    Khali topic ni potani search, sarkhi apps ane developer na page mathi maleli apps mate.
- Darek niyam badli shakay chhe (Claude ne kaho, te file badlashe):
  - Gallery + vault "hybrid" apps: `topics/gallery.json` → `"hybrids": "keep"` (atyare, "+ vault" tag sathe; 18 Dec 2026 e tame "rakhvi" pasand karyu) ke `"drop"` (kadhi nakho).
  - Family/event album apps (FamilyAlbum, PhotoCircle, MyAlbum): atyare **bahar** (`rules.not.sharing`).
  - Kai apps pehla aave ane kai line ni niche: topic file ma `"first"` (video player, short drama, calendar, phone call, message):
    `not` = aa shabd naam ma hoy to app line ni niche jaay; `genres` = khali aa category ni apps upar, baki niche; `is` = aa shabd
    naam ma hoy to hamesha upar ("caller id"). Biji koi topic ma pan aa j rite umeri shakay. Aa badalva thi koi app kadhati nathi.
  - PDF reader jema editor/scanner pan hoy ("PDF Reader - PDF Editor"): atyare "+ editor" / "+ scanner" tag sathe.
    Kadhi nakhva: `topics/pdf-reader.json` → `"hybrids": "drop"` (naam ma khali editor/scanner hoy evi apps to atyare pan bahar chhe).
  - Juni apps ni size: `follow.minInstallsOld` (0 = badhi size; page par Manage → Edit thi pan).
  - Navi app no samay: `follow.newDays` (30 divas).
- Ek app be topic ma hoy to teno aankdo ek j vaar levay chhe.
- App topic ma ek "haa" thi aave chhe, ane 3 divas sudhi satat "naa" aave tyare j jaay chhe (block list thi, ane topic na niyam
  badlo tyare, turant).
  Ek divas ma vadhu run thay (code push, hathe run) to pan "naa" divas ma ek j vaar ganay chhe.
- Je app topic mathi nikli ne fari aave, te "Found today" ma **nathi** aavti: tracker e tene pehli vaar kyare shodhi te
  (1 varas sudhi) yaad rahe chhe. "Google Photos" jevi app (naam ma "gallery" nathi, search kram thi andar) kram 10 thi 20
  vachche jaay to pan andar rahe chhe.
- **Niyam ke search shabd badlo** (Manage → Edit, ke `topics/<id>.json`): aagla "naa" bhuli jaay chhe, topic ni badhi search pachhi na
  run ma ek sathe thay chhe ane apps fari tapasay chhe. Pachhina
  lagbhag ek divas ma je **juni** apps (30 divas thi juni) umeray te "Found today" ma nathi ganati; navi apps ganay chhe.
  Nava topic na pehla divas pachhi pan aavu j (pehlo run ane biju divas: juni apps "base").
- Topic `"on": false` karo to teni apps ane teno itihas nikli jaay chhe. Fari `"on": true` karo to te nava topic jem sharu
  thay chhe (pehlo run "base").

## Navi apps kevi rite male chhe, ane ketli jaldi

- **Darek search chhek sudhi vanchay chhe** (28 Dec 2026 thi): ek search ni Google Play lagbhag 250 apps aape chhe; pehla khali pahela
  30 levata hata, etle moti apps pan rahi jati hati. Have `scripts/batch.mjs` **ek j request ma 20 search, 100 app na page, 10 chart
  ke 40 developer account** puchhe chhe: request ochhi, ane Google "too many requests" bhagye j kahe chhe.
- **Darek 3 kalake** (`scripts/discover.mjs`): Google Play no **"Top new free"** chart ane **"Movers & shakers"** chart
  (banne 22 desh: `countries.newChart`, `countries.movers`), darek topic na mukhya search shabd (US, India, Brazil, Japan + local
  bhasha na shabd), divas ni search no potano bhag, ane topic ni apps na **naam thi search**. Pehla title thi chalni, pachhi app nu
  page joi ne topic na niyam. Vadhu ma vadhu 24 minute.
- **Roj ek vaar** (moto run): 22 desh na Top Free chart, **baki na 49 desh na pan aa traney chart** (khali apps shodhva mate, rank
  nathi levata: `scripts/discover.mjs` → `wideCharts`), topic ni aagal vadhti 200 apps ni **"similar apps"** (baki ni darek app
  ni yadi 14 divase ek vaar: `config.json` → `discovery.similarEveryDays`), topic ni badhi apps na **developer account** (darek
  account 3 divase, aagal vadhti apps na roj; US na store ma ane developer na potana desh na store ma: `discover.mjs` →
  `devStores`), ane badha search shabd. 29 Dec 2026 ni tapas: 23,700 account potana desh ma puchhta 491 rahi gayeli apps mali
  (temathi ghani tyare US ma pan nahoti puchhai; 243 account US ma khulta j nathi), ane 2,000 apps ni "similar apps" ma bija 97.
- **Chart ni app nu naam kai na kahe to pan tenu page ek vaar vanchay chhe** (je topic ma `rules.about` chhe tena mate, category
  barabar hoy to): "HoneyTV", "PocketCapLite", "Vanta Surf" jeva naam parthi khabar nathi padti ke e short drama app chhe. 28 Dec
  2026 e 71 desh na chart (46,482 apps, 20,494 page) ma thi 124 evi apps mali je koi search ke similar apps ma nahoti aavi: 78
  short drama, 20 phone call, 9 calendar, 17 biji; 71 short drama apps na naam ma topic no shabd j nahoto, ane temathi 18 na 1 lakh
  thi vadhu installs hata. Je apps topic ni nathi te `data/seen.json` ma 45 divas yaad rahe chhe, etle page fari nathi vanchatu.
- **Naam thi search**: topic ni darek app nu naam 30 divas ma ek vaar search thay chhe (5,000 sudhi moto run ma, chhelle baki na samay ma, ane 8,000
  sudhi dar 3 kalake; kadi na thayela, navi ane moti pehla; ek j naam ni ghani apps hoy to ek j vaar): Google tena jevi apps batave chhe, ane te
  apps na naam pachhi na run ma shodhay chhe. 28 Dec 2026 ni tapas: judaj shabdo thi shodheli short drama apps mathi 89% list ma hati,
  badha naam thi search karya pachhi 97% (`config.json` → `discovery.titlesDaily`, `titlesQuick`, `titleEveryDays`).
- **Te j naam bija 19 desh ma pan** (India, Brazil, Indonesia, Vietnam, Japan, Nigeria, France, Germany, UK, Egypt, Korea, Italy,
  Spain, Saudi Arabia, Taiwan, Thailand, Russia, Turkey, Poland: `config.json` → `countries.titles`; navo desh khali chhede umervo, vadhu ma vadhu 30 desh), moti apps na naam pehla: amuk apps khali thoda desh ni
  search ma j aave chhe. 28 Dec 2026 ni tapas: short drama na 1,200 naam bija 5 desh ma shodhta 160 evi apps mali je America ni search
  ma nahoti aavi, ane temathi 19 ne 1 lakh thi vadhu installs hata; 8 topics ma 13 desh mapya, temathi pehla 10 desh lagbhag badhi
  evi apps lave chhe. Pachhi bija 10 desh mapya: 7 topics na 80-80 naam thi chhupayeli 88 apps mali, temathi 31 khali chhella 9 desh ma.
  Darek desh potani jhadape aagal vadhe chhe (`countries.titlePace`: nano aankdo = jaldi): 28 Dec 2026 na run ma 1,000 naam e Bharat ma
  53 navi apps mali, Brazil ma 23, Vietnam, Indonesia, Korea ane Japan ma 13–17, baki na desho ma 0–8 (pan temathi amuk moti). Etle Bharat ma
  badha naam pehla 1–2 divas ma, bija desho ma pehla moti apps na. Badho round (lagbhag 4.3 lakh search) aashre 7 divas ma thay chhe.
  **Je naam koi desh ni potani bhasha ma chhe te tya sauthi pehla shodhay chhe** (`scripts/words.mjs` → `homesOf`: naam na akshar parthi
  ke topic na bija bhasha na shabd `find.local` parthi): 28 Dec 2026 e aava 2,970 naam thi 306 navi apps mali (Korean naam Korea ma: dar
  1,000 naam e 561), biji koi rite aatli nathi malti.
- **Topic na mukhya shabdo baki na 59 desh ma pan** (`find.quickTerms` × `countries.wide`, darek desh roj ek vaar; te desh ni bhasha na
  `find.local` shabdo pan, jem ke "calendario" Argentina ma): ek j desh ma moti app khali tena desh ni search ma j aave chhe (jem ke
  Malaysia nu calendar, Finland nu caller id).
- **Release tarikh bija desh na page parthi** (`countries.dates`: India, Indonesia, Japan, Brazil, Korea, Vietnam, Germany, UK, ane je desh
  ni search ma app mali te): Google "Released on" khali te desh ma batave chhe jya app release thai hoy. 28 Dec 2026 e dar 100 mathi 11
  apps (3,166) na page par tarikh nahoti, etle te New apps ma aavti nahoti; 1,312 ni tarikh aa desho ma mali, temathi 209 apps chhella 30
  divas ma release thayeli hati. Sauthi juni tarikh rakhay chhe (`scripts/discover.mjs` → `releaseDates`). Koi desh ma tarikh na hoy
  to te app na row ma `rd` (te divas) lakhay chhe ane 14 divas pachhi fari puchhay chhe.
- **Ek app nu bija desh ma biju naam**: amuk apps America ma "Deep Emotions" jevu naam rakhe chhe ane bija desh ma "Mini Drama: Big
  Emotions". America na page ma topic no shabd na hoy (ane topic mathi bahar kadhe tevo shabd pan na hoy), pan koi desh ni yaadi ma naam
  topic nu hoy to te desh nu page pan vanchay chhe (vadhu ma vadhu 2 desh: `scripts/discover.mjs` → `pageElsewhere`). Te page topic nu hoy to
  app te naam thi aave chhe, ane tyar pachhi tenu page te j desh nu vanchay chhe (row ma `cc`). 29 Dec 2026 e aavi 18 apps mali, sauthi
  moti 5.4 crore installs vali. Khali potani bhasha na page ma topic no shabd hoy (English page ma nahi) te apps `rules.allow` ma id thi.
- Vadhara na search shabd 8 bhag ma vaheechayela chhe: darek bhag no roj eno run (moto run ke 3 kalak vala run), ane GitHub run
  chuke ke modu kare to pachhi no run te bhag pehla shodhe chhe. Etle **darek search shabd roj ek vaar** shodhay chhe (mukhya, rank
  ane local shabd roj moto run ma, sauthi pehla; `scripts/slots.mjs`). **Nava topic ni, ane jeni vigat badli hoy te topic ni, badhi
  search ek j run ma** thay chhe.
- **Ketli jaldi (pramanik vaat):**
  - Navi app new-apps/movers chart ma (22 mathi koi desh ma; baki na desh roj ek vaar) ke topic na search ma dekhay to **lagbhag 3 kalak ni andar**
    page par aave chhe, uparant GitHub no 5–30 minute no vilamb.
  - Study ma badhi jhadap thi vadhti navi apps (3 divas ma 5K+ install) 1–3 divas ma te chart ma aavi gai hati.
  - **Khub nani apps** (5–50 install) khali roj na search, naam thi search ke developer na account thi male chhe.
  - Google no new-apps chart jawab na aape to page par ek line ni chetvani aave chhe; tyare khali search thi shodhay chhe.

## Roj na install: aa aankdo shu chhe

- Aa **Google no potano** install aankdo chhe (Play page par je "1B+" dekhay teno saacho aankdo). Google te darek app mate
  **divas ma lagbhag ek vaar** badle chhe (moti apps mate mota bhage 12–17 UTC, etle 17:30–22:30 India samay). Tracker darek
  3 kalake tapase chhe, etle kyo update kyare thayo te khabar pade chhe.
- Kyarek ek divas na install **be bhaag ma** aave chhe: moto bhaag, ane kalako pehla ke pachhi nano bhaag (0.1–10%). Ane
  kyarek moto bhaag 15 kalak sudhi modo aave chhe. Nano bhaag eklo "ek divas" ganato nathi (`scripts/play.mjs`,
  `evenDays`): je divas saamanya thi khub ochho hoy (30% thi niche) ane tena pachhi no ke pehla no divas lagbhag double
  hoy, te divaso ma install sarkha vaheche chhe; chhello divas haju adhuro hoy to te dekhato nathi. 23 Dec 2026 na data
  par tapasyu (490 apps, darek kalak): 4 divas thi gannati apps mathi pehla 81% no aankdo barabar hato, have 98% no.
- **Roj na install** = Google na be update vachche umerayela install ÷ **aakha divas** (1, 2, 3 …). Be update 15 kalak
  ke 30 kalak na antare dekhay to pan te 1 divas j chhe (kalak thi bhagvathi 60% sudhi khoto aankdo aavto hato).
  Google ek-be divas update na kare ane pachhi ekdam vadhare, to te install e divaso ma sarkha vaheche chhe.
  Google ek update ma aankdo vadhari ne 8 kalak ni andar thodo ghatade, to te update no vadharo ghatela aankda sudhi j
  ganay chhe (be vaar nahi). Update pehla na aankda thi pan niche jaay ane 8 kalak ma pachho vadhe, to vadharo te
  pehla na aankda thi j ganay.
- Google kyarek navo aankdo batavi ne thodi j minute ma pachho juno batave chhe (tena badha server par navo aankdo ek sathe nathi
  aavto; 28 Dec 2026: 3,600 mathi 60 apps). Te divas tyare **ganato nathi** (0 pan nahi): card ane chart pehla jeva j rahe chhe,
  ane aankdo pachho dekhay tyare te divas ma umeray chhe (`updatesOf`, `shownDays`).
- 19 Dec 2026 na data par chakasyu: 10K+ install vali 96–100% apps no aankdo divas ma barabar ek vaar badlayo, koi
  aankdo ghatyo nahi, ane badha desh ma e j aankdo.
- **Preinstalled apps** (phone ma pehlethi aavti: Google Photos, Samsung / ColorOS / Xiaomi Gallery, Google Calendar …)
  par page **"Preinstalled"** lakhe chhe. Aava apps no Google aankdo **nava phone sathe pan** vadhe chhe, khali Play Store
  parthi thata install thi nahi: Google Photos roj ~50 lakh, Google Messages ~60 lakh, ColorOS Gallery ~10 lakh (18–23 Dec
  2026). Etle aa aankdo "app pasand kari ne lidheli" loko no nathi. (Pehla ahi Google Photos na roj na ~18,600 lakhya
  hata te khota hata: te ek divas no khali nano bhaag hato.) Yaadi: topic file ma `preinstalled` (Google ni apps khali
  aa yaadi thi: Photos, Calendar, Messages …; Authenticator, Tasks jevi Play Store parthi levati apps nahi), ane
  `config.json` → `counts.preinstalledPrefixes` (phone company na package, jem ke `com.samsung.`, `com.coloros.`).
  Phone company ni je apps loko Play Store parthi le chhe (Xiaomi Home, Mi Fitness, Nothing X …) te
  `counts.notPreinstalled` ma chhe: te "Preinstalled" nathi. Navi aavi app dekhay to aa yaadi ma umero.
- **App details page no chart**: roj na install, by default chhella **30 divas**; filter: 60, 90 divas, 6 mahina, 1 varas,
  All time. Je divas no aankdo khabar nathi (tapas na thai) te khali rahe chhe; vaheecheyela divas alag dekhay chhe.
- **Card no roj no aankdo = chart na chhella 3 divas ni sarasari** (3 divas na hoy to jetla hoy tetla ni; aankda par mouse
  rakho to lakhelu chhe). "First" khali pehla maap na divaso par. Haju koi update nahi, ke khali nano bhaag aavyo chhe:
  aankdo nahi (andaaj "~"); 2.5 divas thi update nahi: 0 (card ane chart banne Google na chhella update no samay UTC ma
  lakhe chhe). Sort, rank, "rising" ane desh no andaaj e j aankdo vapre chhe.
  Nava roj na topic na **pehla 2 divas**: Google ni pehli gantari aave tya sudhi darek app andaaj "~" batave chhe (60 divas thi
  juni app: grey "avg" = release thi atyar sudhi ni sarasari), pachhi sacho aankdo aave chhe. 2 divas pachhi "~" fakt navi app mate.
  Chalu topic ma navi jodayeli juni app ne pan pehla 2 divas em j batave chhe (page nu `lateIn`); ghani apps ek sathe jodai hoy to
  list ni upar lakhelu aave chhe ke ketli apps na sacha aankda haju baki chhe.
- **Lambo itihas** `data/series.json` ma rahe chhe (`scripts/series.mjs`): darek app no darek divas no aankdo, kayam mate
  (git ma roj save; app tracker mathi jaay pachhi pan 90 divas). Page mate badhi apps no itihas 512
  bhegi file ma bane chhe (`site/h/<n>.json`, n = `series.mjs` `shardOf`; khali roj na topic ni apps; git ma nahi, Bunny par khali
  badleli file j upload thay chhe), etle hajaro apps hoy to pan upload jhadapi rahe chhe.
  Ek update ghana divaso par vaheechayo hoy to te `r` ma lakhay chhe (`[pehlo divas, ketla divas]`), jethi page bar na
  bhag saacha jane. `site/topics.json` → `hFiles` = aa build e `site/h` ma ketli file rakhi (`upload.mjs` Bunny parthi
  juni file khali tyare j kadhe chhe; `null` = `site/h` nu kaam na thayu).
  - **Pehli vaar commit**: `data/series.json` `data/ticks.json` na chhella 10 divas parthi bane chhe. Aa badlav main par
    **lagbhag 29 Dec 2026 pehla** pahonche to kai karvanu nathi. Moda pahonche to pan install gumata nathi: vachche na
    divaso no kul vadharo (Google no saacho aankdo) te divaso par sarkho vaheechay chhe (aachha bar). Darek divas no saacho
    aankdo joie to commit pehla: `git pull` (aakho itihas, shallow clone nahi), pachhi `node scripts/series.mjs --replay`
    (git ma save thayela `data/ticks.json` na badha version thi itihas fari banave chhe), pachhi commit.
    `data/series.json` delete kari ne fari **na** banavsho: tema juna divas jata rahe chhe. Run na log ma
    "had no count rows left" ni chetvani aave to pan aa j karo.
    `--replay` shallow clone par **chaltu nathi** (bhool kahe chhe, file badlati nathi: pehla `git fetch --unshallow`).
    Tracker mathi nikli gayeli app no itihas 90 divas juno na thay tya sudhi rahe chhe, roj na run jem j.

## Google Play parthi nikli gayeli apps

- App nu page **badha desh ma "not found"** aave (tracker 8 desh sudhi tapase chhe) tyare page par te app **dekhay chhe,
  pan alag card** sathe: chhella jaanita aankda (Total, rating, release, desh no andaaj …), roj na install nahi, chart kram nahi.
  - Pehli vaar na male: **"Not found on Google Play"** (haju pakku nathi).
  - Roj na mota run ma **3 divas sudhi lagatar** na male: **"Removed from Google Play"** (pakku).
  - "Too many requests" (429), "busy" (503), timeout ke biji bhool **kyarey** gani nathi. Ek sathe ghani apps "not found"
    aave (Google ni taklif) to te divas kai ganatu nathi. Fari male to app pachhi normal.
  - Fari male tyare, je divas te Google Play par **nahoti** te divas na install ganata nathi: app na details chart ma te
    divas **lal-rekha vala (hatched) "Not on Google Play"** dekhay chhe (`data/apps.json` / `data/apps-small.json` → app no `away`, chhella 20
    vaar sudhi; page ne `site/h/<appId>.json` → `away`).
  - Fari male tyare aankdo badlayelo hoy to te update **chhelli "not found" tapas pachhi** ganay chhe (biji UTC tarikhe
    male to te tapas na pachhi na divas thi), je divas badhi tapas ma app nahoti te divas par kyarey nahi.
  - Na maleli app (haju pakku nathi) **darek roj na run ma** tapasay chhe, jyare sudhi pakku (3 run) na thay ke fari na
    male, bhale biji rite te "stale" thati hoy.
  - Upar ni aankda ni patti (strip) ane "Removed" tab ma be aankda alag: **removed** (pakku) ane **not found** (haju tapas chale
    chhe). Pakki kadheli app 7 divas pachhi "All apps" ni yaadi ma Google Play vali apps ni pachhal jaay chhe (Removed
    tab ma rahe chhe).
- **Google kaaran nathi aapti**: suspend, developer e kadhi, ke amuk desh ma band: tracker farak kahi shakto nathi.
- Kadheli app 30 divas sudhi roj, pachhi athavadiye ek vaar fari tapasay chhe; **365 divas** pachhi bhulay chhe
  (`config.json` → `defaults.forgetRemovedAfterDays`). Ek-vaar na topic ma refresh vakhte na maleli app pan e rite rahe
  chhe: page par "Not found on Google Play since the look of …", ane **3 refresh lagatar** (12 kalak ke vadhu na antare)
  na male tyare "Removed". Ek-vaar no topic khali Refresh vakhte j fari tapasay chhe.
- Page aa apps ni alag yaadi (removed) ane darek topic ma ketli chhe te batave chhe (`site/topics.json` → `gone`, temathi pakki
  kadheli `goneSure`).
  Kod: `scripts/gone.mjs`.

## Store listing (icon, screenshots, custom listing)

App details page par "Daily installs" pachhi **Store listing** vibhag (khali roj na topic ni apps mate). **Moti apps** (1 lakh+ install, ke
60 divas thi navi ane 1,000+ install) nu listing tracker sachve chhe ane desh pramane tapase chhe, jem niche lakhyu chhe. **Nani app** nu listing page kholo
tyare Google Play mathi aave chhe (Search na program thi): hamna nu listing, desh ni sarkhamani ane itihas vagar.


- **Upar ni line**: "Custom listings in 3 of 12 countries" / "Same listing in 8 countries" / "Main listing only so far" /
  "Not available in the checked countries", tapas ni tarikh (desh alag alag divase tapasaya hoy to pehli ane chhelli,
  jem ke "Checked 13 Dec – 20 Dec"), aavti puri tapas ane main listing ni **default bhasha**. Google Play mathi hati
  gayeli app nu chhellu listing dekhay chhe, aavti tapas nahi.
- **Taaran (bullets)**: tool pote lakhe chhe, code na niyam thi (AI nahi, 0 token):
  - kaya desh ma custom store listing chhe ane kaya desh ma main listing;
  - darek custom listing ma main thi shu alag chhe, mahatva na kram ma: naam, icon, screenshots, short description,
    feature graphic, video, description, bhasha (jem ke "United States: new title …, new icon, 24 screenshots (none
    shared with the main listing) …");
  - custom listing ma sauthi vadhu shu badlay chhe ("Changed most in its custom listings: icon (3 of 3) …");
  - chhella 30 divas ma dekhayela listing badlav (tarikh = tapas ma pehli vaar dekhayo te divas);
  - main listing ni default bhasha. Jem ke Bangla Calendar: Bangla. English version na hoy to English vala ne Google nu
    translation dekhay chhe, ane page mool bhasha nu short description pan batave chhe.
- **Desh na button**: Main (koi desh nahi; khali jyare te main listing batave) + darek tapaselo desh. Akshar (A, B, C) =
  custom listing; sarkho akshar = sarkhu listing.
  Button dabavo etle te desh nu listing card dekhay chhe.
- **Listing card**: icon, naam, short description, bhasha, kyare thi dekhay chhe, description ketla akshar nu, main thi shu
  alag chhe, feature graphic (promo video hoy to te panel ma j chale chhe) ane **screenshots** (Phone / Large screen / Watch).
- Niche **All countries** (desh pramane table) ane **Listing changes** (badlav no itihas).

Data kevi rite aave chhe:

- Roj na run ma install aankda mate app nu page pehla thi aave chhe; temathi j listing pan levay chhe, **vadhara request
  vagar** (saamanya rite US nu listing).
- Biija desh varafarti tapasay chhe (**sweep**): darek app mate `config.json` → `listing.countries` na 12 desh, app na
  Top Free chart na desh (kul vadhu ma vadhu 16), ane "koi desh nahi" (`gl=zz`, niche juo). Roj 1,000 ke
  tethi vadhu install vali app dar 7 divase (pachhi thi moti thayeli app pan), baki dar 21 divase.
  Kram: sauthi pehla jeni default bhasha kadi na vanchai hoy te apps nu ek-ek page (niche "Default bhasha" juo), pachhi
  jena roj na listing ma badlav dekhayo te apps (tapas na j divase, tapas pachhi dekhayo hoy to bija divase), pachhi kadi
  na tapaseli apps (moti pehla), pachhi jemno samay thai gayo te.
- Maryada: moto run ma review pachhi vadhu ma vadhu 20,000 page / 8 minute (ek request ma 100 page; `config.json` → `listing`). Dar
  3 kalak vala run ma listing tapasatu nathi (`listing.quickPerRun` 0): `data/listings.json` moti file chhe, ane roj ek j vaar badlay
  to repo dhime vadhe chhe.
- Google "too many requests" (429) ke "busy" (503) kahe to te run ma khali listing ni tapas atke chhe; run nu baaki kaam
  chale chhe ane run fail nathi thato.
- Ek desh nu page vaarvaar na khule (ke tenu listing vanchay nahi) to app bija divase tapaseli ganay chhe; te desh nu
  junu listing rahe chhe. Koi page j na khule (network) to kai tapaseli ganatu nathi.
- Run na mota bhag na page (70% thi vadhu ane 30 thi vadhu) "not found" kahe to te Google ni khaami ganay chhe: te
  "not available" tarike save nathi thata, listing ni tapas atke chhe ane apps pachhi fari tapasay chhe.
- Ek badlav (jem ke navu naam) badha desh ma dekhay to **Listing changes** ma te ek j line ma dekhay chhe (badha desh
  sathe, pehla dekhayo te divas).
- **Main listing** vaanchan na kram pramane nakki thay chhe (darek vaanchan ne kram number male chhe): je desh pehla
  main listing batavtu hatu ane have biju batave, ke kadi na joyelu listing dekhay, tyare Main badlay chhe. Google
  badha desh ma ek sathe nathi pahonchtu: koi desh pachhal hoy (junu listing batave) ane biju desh te j divase ke
  aagla divase haju Main batave, to Main nathi badlatu. "Seen since" = je tapas ma Main aavtu dekhayu te divas (tapas
  vachche aavyu hoy to thodo modo). Durlabh kissa: listing thoda kalak mate badlai ne pachhu aave ane ek desh ghano modo
  (8-10 kalak) hoy, to Main ketlak divas junu listing batavi shake; pachhi ni tapas ma pachhu sachu thai jaay chhe.
- **Custom listing kevi rite oolkhay chhe**: Play page ma ek chhupo listing id hoy chhe: `0` = main listing, biju koi pan =
  custom listing. Andaaj nathi.
- **"Koi desh nahi"**: Google te page, request je desh thi aave te desh nu aape chhe. GitHub na machine thi te US nu page
  aave chhe (pehla run ma 67 ma thi 67 apps ma te US jevu j hatu). US ma custom listing hoy to te pan custom
  listing batave chhe; tyare page par Main button nathi aavtu, Listing changes ma "No country" nathi lakhatu (US ni
  line e j badlav kahe chhe), ane conclusion main listing vala desh batave chhe ke "No checked country shows the main
  listing: nothing to compare with." lakhe chhe.
- **Default bhasha**: ek evi bhasha (`hl=gsw`) ma page mangay chhe jema koi app nu listing nathi hotu; tyare Google mool
  (default) bhasha nu listing aape chhe, translation vagar. "Koi desh nahi" nu page main listing na hoy (US ma custom
  listing), to je tapaselo desh main listing batave tya `hl=gsw` thi ek vadhu request thay chhe. Te na chale, ke app
  aa niyam pehla tapasai hoy, to aavta run ma app dith ek request (sweep dith ek j vaar, `dk`; Google "too many
  requests" kahe to te vaar ganati nathi). Aa request kadi koi desh ne "not available" nathi banavti. Bhasha kadi na
  vanchai hoy to page lakhe chhe: "Main listing default language: not read yet" (main listing dekhay chhe; aavta run
  ke aavti tapas ma vanchashe) ke "not known" (koi tapaselo desh main listing nathi batavto). Pehla vanchayeli bhasha
  hoy to te j dekhay chhe. Durlabh kissa: US ma custom listing hoy ane main listing English vagar ni bhasha ma hoy (jem
  ke Japanese), to tena mool short description no badlav **Listing changes** ma nathi aavto (desh na page ma
  Google nu translation badlay chhe, pan te Google pote pan badle chhe, etle tene badlav ganatu nathi); page par navu
  mool lakhan dekhay chhe, pan "seen since" junu rahe chhe. Pehla run ma 55 ma thi 1 j app ni default bhasha
  English na hati.
- **Icon**: custom listing ma icon nu link alag hoy pan chitra e j hoy evu bane chhe. Tracker nana (64 px) chitra
  sarkhave chhe (run dith vadhu ma vadhu 30 jodi); sarkhu hoy to "new icon" nathi ganatu.

Je **nathi** dekhatu (koi pan bahar thi joi shaktu nathi):

- Google Ads, search keyword, khas link (`&listing=`) ane juna (inactive) user mate na custom listing, ane store listing
  experiments (A/B test). Page ni niche aa note chhe.
- Ek-vaar na topic ni apps nu listing tapasatu nathi: page par note aave chhe.
- Aakhu description save ke batavatu nathi: khali tenu lambai ane farak padyo ke nahi.
- Screenshot na group (Phone / Large screen / Watch) andaaj chhe: Google nu web page device nathi kahetu.

Kod: `scripts/listing.mjs` (`scripts/listing.test.mjs`). Data: `data/listings.json` (darek app ek line), page mate
`site/l/<appId>.json` (git ma nahi, khali Bunny par).

## Samay-patrak (India samay)

| Samay (India) | UTC | Kaam |
|---|---|---|
| 03:47 | 22:17 | Roj no moto run: badhi apps, chart, search, review ane install aankda |
| 09:47 | 04:17 | Navi apps + install aankda. Jo aagla divas na 16:17 UTC pachhi moto run na thayo hoy (04:17 pehla na 12 kalak) to aa moto run kare chhe (backup) |
| 06:07 | 00:37 | Market (alag kaam: ~3 minute overall, pachhi ~10-15 minute badhi category). Pachhi dar kalake 17:07 (11:37 UTC) sudhi ane topic na darek run pachhi: tapas baki hoy to kare, pachhi khali modi apps (~2 minute); kai karvanu na hoy to turant puru |
| topics na darek run pachhi | | After call ni tapas (alag kaam: saamanya rite adadhi minute) |
| 06:00 | 00:30 | Search ma mali apps na install (Cloudflare par, GitHub vagar); modi apps 3-3 kalake fari, 17:30 sudhi |
| 06:47, 12:47, 15:47, 18:47, 21:47, 00:47 | 01:17, 07:17, 10:17, 13:17, 16:17, 19:17 | Navi apps + install aankda. Jo chhella 24 kalak ma moto run na thayo hoy to aa moto run kare chhe |

- GitHub kyarek 5–30 minute modu chalave chhe, ane bhare samaye 3–9 kalak modu ke run j chhodi de chhe (19 Dec 2026 e
  4 mathi 2 run chhuti gaya). `daily.yml` ma **darek samay ni potani `cron` line** chhe: GitHub ek line no pachhi no samay
  te line no modo run shuru thay pachhi j jue chhe, etle 6 samay ek line ma hata tyare (29 Dec 2026 sudhi) 6 ne badle 2–3
  run j thata. Etle 22:17 no moto run chuke to pachhi no pehlo run te kare chhe: saamanya rite 01:17 no
  run (chhella 24 kalak ma moto run na thayo hoy to), te pan chuke to 04:17 no run (12 kalak no niyam), pachhi 07:17 vagere.
- 22:17 no run moto run kare chhe, sivay ke 20:17 UTC pachhi j moto run thayo hoy (koi 3 kalak vala run e te karyo,
  ke hathe chalavyo, ke code push e data lidho; GitHub 22:17 na run ne modo chalave to pan): tyare te fari nathi karto.
  Ethi vahelo moto run hoy to 22:17 no run teni jagya le chhe (12 kalak ni andar), etle be aankda vachche 12 kalak thi
  ochho antar nathi rehto ane aankda pachha lagbhag 22:17 e aavi jaay chhe. Pan koi topic hamna j "daily" karyo hoy ane
  teno pehlo run baki hoy, to 22:17 no run hamesha moto run kare chhe (page no jawab kahe chhe tem: lagbhag 03:47 India).
  04:17 no run pan potana samay thi gane chhe: GitHub tene modo chalave to pan, saamanya rat pachhi te fari nathi karto.
- Google moto run ne atkave (data save na thay) to pan te run nu baki kaam (navi apps, install aankda, page upload)
  chale chhe, ane pachhi na 3 kalak vala run (dar vakhte navu computer) fari prayatn kare chhe. GitHub ma 22:17, 04:17,
  code push ane hathe chalavelo run tyare laal (failed) dekhay chhe; biija 3 kalak vala run khali chetavni (warning) muke
  chhe, pan data 36 kalak juno thay tyare (ane pachhi roj te j samaye) pachhi na 6 kalak na run (ek ke be) pan laal
  dekhay chhe, etle lambi atak saamanya rite roj laal dekhay chhe (GitHub te run pan chhode to j nahi).
- Code push par (file badlo tyare) page fari bane ane upload thay chhe, pan navi apps ni shodh ke install aankda nathi
  levata (minute bachava); te aagla 3 kalak na run ma thay chhe. Nava topic ne "on" karo tyare moto run turant chale chhe.
- Khali page (`site/index.html`) badlay to te alag kaam chhe (`.github/workflows/page.yml`): 1-2 minute ma chadhi jay chhe, koi data
  run chaltu hoy to pan teni rah joya vagar. Data na run ane topic request upload karta pahela ane pachhi main nu chhellu page lai le
  chhe, etle juno page paachho kyarey nathi aavto.
- Roj na topic ni vigat **Manage → Edit** thi badlo tyare te request pote dar 3 kalak vali tapas tarat chalave chhe (`daily.yml`,
  `pass=quick`): moto run nathi thato, ane 24 kalak ma moto run na thayo hoy to j te run moto bane chhe.
- Roj 200 thi ochha install vali apps (ane jena roj na install haju khabar nathi ane 1 lakh thi ochha kul install) no
  aankdo divas ma tran vaar levay chhe (moto run ma, ane pachhi dar 9 kalake: saamanya rite 07:17 ane 16:17 UTC na run
  ma); baki badhi apps dar 3 kalake (minutes bachava). 12 kalake (be vaar) leta, Google no update ek divas 10:17 pehla ane
  biji divas pachhi thay to te divas no aankdo adadho dekhato.

## Page parthi navo topic (ek vaar ke roj)

**New topic** ane **Manage** button khali malik na login ma dekhay chhe (bija badha ne nahi). GitHub pan khali repo na owner nu
issue sweekare chhe. Bija badha ne te jagya e **Request topic** dekhay chhe: te topic nu naam (ane joie to be line) lakhi ne malik ne
request mokle chhe (niche "Topic requests" juo).

1. Page par upar jamni baju **+ New topic** dabavo ane bharo: naam, Google Play search na shabd (1–8, `,` ke `;` thi
   alag), app na naam ma hova j joie evo shabd (jem ke "file"), bahar rakhva na shabd (jem ke "vault, hide"), ane 30 divas thi juni
   apps ne ochha ma ochha ketla install joie (pehla thi "Any size" = badhi). Pachhi pasand karo: **ek vaar** (One-time look) ke
   **roj** (Competitor – track daily).
2. Page GitHub par ek bharelu issue khole chhe (title `[tracker] New topic: ...`). Tame (repo na owner) "Submit new
   issue" dabavo. Page ma koi password ke token nathi; khali owner nu issue j chale chhe.
3. GitHub (`.github/workflows/topic.yml`) topic banave chhe, Google Play par ek vaar jue chhe, page update kare chhe ane
   issue par jawab lakhi ne issue bandh kare chhe. Kai khotu hoy (shabd, naam, koi app na male) to jawab ma kaaran aave.
   Pehli look ma ek pan app topic ma na rahe to ek-vaar no topic save nathi thato (kaaran sathe); roj no topic save thay chhe
   ane roj na run navi apps shodhta rahe chhe.
4. Samay: ek vaar ni look **lagbhag 3–10 minute** (Google "too many requests" kahe to 20 minute sudhi), ane etla j
   GitHub minute. Test (28 Dec, "File manager"): 1,429 apps, 172 Google Play request, 3 minute (19 Dec ni juni rite: 139 apps).

**Games no topic** (jem ke "arrow game"): Google na jawab ma mota bhag ni games hoy to topic khali games le chhe
(`rules.games`), nahi to khali apps. "game" shabd naam ma hovo jaruri nathi: "arrow game" lakho to "Arrows" ane "Arrow Puzzle"
aave chhe; ane jena naam ma shabd na hoy pan app id ane description ma hoy ("Amaze GO!") te pan (`rules.byId`). "game booster"
jeva shabd (apps) app no j topic rahe chhe.

**Ek vaar (Once)**: khali hamna ni maahiti mate (temporary). Roj na run ma nathi aavto, etle roj na GitHub minute nathi
vaparta. Page par "Refresh" thi navi look thay chhe; be look vachche Google e install no aankdo badlyo hoy to roj na
install dekhay chhe, nahi to andaaj (kul install / umar).

**Roj (Daily)**: competitor tarike roj track. "Track daily" thi (ke umerti vakhte Daily pasand karo to) topic roj na run
ma aave chhe. Darek roj na topic thi **roj lagbhag 3–15 GitHub minute** vadhe chhe (andaaj, dar 3 kalake tapas sathe:
Gallery ~7, Calendar ~16, message ~6; badha 8 topic = roj ~90 minute). Repo public chhe etle minute mafat chhe (niche juo).

- "Stop daily": topic roj na run mathi nikle chhe; page par teno hamna no data (frozen) rahe chhe, ane apps no itihas
  save rahe chhe (pachhi "Track daily" karo to tya thi aagal vadhe).
- "Remove": topic ane teni look (`data/once/<id>.json`) kadhi nakhe chhe (chhello topic, ke chhello roj no topic, kadhi
  shakato nathi; "Stop daily" pan chhella roj na topic par nathi).
- "Edit": topic ni vigat badlo (niche "Topic ni vigat badalvi" juo).
- Aa badha button page par **Manage** ma chhe (ek vaar na topic par "Refresh" ane "Track daily" upar ni patti ma pan).
  Darek button GitHub par bharelu issue khole chhe; "Submit new issue" dabavo. Jya sudhi kaam chale tya sudhi page par
  tabs pase nani "being added / refreshing ..." chip dekhay chhe; page jate navo data lai le chhe.
- Request chalu hoy tyare te topic na button ni jagya e **Send again** (GitHub par issue banavyu j na hoy to fari mokalo)
  ane **Forget** (request bhuli jao) dekhay chhe, jethi bhool thi be request na jaay.
- Tracker e request na kari shake (refuse ke fail) to page par kaaran sathe note aave chhe ("... was not done: ...") ane
  issue ni link. Aa mate workflow darek request nu parinaam Bunny par `requests.json` ma lakhe chhe (chhella 30; darek
  issue ma `ref:` line page ni request ne olkhe chhe). Be request ek sathe puri thay to kyarek ek note na pan aave;
  tyare chip 3 kalak pachhi "Not ready? Check the request on GitHub" batave chhe.
- "Stop daily" karo pan topic ne hju roj no data malyo j na hoy, to page tena chhella look na apps j rakhe chhe.
- Niyam: naam 2–40 akshar, darek shabd 2–40 akshar; akshar, ank, space ane `& ' . + - / : ! ? ( )` j chale (`,` `"`
  emoji vagere nahi: page tya j kahe chhe); vadhu ma vadhu 30 topic.

### Topic ni vigat badalvi (Manage → Edit)

1. **Manage** ma topic ni same **Edit** dabavo. Form ma hamna ni vigat bhareli hoy chhe: naam, Google Play search na shabd, title ma hova
   joie te shabd, bahar rakhva na shabd, ane juni apps no size. Joie te badlo.
2. **Continue on GitHub** dabavo ane GitHub par "Submit new issue" (title `[tracker] Edit topic: ...`). Issue ma khali badleli vigat j
   hoy chhe: jeni line nathi te em j rahe chhe, khali line (`exclude:`) = te shabdo kadhi nakho.
3. GitHub topic ni file badle chhe ane tarat tapas chalave chhe (`daily.yml`, `pass=quick`): topic ni badhi search fari thay chhe, navi apps
   umeray chhe, ane je apps nava niyam ma nathi baisti te nikli jaay chhe. Lagbhag adadhi kalak. Ek-vaar no topic hoy to te j request
   ma navi look levay chhe.

- Topic nu naam badle to pan teno address (`topics/<id>.json`, link) e j rahe chhe, etle itihas rahe chhe.
- Gallery, Calendar jeva hathe banavela topic ma "title na shabd" khali hoy to hathe lakhela niyam chale chhe (form ma te lakhelu chhe);
  shabd umero to te vali apps **pan** aave chhe.
- Kai badlayu na hoy, ke naam bija topic nu hoy to request refuse thay chhe (kaaran sathe). Bija login ma Edit dekhatu nathi.

## Navo topic kevi rite umervo

1. Claude ne kaho, jem ke: "Notes apps no navo topic umero" (shu joie ane shu nahi te pan lakho).
2. Claude `topics/<id>.json` banavshe (shodh na shabd, niyam, size), ane Google Play par **dry run** karshe
   (`node scripts/topic-check.mjs <id>`, koi file badlatu nathi): kai apps aave ane kai bahar jaay, mota udaharan sathe.
   Tame list joi ne "OK" kaho.
   Games no topic hoy to `rules` ma `"games": true` (te vagar badhi games bahar rahe chhe); udaharan: `topics/arrow.json`.
3. Pachhi file ma `"on": true` ane `"track": "daily"` (`"once"` hoy to topic roj na run ma nathi). Pehlo moto run te
   topic ni hamna ni apps ne "base" tarike umere chhe (te "Found today" ma nathi ganati), pachhi navi apps roj ganay chhe.
4. Darek nava roj na topic thi moto run lambo thay chhe (niche juo; public repo ma minute mafat chhe).
   Page (Manage, New topic, Track daily) ane issue no jawab andaaj batave chhe.

## GitHub minutes

- Repo **public** chhe (`config.json` → `"publicRepo": true`): GitHub na minute **mafat ane anlimited** chhe, etle
  roj na topic ni koi minute-maryada nathi. (Private repo ma mahine 2,000 free minute hoy; 8 topic ~2,200 vapre.)
- GitHub nu kaam: crawling chalave te computer (Google Play par jaay, data bhego kare, ganatri kare, Bunny par upload
  kare). Bunny: page ane data rakhe ane batave. Saachi maryada have Google ni chhe ("too many requests"), ane ek run
  130 minute ni andar puro thavo joye (moto run: 8 topic ane 16,000 apps sathe 36 minute, uparant upload; 28 Dec 2026).
- Minute bachava: ek request ma 100 app na page ke 20 search, nani apps no aankdo divas ma tran vaar, 3 kalak vala run ma navi apps ni
  shodh vadhu ma vadhu 24 minute, desh na andaaj mate review vadhu ma vadhu 4 minute roj
  (`config.json` → `geo.reviews.maxMinutes`). 120 divas sudhi koi list ma na dekhayeli ane roj 100 thi ochha install vali
  app no data bhuli javay chhe (`defaults.forgetAfterUnseenDays`).
- Google "too many requests" kahe to tracker thobhe chhe (1, 2, 3, 4 minute) ane pachhi dhimo chale chhe. To pan
  badha search ke badha chart fail thay to moto run atke chhe (te no data save nathi thato; pachhi na 3 kalak vala run,
  pehla 01:17, fari prayatn kare chhe, ane run nu baki kaam chale chhe). List request mate vadhu ma vadhu 40 minute (`config.json` → `discovery.listMaxMinutes`), app page 56 minute sudhi.
- Vadhu bachava: juni apps ni size vadharo, ke search shabd ochha karo (**Manage → Edit**).
- Store listing ni tapas: khali moto run ma, vadhu ma vadhu 8 minute (20,000 page, 200 request); roj nu listing app page mathi j
  aave chhe, vadhara request vagar (upar "Store listing" juo).
- Ek-vaar (Once) na topic roj na minute nathi vaparta: khali umerti vakhte ane "Refresh" vakhte ~3–10 minute.
- Andaaj (`scripts/requests.mjs` → `minutesOf`): page ane issue no jawab roj na minute batave chhe. Public repo ma maryada
  nathi; repo pachhi private karo to `"publicRepo": false` karo, tyare 2,000 (ke `minutesBudget`) thi vadhu thay evo roj no
  topic refuse thay chhe.
- Moto run Google Play ni bandhi samay maryada ma badha search na kari shake to run ma `::warning::Not all searches were
  made` aave chhe (te divase ketlik navi apps modi male).

## Files

| File | Kaam |
|---|---|
| `config.json` | Badha topic na common setting: desh, navi apps ni shodh, Rising/Stable niyam, Bunny, desh no andaaj (`geo`) |
| `topics/<id>.json` | Ek topic: naam, kram, shodh na shabd, shuddh-topic niyam, size, preinstalled apps |
| `scripts/topics.mjs` | Topic na niyam (app topic ma chhe ke nahi, ane kem); `scripts/topics.test.mjs` hath thi chakaseli apps par test |
| `scripts/discover.mjs` | Navi apps ni shodh (new-apps chart, movers chart, search, naam thi search) |
| `scripts/batch.mjs` | Google Play ne ek request ma ghanu puchhvu (20 search, 100 app na page, 10 chart, 40 account), ane request vachche no gap; `scripts/batch.test.mjs` |
| `scripts/apps.mjs` | Followed apps ni be file (moti ane nani) ek sathe vanche ane lakhe; `scripts/apps.test.mjs` |
| `scripts/words.mjs` | Lakhela shabd mathi niyam (topic request ane Edit mate) |
| `scripts/topic-check.mjs` | Dry run: ek topic na niyam Google Play par tapase (kai apps aave, kai bahar), koi file badlatu nathi |
| `scripts/collect.mjs` | Roj no moto run: Google Play mathi data |
| `scripts/quick.mjs` | Darek 3 kalake: navi apps + install na aankda (`data/ticks.json`) |
| `scripts/ticks.mjs` | Google na aankda na update parthi roj na install; `scripts/ticks.test.mjs` tena test |
| `scripts/series.mjs` | Roj na install no lambo itihas `data/series.json` (darek app, darek divas) ane page ni `site/h/` file; `scripts/series.test.mjs` |
| `scripts/gone.mjs` | Google Play parthi nikli gayeli apps (not found, removed, kyare bhulvi); `scripts/gone.test.mjs` |
| `scripts/listing.mjs` | Store listing: Play page mathi listing (icon, screenshots, naam, bhasha, listing id), desh pramane tapas (sweep), icon sarkhamani ane page nu taaran; `scripts/listing.test.mjs` |
| `scripts/build.mjs` | Page no data: `site/topics.json` (topic list), `site/t/<topic>.json` (darek topic ni apps), `site/h/<n>.json` (512 file: badhi apps no roj na install no itihas) ane `site/l/<appId>.json` (ek app nu store listing ane taaran) |
| `scripts/upload.mjs` | Page ane data BunnyCDN par mukhe chhe, khali badleli file (Bunny no SHA-256 checksum); `index.html` = nani shell, page = `app.js?v=...`, jethi CDN cache juno page na batave; `scripts/shell.mjs`. `scripts/upload.test.mjs` |
| `scripts/geo.mjs` | Desh pramane install no andaaj; `scripts/geo.test.mjs` tena test (`npm test`) |
| `scripts/market.mjs` | Market: roj ek vaar 22 desh na chart (overall ane 52 category) ane ~54,000 apps na aankda, tena list ane page file (`m/` Bunny par, category ni `m/c/`, removed apps ni `m/r/`); `scripts/market.test.mjs` |
| `scripts/bunny.mjs` | Bunny par file vanche ane lakhe, folder ni file list (Market ane `usage.mjs` mate) |
| `scripts/usage.mjs` | Aa panel Bunny par ketli jagya vapre chhe (`u.json`, malik na "Storage & cost" mate); `scripts/usage.test.mjs` |
| `scripts/country.mjs` | Developer na Play Console account no desh, topics ni badhi apps mate (`data/dev-country.json`), divas ma ek vaar; `scripts/country.test.mjs` |
| `scripts/aftercall.mjs` | Kai app ma after call screen chhe tena niyam (permission, description, screenshot na shabdo); `scripts/aftercall.test.mjs` |
| `scripts/aftercall-job.mjs` | Te tapas nu roj nu kaam, topics ane Market ni badhi apps mate (`ac/` Bunny par) |
| `scripts/play.mjs` | Google Play ne puchhvani rit: app na aankda ane listing, search, account (Market ane Search banne vapre chhe) |
| `cloudflare/search.mjs` | Search no program (Cloudflare Worker): live search, account, ek app, 24 kalak sachavvu, roj rate install ganva, removed apps ni nondh; `cloudflare/search.test.mjs` |
| `cloudflare/ads.mjs` | Marketing sources: ek app ni ads, teni company ane events (Search na program no bhag), khali click par; `cloudflare/ads.test.mjs` |
| `cloudflare/logins.mjs` | Logins, Activity, Topic requests ane company na naam no program (Cloudflare Worker); `cloudflare/logins.test.mjs` |
| `cloudflare/read.mjs` | "Get its Google ads" button ane "Ads" page ni line: je company yaadi ma nathi teni ads ek vaar vanche; `cloudflare/read.test.mjs` |
| `cloudflare/who.mjs` | App ni pachhal bija kaya company hoy shake: developer na naam no advertiser Google ma na hoy tyare naam shodhe chhe; `cloudflare/who.test.mjs` |
| `cloudflare/many.mjs` | "Ads" page: lakheli line samje, line ma muke, company o ni yaadi ane ek company nu panu aape; `cloudflare/many.test.mjs` |
| `cloudflare/company.mjs` | Ek company ni badhi ads ek vaar bhegi kare: badhi sathe ane darek app ni (D1 ma `cos`, `coads`) |
| `cloudflare/preview.mjs` | Google ni ad-preview file mathi app, text, video ke photo vanche (file ne chalavtu nathi, khali text tarike vanche chhe) |
| `cloudflare/testing.mjs` | Test mate banavti ad library ane banavtu tool (Cloudflare ma jatu nathi) |
| `cloudflare/deploy.py` | Aa be program Cloudflare ma muke chhe (`logins` ke `search`); key repo ma nathi |
| `site/index.html` | Tool nu page |
| `site/flags/` | Desh na dhvaj na nana chitro ([flag-icons](https://github.com/lipis/flag-icons), MIT licence; Windows ma dhvaj na akshar nathi) |
| `data/apps.json` | Followed apps: moti apps (1 lakh+ install, ke 60 divas thi navi ane 1,000+ install), darek app na topic, kyare ane kyathi mali |
| `data/apps-small.json` | Baki ni followed apps (nani), e j rite |
| `data/dev-country.json` | Darek app na developer na account no desh (be akshar; "" = Google Play desh aaptu nathi); khali desh, sarnamu nahi |
| `data/listings.json` | Store listing: darek app (ek line) na desh, listing na version (image link, naam, short description, bhasha) ane badlav no itihas |
| `data/seen.json` | Tapaseli pan topic ma na aaveli apps (45 divas yaad, fari tapasvani jarur nahi), ane topic mathi nikleli apps kyare mali hati (`left`, 1 varas) |
| `data/ask.json` | (hoy to) Apps na id je aavta 3 kalak vala run ma ek vaar tapasva chhe, naam game te hoy: `{ "app id": ["desh", "topic id", ...] }`. Tapasai jaay etle file ma thi nikli jaay chhe |
| `data/topics-state.json` | Darek topic kyare sharu thayo, tena niyam/search shabd ni chhaap (badlay to tracker jaane chhe), off kyare thayo |
| `data/` (baaki) | Itihas: install aankda, chart kram, desh no andaaj. Roj GitHub pote save kare chhe. |
| `data/archive/` | Topic niyam pachhi bahar kadheli gallery apps no juno data (jarur pade to paachhu laavi shakay) |
| `.github/workflows/daily.yml` | Roj nu ane dar 3 kalak nu automatic kaam (page na data file `site/t` git ma roj ek vaar save thay chhe) |
| `.github/workflows/page.yml` | Page (`site/index.html`) badlay tyare tene turant BunnyCDN par mukhe chhe |
| `.github/workflows/market.yml` | Market nu roj nu kaam (24 kalak ma ek vaar) |
| `.github/workflows/aftercall.yml` | After call ni tapas, topics na darek run pachhi |
| `.github/workflows/topic.yml` | Page parthi aavela topic request (issue): navo topic, Edit, Refresh, Track daily, Stop daily, Remove; jawab issue par |
| `scripts/request.mjs` | Ek topic request chalave (issue vanche, tapase, files lakhe); `scripts/requests.mjs` request na niyam ane navo topic file banave |
| `scripts/look.mjs` | Ek topic par ek vaar ni look (search, chart, app page), vadhu ma vadhu 20 minute |
| `scripts/once.mjs` | Look no data (`data/once/<id>.json`) ane page mate tena aankda; `scripts/once.test.mjs`, `scripts/requests.test.mjs` test |
| `data/once/<id>.json` | Ek-vaar (ane "Stop daily" karela) topic ni chhelli look: apps, chhella 2 install aankda, chart kram |

## BunnyCDN setup

1. `config.json` ma `bunny.storageHost` (jem ke `sg.storage.bunnycdn.com`), `bunny.storageZone` ane `bunny.siteUrl` bharo.
2. GitHub → repository → Settings → Secrets and variables → Actions → **New repository secret**
   - Name: `BUNNY_STORAGE_PASSWORD`
   - Secret: Bunny storage zone no password (FTP & API Access). **Account API key nahi.**

Password vagar pan data roj save thay chhe; khali Bunny upload chhodi de chhe.

### Potanu subdomain: appstore.helsyreports.com

- Cloudflare (zone `helsyreports.com`) ma CNAME `appstore` → `appstorehelsy-tracker.b-cdn.net`, Proxied.
- Bunny pull zone `appstorehelsy-tracker` → Hostnames ma `appstore.helsyreports.com`. Bunny SSL ni jarur nathi:
  SSL Cloudflare aape chhe (zone nu SSL mode "Full").
- `config.json` nu `bunny.siteUrl` aa address chhe: topic request na jawab ma aa link jay chhe.
- Cloudflare `app.js` ane icons ne cache kare chhe. `app.js` nu address dar badlav par navu hoy chhe, etle navu page
  turant male chhe; `index.html` ane JSON files Cloudflare cache nathi kartu.

**Login (Cloudflare Access).** Zero Trust (team `helsy`) → Access → Applications → **PlayStoreSPY panel**: aakhu
`appstore.helsyreports.com` login pachhal chhe. Login khali email code (One-time PIN) thi, 24 kalak sudhi chale
(app nu "Session Duration" 24h; Cloudflare no saamanya global session pan 24h), pachhi navo code.
Kona email chale te policy **PlayStoreSPY panel (allowed emails)** ma chhe (sharuat ma dom panel nu list copy karyu
hatu, pachhi email umerya; dom nu list badlay to aa nathi badlatu). Email umervu ke kadhvu hoy to te policy ma badlo.

- **Page par**: upar jamni baju gol button = kaya email thi login chhe, kyar thi, ane **Log out** (te email nu login biji
  panel mathi pan puru thay chhe; Cloudflare ma alag alag logout nathi).
- Page khullu rakhyu hoy ane login puro thay to page pote login page par jaay chhe (10 minute ni andar, ke page par
  paachha aavo tyare). Page potani darek request `X-Requested-With` header sathe mokle chhe, etle Cloudflare login
  puro thaya pachhi 401 aape chhe (`ask()` ane `loginOver()`, `site/index.html`).
- **Kone login karyu**: gol button → **Logins** (khali malik ne dekhay): darek manas nu chhellu login, kyare puro thay,
  ketli vaar, ane badha login divas pramane (email, samay, desh; na paadel = "Refused").
  Cloudflare potano record khali 24 kalak rakhe chhe (Free plan), etle ek nano program (Cloudflare Worker
  **playstorespy-logins**, code `cloudflare/logins.mjs`) dar adadha kalake aa panel na login potani yaadi (D1
  **playstorespy-logins**) ma lakhe chhe ane `/logins.json` par aape chhe. Te Cloudflare na login ni sahi pote tapase chhe
  ane yaadi khali malik na email ne aape chhe. Eni key khali login no record vanchi shake chhe (API token "PlayStoreSPY
  Logins list: read login record"). Email ke key aa repo ma nathi: program na settings ma chhe.
  Navo code mukva: `cloudflare/deploy.py logins` (fari chalavvu salamat chhe). Kadhi nakhva: te Worker, D1 ane token delete karo.
- **Kone shu joyu (Activity)**: gol button → **Activity** (khali malik ne dekhay): darek manas ni clicks, kai type ni apps
  joi (topic, Market ni category athva Search) ane kai apps kholi, divas pramane (Today, 7, 30 ke 90 divas). Pehla bija loko j
  dekhay ("Everyone but me"); malik ni potani clicks "Me" ma. Naam par dabavo etle khali te manas nu analysis. Jene login
  karyu hoy pan click na kari hoy te pan yaadi ma aave ("last seen"). Page button, link ane app par na clicks gane chhe ane darek 20 second ni aaspas `/logins/use` par mokle
  chhe; program tene te j D1 ma (`used`, `opened`) divas, email ane type pramane sarvala kare chhe. Email page nathi
  moklatu: Cloudflare na login ni sahi mathi levay chhe. Search ma lakhela shabdo nondhata nathi. Divas = India no divas.
  Data ek varsh rahe chhe. Badha ne gol button ni pate ma ek line dekhay chhe ke aa nondh thay chhe.
- **Topic requests**: bija loko **Request topic** thi navo topic mange, te malik ne panel ma dekhay chhe: gol button par lal ank,
  Topics ma pili patti, ane gol button → **Topic requests** (kone, kyare, shu lakhyu). Malik **Add topic** dabave etle New topic form
  naam sathe bharelu khule chhe (tya thi roj ni jem GitHub par "Submit new issue"); **Not now** = hamna nahi; **Undo** thi jawab
  paachho levay. Topic panel ma aavi jay etle request pote "Added" thay chhe. 3 kalak ma na aave (GitHub par issue mokalyu j na hoy) to
  malik ne fari dekhay chhe. Jene mangyu tene potana login ma jawab dekhay chhe (Waiting, Being added, Added, Not added); bija ni
  request koi ne dekhati nathi. Email nathi jato: panel kholo tyare dekhay (khullu hoy to 10 minute ni andar). Request te j Worker ni
  D1 ma (`asks`) ek varsh rahe chhe; GitHub na public issue ma khali topic nu naam ane shabd jaay chhe, manas no email ke note nahi.
  Ek manas ni vadhu ma vadhu 10 request rah joti hoy, ane divas ni 20.
- **Ketlo storage ane kharch (Storage & cost)**: gol button → **Storage & cost** (khali malik na login ma dekhay): aa panel
  BunnyCDN par ketli jagya vapre chhe, tena mahine ketla dollar thay (GB × $0.01: Bunny na Standard storage no bhav, ek
  region Singapore), shema ketli jagya jaay chhe ane divas pramane ketlu vadhyu. Darek data run pachhi `scripts/usage.mjs`
  Bunny ni potani file list no sarvalo kari ne `u.json` ma lakhe chhe (400 divas na aankda); navi key ke password nathi.
  Traffic no kharch alag chhe ane Bunny te khali account ni key ne kahe chhe, je ahi rakhi nathi: etle te hathe vanchelo
  aankdo chhe, tarikh sathe (1–23 Dec 2026: 67.7 MB = $0.002). Bhav ane traffic `config.json` → `bunny.usage` ma chhe.
  Aa khali aa panel no bhag chhe, aakha Bunny account nu bill nahi.

**Juno address bandh.** (Aa be niyam juna naam "Play Tracker" thi j chhe.) Cloudflare na request header niyam
"Play Tracker: mark requests ..." darek request ma
`X-Play-Tracker-Gate` header (chhupi value) umere chhe. Bunny pull zone no edge rule "Play Tracker: only requests
through Cloudflare" aa header vagar ni darek request ne roke chhe (403). Etle `appstorehelsy-tracker.b-cdn.net` ane
Bunny ne sidhi request kaam nathi karti: page khali login vala address thi j khule. Value repo ma kyay nathi; badlavi
hoy to navi value banne jagya e (Cloudflare niyam ane Bunny edge rule) ek sathe mukvi. GitHub Actions upload Bunny
storage ma kare chhe (CDN thi kai vanchata nathi), etle te par asar nathi.

Dhyan: aa repo jani joine public chhe (GitHub minutes muft, crawling ni had nahi), etle `site/` ane `data/` na files
GitHub par koi pan joi shake chhe. Login khali panel ne roke chhe.

## Hathe chalavvu (developer mate)

```bash
npm ci
node scripts/collect.mjs && node scripts/quick.mjs && node scripts/build.mjs
node scripts/topic-check.mjs calendar   # dry run of one topic
npm test
```

Juna (gallery-only) tracker no data hoy (`data/ignored.json`, ke `data/apps.json` ma "topics" nathi) to collect, quick ane
build chalta nathi ("Old data format"): pehla `node scripts/migrate-topics.mjs` (te badhi apps tapase chhe; bahar kadheli apps
`data/archive/` ma jaay chhe). Git merge ma data/ ni file ek j baaju thi lo: kaa to badhi juni (pachhi migrate), kaa to badhi navi.

## Desh pramane data

- Google Play darek app no **ek j, duniya bhar no** install aankdo aape chhe. Desh pramane saacha install khali app na developer ne
  Play Console ma dekhay. Biji paid tool desh pramane install no *andaaj* (model estimate) aape chhe.
- Etle tracker darek desh mate **saacho Play Store kram** saachve chhe: Top Free chart (badha topic ni chart category,
  jem ke Photography, Tools, Productivity, Lifestyle, Business, Education, Books; top 200) ane topic no mukhya search
  (gallery: "gallery", calendar: "calendar", PDF: "pdf reader"; top 30). 22 desh, roj ek vaar.
- Desh pasand karo (country button) to banne vibhag ma khali te desh ma dekhati apps aave. ▲/▼ = chart ma ~7 divas (sharuaat ma 1 divas) ma kram no ferfar.
- Desh pasand karya pachhi tile par te desh no kram ("TR #30 · search #2") ane andaaj ("est. ≈712/day · 6%") aave.
  Tile na "installs" ane "/day" aakhi duniya na install chhe, te desh na nahi.
- "~" andaaj (kul install ÷ release pachhi na divas) khali 60 divas sudhi ni navi apps mate. Juni apps mate e aakhi umar no
  sarerash chhe, aaj no nahi (jem ke Gallery by Google: sarerash ~734K/divas, saacho ~2.7K/divas), etle Google no pahelo
  update aave tyaa sudhi "—".
- Tapas (18 Dec 2026): saachvela chart kram live Google Play sathe 85% ±5 ma, top-10 ma 29/34 bilkul sarkha; Play na potana
  app-page badge sathe pan sarkha.

## Developer na account no desh, ane AI analysis

- **Kyathi**: Google Play app na page par ("App support") developer nu sarnamu batave chhe. Google na niyam pramane te Play Console
  account sathe jodayela Google payments profile mathi aave chhe. Teni chhelli line desh chhe: panel khali e desh vanche chhe.
  Aa **account kaya desh nu chhe** te chhe; users kya chhe te nahi.
- **Andaaj nathi**: desh saaf na dekhay to "Not available". 23 Dec 2026 na topics ni 1,978 mathi 1,973 apps no desh malyo.
- **Repo ma khali desh** (`data/dev-country.json`, be akshar): sarnamu, naam, email ke phone kyay sachvata nathi. Search na program ma
  pan khali desh rahe chhe.
- **Kyare**: topics ni moti apps divas ma ek vaar, nani apps athavadiye ek vaar (100 app ek request ma), navi app te j run ma; US na Play Store ma na hoy te
  app je desh ma page vanchayu hoy tya puchhay chhe. Market ane Search ni app: Search no program app sathe j vanche chhe.
- **AI button** (Topics, niche jamni baju) → **AI analysis**: desh pramane install no % ane app ni sankhya; desh dabavo to tena
  developers ni sankhya ane top 5 apps. Upar pasandgi: All apps / New ≤ 30 days, Daily / Total, "Without preinstalled" (phone sathe
  aavti apps vagar). Niche **What stands out**: vadhu ma vadhu 5 vaat (kono desh aagal, kone vadhu apps, ek app ne sauthi vadhu
  install kya, navi apps ma kon aagal, navi app mate jagya chhe ke nahi). **All topics** = badha topics ek table ma.
- Aa badhu page pote topic na aankda mathi gane chhe (`aiSum`, `aiNotes`, `site/index.html`): koi AI service, token ke kharch nathi.
  Google Play parthi nikli gayeli apps ganati nathi; roj no aankdo haju na hoy te app 0, 60 divas thi navi hoy to andaaj.

## Company na naam

Ek company na ghana Play Console account hoy chhe, etle developer na naam parthi company khabar padti nathi. Malik pase potanu
ek tool chhe jema company ane tena account ni yaadi chhe. Panel tya thi khali company nu naam (ane kayu account ke app kai
company nu chhe te) vanche chhe; te tool ma kai badlatu nathi.

- **Kya dekhay chhe**: card ni niche jambli patti (Topics, Market, Search ane account na page), Details table ma genre pehla, app na
  page par developer na naam niche. Topic ni app na page par sathe "8 of 300 Gallery apps" jevu button: dabavo to te company nu analysis.
  Ek app be company ni hoy to pehlu naam ane "+1" (app na page par banne).
- **Company button** (filter ni baju ma, Topics ane Market ma): company pasand karo to list ma khali teni apps; "Any company" = yaadi
  ni badhi company ni. Naam sathe kholeli list ma ketli apps chhe te. "All apps" ke "Show all apps" thi paachhi badhi apps.
- **Filter ma**: company nu naam lakho to pan teni apps aave. Button filter ma `company: naam` lakhe chhe (hathe pan lakhi shakay;
  khali `company:` = badhi company ni).
- **AI analysis → Companies**: topic ma kai company na ketla % install, ketli apps ane ketla account; company dabavo to tena account,
  top 5 apps ane "Show its apps in the list". Chhelli line "Other developers" = je koi company ni yaadi ma nathi. Be company ni app
  banne ma ganay chhe, pan badhi company na sarvala ma ek j vaar. "Without preinstalled" ahi pehla thi chalu hoy chhe. **All topics** =
  company pramane badha topics.
- **Kai app kai company ni** (`companyList`, `cloudflare/logins.mjs`): pehla te app je company ma nondhayeli hoy te, nahi to tena
  developer nu naam je company na chakasela (approved) account ma hoy te. Baaki ni app par kai lakhatu nathi.
- **Kevi rite**: login karela manas nu page `/logins/companies.json` mange chhe. Worker **playstorespy-logins** tool no database (D1) khali vanche
  chhe (tena timer thi, kalak ma vadhu ma vadhu ek vaar) ane chhelli yaadi potani D1 ma (`kept`) rakhe chhe: tool jawab na aape to te
  chale. Tool ma kai badlo to 1–2 kalak ma panel ma dekhay.
- **Aa yaadi khangi chhe**: naam, account ke tool nu sarnamu aa repo ma ke Bunny par kyay nathi; khali login pachhi male chhe. Program
  mukti vakhte database nu naam aapvu: `COMPANIES_DB=<naam> cloudflare/deploy.py logins` (ek vaar aapya pachhi fari na aapo to pan
  rahe chhe). Tool na hoy to panel pehla jevi j chale chhe.

## After call ni nishani

Ghani apps (tools, dialer, message, gallery, calendar ...) phone call puro thay tyare potani screen khole chhe (call ni vigat,
shortcut, ads): "after call", "caller end" ke "call end" screen. Panel aavi app na icon ni baju ma laal nishani batave chhe.

- **Kya dekhay chhe**: Topics, Market, Search ane account na page par icon ni baju ma laal phone ane "After call"; Details table ma ane
  bija nana icon na khune nani nishani. App na page par **After call** bhag: description nu vakya jema teno ullekh chhe, screenshot jema
  te dekhay chhe, ane chhella version ni permission.
- **After call button** (filter ni baju ma, Topics ane Market ma): with / without / not in the latest version. Filter ma "after
  call" lakho to pan te apps aave. Aavi ek pan app na hoy te list ma button nathi.
- **AI analysis → After call**: topic ma ketli apps ma chhe, te ketla % install lye chhe, ane te vagar ni apps sathe sarkhamani (roj na
  install, rating, ads, navi apps); **All topics** = darek topic ma ketli.
- **Kevi rite khabar pade chhe** (`scripts/aftercall.mjs`): Google Play aa kahetu nathi. Be vaat sathe joye: (1) chhella version pase phone
  call jovani permission chhe ("read phone status and identity", Google Play aa list chhella version ni aape chhe); te vagar koi app ne
  khabar j na pade ke call puro thayo; (2) app pote kahe chhe: description ma, ke koi screenshot ma (tena shabdo tesseract naam no
  mafat program vanche chhe). Khali permission thi nishani nathi lagti: evi ghani apps ma aa screen hoti nathi. Je apps ma potana
  call hoy chhe (English shikhvani, dating, doctor ...) tema "after every call" jevu vakya ganatu nathi: te potana call vishe hoy chhe.
- **Update ma kadhi nakhe to**: chhella version ma permission na rahe, "What's new" ma kadhi nakhyu lakhyu hoy, ke description ane screenshot
  banne mathi ullekh nikli jaay, to nishani pote nikli jaay chhe ane app na page par "Not in the latest version" ane tarikh aave chhe. Fari
  laave to nishani pachhi aave chhe. Version badlayu na hoy to be divas ni tapas pachhi j nikle chhe.
- **Maryada**: je app description ke screenshot kyay teno ullekh nathi karti te pakdati nathi. Desh pramane alag listing nathi vanchatu:
  khali mukhya listing (English).
- **Kyare** (`scripts/aftercall-job.mjs`, `.github/workflows/aftercall.yml`): topics na darek run ane darek topic request pachhi. Topics ni
  moti apps roj ek vaar; topics ni nani apps ane Market ni app teno update aave tyare (ane 10 thi 17 divase ek vaar); nishani vali apps 3
  divase ek vaar to khari j. Ek request ma 50 app; badli hoy te j screenshot vanchay chhe. Saamanya rite adadhi minute; pehlo run (ke niyam badlo
  tyare, `RULES`) lagbhag ek kalak; niyam khali kadak thaya hoy (`ALL` em j rakho) to fakt nishani vali apps, thodi minute. Koi AI token nathi vaprato, repo ma kai save nathi thatu: badhu Bunny par `ac/` ma chhe
  (`ac/marks.json` page mate, `ac/state.json.gz` yaad).

## Marketing sources (app kya ane kevi rite marketing kare chhe)

Darek app na page par (Topics, Market ane Search) **Marketing sources** button chhe. Dabavo to navu page khule: app kya kya advertise
thay chhe, tena paisa kon aape chhe, teni strategy tuk ma, ane teni ads (video, photo, text).

- **Khali click par, khali te app mate**: koi button dabave tyare j vanchay chhe (pehli vaar 2-15 second), pachhi sachvay chhe ane
  divas ma ek vaar pote navu thay chhe. 60 divas sudhi koi na khole to navu thavanu bandh; fari kholo etle fari sharu. **Refresh now** =
  tarat fari vanche (10 minute ma ek vaar). Badhi apps mate ek sathe kyarey chaltu nathi (kalak ma vadhu ma vadhu 150 apps).
- **Google Ads**: malik na potana tool mathi ("Company na naam" vala j), je teni yaadi ni company o ni ads Google ni jaher ad library
  mathi sachve chhe. Ketli ads, ketli haju chale chhe, kya dekhay chhe (YouTube, Shorts, Discover, Search ane Play, websites), kaya
  desh ma, kai line sauthi vadhu, mahina pramane navi ads. Panel te tool khali vanche chhe (khali niche na button vakhte tema thodi vaar
  mate ek entry bane chhe). "Running" = tool e te advertiser ne chhelle joyu tena 3 divas ma dekhayeli ad.
- **Desh ni same no number** ("Countries where its ads were shown") = app ke company ni ketli Google ads te desh ma batavva ma aavi chhe, atyare ke
  pahela. Ek ad ghana desh ma chali shake chhe, etle badha number no sarvalo kul ads thi vadhu hoi shake. Te install, view ke kharch nathi. Google
  desh ek ek ad mate alag kahe chhe, etle niche lakhelu hoy chhe ke number ketli ads parthi chhe (button thi ek vaar vanchela ma khali sauthi navi ads).
- **App te yaadi ma na hoy to** teni company nu naam shodhay chhe (`byName`, `cloudflare/ads.mjs`):
  - *pakku*: developer nu account yaadi ma hoy; ke Google Play par lakhelu legal name, athva app na potana AdMob account nu naam, yaadi ni
    koi company ni firm nu hoy;
  - *"probably"*: khali manas nu naam sarkhu hoy (bija nu pan hoy shake); ek j website koi bija kholela app ni hoy jeni company pakki
    chhe (ek company na ghana account ni website ghani vaar ek j hoy chhe); ke `app-ads.txt` ma lakhela ghana account mathi ek te company nu hoy.
  - AdMob account developer ni website par ni jaher `app-ads.txt` file mathi, ane tena malik nu naam Google ni jaher seller list mathi
    (ek file na pela 100 account na naam, mahina ma ek vaar).
    E file ma ad partner na account pan "DIRECT" lakhela hoy chhe, etle potanu account tyare j kahevay chhe jyare malik nu naam ke website
    app sathe male, ke file ma ek j account hoy (`ownOf`); bija badha naam khali yaadi tarike dekhay chhe.
  - Company male to Google ma teni badhi ads ni link; nahi to "Copy name and open" button Google ni ad library khole chhe. Te company tool
    ma umero to teni ads tool na bija run pachhi ahi pote aave chhe.
- **Get its Google ads** (button, badha login ma): company yaadi ma na hoy to pan teni ads **ek vaar** vanchi aape chhe, company ne
  yaadi ma umerya vagar (`cloudflare/read.mjs`, D1 ma `reads` ane `wants` table). Ghani ek sathe: niche "Ads".
  - Dabavo to tool ma thodi vaar mate ek entry bane chhe ("PlayStoreSPY (temporary) – company"). Tool potani rite ane potani jhadape te
    company ni ads vanche chhe, pachhi te entry ane tenu badhu pote nikli jay chhe. Yaadi ni company o ma kai badlatu nathi: button nu
    darek kaam khali te entry sudhi j pahonche chhe.
  - Te vakhte tool nu helper (Chrome ma) chalu joie: te bandh hoy to kai aagal vadhtu nathi, chalu thay etle pote aagal vadhe. Google
    helper ne kyarek thoda kalak rokhe chhe: te puru thay etle pan pote aagal vadhe (rah vadhu ma vadhu 2 divas).
    Company na naam no advertiser na male to tool malela bija advertiser ni thodi ads ek pachhi ek jue chhe, te pan helper ni tab ma:
    tab bandh hoy te samay gantato nathi, etle "nathi malyu" khali badha joya pachhi j kahe chhe.
  - **Developer na naam no koi advertiser Google ma na hoy to** app ni pachhal bija kaya company hoy shake te shodhay chhe (`cloudflare/who.mjs`),
    ane te ek pachhi ek tapasay chhe (state `try`, `cloudflare/read.mjs`). Naam aa jagya thi male chhe, pakku lage te pahela:
    - Snapchat ni library ma aa app ni ads na paisa kon aape chhe; aa developer ni biji app ni ads koni chhe (pahela vanchayeli company ma);
    - developer nu naam tuk ma (Ltd, Games, Studio jeva shabdo vagar);
    - website ane privacy page par lakheli company; te j website ad network ni jaher yaadi ma biji kai company ni chhe;
    - website ni `app-ads.txt` file na "DIRECT" account kona chhe. Google, Unity, Pangle, Mintegral, Vungle, InMobi, AppLovin ane ironSource
      potani yaadi (`sellers.json`) jaher rakhe chhe. Ek j company na ghana account ek sathe gantay chhe, ad partner na account nahi;
    - package name, title ke website no alag padto shabd;
    - Google Play na bija developer account jeni apps ma e j website, privacy page ke e-mail address lakhelu hoy (ghani company pase ghana
      account hoy chhe). E panel ni badhi topic apps ma jovay chhe: Google Play ek vaar ma 100 app na javab aape chhe, etle badhi 1-2 second ma
      vanchay chhe ane tema nu kai sachvatu nathi. 8 thi vadhu account ni website kai kaheti nathi (te koi service ni hoy chhe).
  - Joyeli company nu parinam yaad rahe chhe (table `tried`): ek athvadiyu te biji app mate fari vanchati nathi. Ane teni ads je je apps par
    lai jay chhe te pan yaad rahe chhe: tema thi koi app ni company shodhvani hoy to e company pahela tapasay chhe, ane pahela "nathi malyu"
    kahyu hoy tevi app pote fari tapasay chhe.
  - Vadhu ma vadhu 10 naam. Darek ni thodi j ads (100-300) vanchay chhe, ane **jeni ad kharekhar aa app par lai jay te j company gantay chhe**: khali
    naam sarkhu hovathi kai manay nahi. Te male to teni badhi ads aave chhe, ane page kahe chhe ke te naam kya thi malyu. Na male to page darek
    company nu parinam batave chhe, ane teni ads Google par pote jova mate link aape chhe (ghani ads khali picture hoy chhe, je app nu naam
    kaheti nathi). Bijani ads nu kai sachvatu nathi.
  - Je advertiser tool ma chhe pan malike tya approve nathi karyo, teni ads tool vanchatu nathi, ane te bija kona mate shodhay pan nahi: page te
    kahe chhe ane Google ni link aape chhe.
  - Ama lagbhag 15-30 minute lage, etle te line ma sauthi chhelle chale chhe: biji company rah joti hoy to te pahela. 24 kalak ma vadhu ma vadhu 30
    app. Pahela "nathi malyu" thi puri thayeli app (30 divas sudhi ni) program pote ek vaar fari jue chhe jyare naam shodhvani rit sudhre
    (`RULES`, `cloudflare/read.mjs`): te divaso ma puchhayela naam fari puchhata nathi.
  - Aa rite pan badhu malatu nathi: ghani company agency na naam thi advertise kare chhe, ane te naam kyay jaher nathi.
  - **Google ads helper** (darek app na Marketing sources page par ane Ads page par): te helper ni sthiti. *on* ke *ready*: badhu
    barabar. *resting until …*: Google e rest mangi chhe, pachhi pote chalu thay chhe. *stuck*, *off*, *paused*, *not connected*: page kahe chhe
    ke shu karvu. Koi website Chrome ke tena extension ne pote chalu nathi kari shakti, etle button khali tool nu page khole chhe. Program
    tool na settings mathi khali char kimat vanche chhe (`helper`, `cloudflare/read.mjs`): extension ane teni Google tab chhelle kyare
    sambhlaya, extension potani sthiti shu kahe chhe, ane Google ni rest kya sudhi chhe.
  - **Ads kon khole chhe**: tool khali yaadi vanche chhe (ek company na 1-2 page, sauthi navi 100-200 ads). Darek ad kai app ni chhe, teno
    text, video ke photo Google ni potani jaher preview file mathi aa program pote vanche chhe (`cloudflare/preview.mjs`): khali koi e
    mangeli company o ni ads, dar 5 minute ma vadhu ma vadhu 600. Je file no prakar te jaanto nathi te tool kholay chhe (ane teva thoda
    namuna `raws` table ma rahe chhe, jethi pachhi shikhvi shakay).
  - Nani company thodi minute ma aavi jay chhe. Juni ads (1,000 sudhi) khali tyare vanchay chhe jyare biji company line ma na hoy: moti
    company ni app ni ads ghani vaar tema j male chhe, ane tena desh pan (15 ads sudhi) puchhay chhe. Te tool ni potani yaadi thi pahela
    vanchay chhe, ane jeni mangeli app ni ads 15 thi ochhi chhe te sauthi pahela; 3 thi vadhu company ni juni ads baki hoy to baki ni tool
    ni yaadi pachhi. Page tyare ketli ads vanchai te kahe chhe ("older ads of its company (305 so far)"). Page bandh karo to pan chale chhe.
    **Stop**: tya sudhi maleli ads rahe chhe.
  - **Desho sauthi chhelle**: tool pahela potani yaadi ni badhi company o vanche chhe, pachhi j ads na desh puchhe chhe. Tene ghanu kaam hoy
    to ads turant dekhay chhe ane biji company no varo aave chhe, ane desho (ke je picture ads app nathi kaheti teni pachhal shu chhe) pachhi
    pote umeray chhe: page tya sudhi "Still being read" kahe chhe (state `land`, vadhu ma vadhu 2 divas). Kamchalau entry tyar sudhi rahe chhe.
  - Ek company **ek j vaar** vanchay chhe, teni badhi apps mate (D1 ma `cos` ane `coads`, `cloudflare/company.mjs`): te j company ni biji app
    mango to line vagar turant aave chhe. Ek sathe 3 company chale chhe, vadhu ma vadhu 50 rah jue, ane 24 kalak ma 100 company.
  - Aa ads pote navi thati nathi: page vanchyani tarikh batave chhe, ane **Read again** fari vanche chhe. Roj navi joie to company ne tool
    ma umero. Entry nu naam tool ma badlo to te yaadi ni company bani ne rahe chhe.
- **Snapchat Ads**: Snapchat ni jaher ad library mathi (Europe ma chhella 12 mahina ma dekhayeli ads), khali barabar aa j app ni:
  video, line, views, desh, ummar.
- **Google Play**: app na page par atyare chalta "Events & offers".
- **Meta ane TikTok** program ne mafat data aapta nathi. Etle temni ad library app ane company na naam thi shodheli khule tevi link chhe.
- **Its strategy in short**: page pote aankda parthi niyam thi lakhe chhe (`adPlan`, `site/index.html`), koi AI service nathi: Just started
  (45 divas thi ochha), Pushing now (chhella 30 divas ma navi ads), Keeps going (ads chale chhe, navi nathi), Slowing down (10% thi ochhi
  chale chhe ane navi nathi), Stopped (ek pan chalti nathi).
- **Ad material**: Videos / Pictures / Texts / Snapchat, "Running now", ane Most used / Longest running / Newest. Ad dabavo to moti khule:
  photo ane Snapchat video **Download** thay chhe, **Copy text**, ane Google ni library ma te ad ni link. YouTube na video panel ma j chale
  chhe (YouTube na player ma, Play dabavya pachhi j), ane **Copy YouTube link** teni link copy kare chhe. Te player ne panel nu sarnamu
  joie j chhe (nahitar "Error 153"), etle YouTube video na malik ne batavi shake ke te kai website par chalyo; panel ni biji koi pan link,
  photo ke video sathe sarnamu jatu nathi.
- **Shu malatu nathi**: AppLovin, Unity, Mintegral jeva network ni ads (bija apps ane games ni andar), temni koi jaher library nathi; ane
  ketlo kharch karyo te, koi company te kaheti nathi.
- **Kon kare chhe**: Worker **playstorespy-search** (`cloudflare/ads.mjs`, D1 ma `ads` table, dar 5 minute no timer). Pehli vaar mukti vakhte
  `OWNER=<malik no email> COMPANIES_DB=<naam> COMPANIES_URL=<tool nu address> cloudflare/deploy.py search` (pachhi fari na aapo to pan rahe
  chhe); tool vagar Google Ads no bhag khali link batave chhe. Helper ni navi file mukvi hoy tyare j sathe
  `HELPER=<extension nu folder>`: teni zip D1 ma jay chhe (`meta` table), je "Install the Google ads helper" page badha login ne aape chhe.
- **Khangi**: company na naam, temni ads ane kai app nu page koi e kholyu te khali login pachhi male chhe; aa repo ma ke Bunny par kyay nathi.
- Link: `#gallery/app/<appId>/ads`, `#market/app/<appId>/ads`, `#search/app/<appId>/ads`.

## Ads (ghani apps ane company ni Google ads ek sathe)

Upar **Ads** tab, badha login mate. Ghani apps ke company na naam ek sathe aapo, ane darek company ni badhi Google ads (aakhi duniya ni) ek
panu par aave chhe. Paisa vali koi API ke BigQuery vaprati nathi.

- **Kevi rite mangvu**: box ma darek line par ek app ni link, app id, developer na page ni link, ke company nu naam (ek sathe 50 line). Athva
  Topics, Market ke Search ma **Select apps** dabavo, apps par click karo (50 sudhi), pachhi **Get their ads**. Je line na samjay ke Google Play
  par na hoy te box ma j rahe chhe, karan sathe.
- **Ek company ek j vaar**: ek company ni 10 apps aapo to pan te ek j vaar vanchay chhe, badhi apps mate. Je company chhella 24 kalak ma vanchai
  gai te fari vanchati nathi. Je company tool ni yaadi ma j chhe teni **badhi** ads rah joya vagar tya thi copy thay chhe (company nu panu 6 kalak
  pachhi kholo to fari). App dabavo to teni badhi ads ahi pan etli j hoy chhe jetli teni Marketing sources ma: bija
  advertiser ni pan, jo koi hoy. 20,000 thi vadhu ads vali company nana tukda ma gantay chhe (ek sathe puchhva thi tool nu database atki jay), ane te
  kaam dar 5 minute no timer kare chhe: ads ni sankhya puri hoy chhe, pan video, photo, text ane desh ni yaadi sauthi navi 20,000 ads ni.
- **Line**: darek company kya pahonchi (Advertiser, List of its ads, Opening the ads), ketli ads mali, ane ketlo samay lagshe tevo andaaj (chhelli
  10 company na samay parthi; helper chalu na hoy to andaaj nathi). Ads aave etle te **Ready** ma jay chhe; desho pachhi pote umeray chhe.
  **Stop** / **Remove**. Page bandh karo to pan chale chhe.
- **Ready**: darek company nu card: ads, ketli apps ni ads chhe, desho, ane ads na 4 photo. Kholo to: badhi ads, darek app ni ketli (app dabavo to
  khali teni ads), roj na install pramane kram, video/photo/text, strategy. **Read again** fari vanche chhe, **Remove** kadhi nakhe chhe (be click; khali malik na login ma, karan ke te badha mate
  nikli jay chhe).
  Vadhu ma vadhu 500 company rahe chhe.
- App na developer na naam no advertiser na hoy to line ma **Looking for its company: 3 of 8** dekhay chhe (upar "Marketing sources" ma lakhyu chhe
  te rite), ane line na bija badha pachhi j chale chhe.
- **Without ads**: Google ma te naam no advertiser nathi, ke tena naam ni ads nathi. Bija kaya company tapasya te pan ahi khule chhe. Malta naam vala advertiser hoy to page puchhe chhe "Is it one of
  these?", ane pasand karo te vanchay chhe.
- **Kon kare chhe**: Worker playstorespy-search (`cloudflare/many.mjs`: `GET /search/many.json`, `POST /search/many`; line `cloudflare/read.mjs`).
  Google ni ad library ne khali tool nu helper j puchhe chhe, potani jhadape: aa page te jhadap badalti nathi, khali nakama sawal ochha kare chhe.
- **Badha login mate**: joi pan badha shake ane navi ads mangavi pan badha shake; company competitor hovi jaruri nathi. Had badha ni bhegi chhe: ek
  sathe 50 company line ma, 24 kalak ma 100 company.
- **Helper install karvu** (`#ads/helper`, Ads page par "How to install the helper"): Google ni ads vanchtu Chrome extension bija computer ma
  nakhvani rit, 7 step ma, zip download sathe, ane koi helper chalu chhe ke nahi te. Ek computer ma hoy to badha mate chale; be hoy to ek vanche
  chhe ane te bandh thay to biju sambhale chhe. Jodva mate (step 6) tool nu login joie. Zip aa repo ma ke Bunny par nathi: program na potana
  table ma chhe ane khali login pachhi male chhe (`GET /search/helper.json`, `GET /search/helper.zip`).
- **Khangi**: company o, apps, ads ane helper khali login pachhi male chhe; aa repo ma ke Bunny par kyay nathi.
- Link: `#ads`, ek company: `#ads/<advertiser id>`, helper: `#ads/helper`.

## Desh pramane install no andaaj (estimate)

- Google Play darek app no khali **ek j, duniya bhar no** saacho install aankdo aape chhe. Desh pramane aankda Google aaptu nathi.
- Tracker te saacha aankda ne desho ma **vehnche** chhe (andaaj): 22 desh na Top Free chart kram (chhella 7 divas),
  review lakhnar na phone ni bhasha (14 bhasha; roj 4 minute ni maryada ma lagbhag 50 apps, etle ~1,000 apps sathe darek app
  lagbhag **dar 3 athavadiye**; navi app no pehlo review data 3 athavadiya ni andar), ane darek desh nu Google Play nu kad.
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
