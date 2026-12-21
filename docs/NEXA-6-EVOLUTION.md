# NEXA 6.0 Evolution · közös webes felület

**Állapot** – A közös webes felület a `19d9871` kiadást bővíti. Az Evolution felületet a `NEXA_EVOLUTION_ENABLED=1` kapcsoló engedélyezi. A kiadás és a globális témaváltás egymástól független. A termékterv 6.0-s elnevezése mellett a projekt belső csomagverziója egyelőre megmaradt.

## Mi működik

- **Közös hozzáférés.** A szerverválasztó, a webes kezelőoldalak és a platform megtekintési ellenőrzése ugyanazt a szerverlistát és rejtési szabályt használják a delegált kezelőknél. A főtulajdonos az `/owner?view=access` oldalon külön engedélyezheti a szerkesztést, a szerverpróbát és a globális közzétételt. A delegálás megszüntetése törli az illető témajogait is.
- **Web.** Új kezdőlap, Discord-belépés, kereshető szerverválasztó, felhasználónkénti kedvencek és legutóbbi szerverek. Alapnyelv az angol, választható magyar. A szerver üzeneteinek nyelve külön beállítás. A vezérlőoldal navigációs útvonallal, mentetlen módosítások jelzésével és az azonosítható hibás mezők melletti magyarázattal bővült.
- **Egységes megjelenés.** A szerverbeállítások, az Owner Center, a profil, a zene, a közösségi és a nyilvános oldalak a kezdőlap fejlécét, navigációját és témáját használják. A lejátszó a weben választott nyelvet követi. A Discordon beállított szervernyelv és a meglévő rangok változatlanok.
- **Keresés.** A `Ctrl+K` vagy `⌘K` a kezelőoldalak között keres. A szerverbeállítások keresőjében a `hang xp`, `udvozlo` és `tiltott szavak` is használható. Nyilakkal választhatsz, az Enter közvetlenül a mezőre ugrik. Az Escape törli a keresést. A legalább nyolc elemet tartalmazó választólisták mellett név vagy azonosító alapján kereshetsz. A keresés közben minden beállítás megmarad, a kiválasztott módosításokat a Mentés gomb érvényesíti.
- **Webes ticketek.** A `/support` a NEXA csapatát éri el. A `/helpdesk` szervernév vagy azonosító alapján segít eljutni a saját szerveres ügyekhez. A szerver munkatársai a `/dashboard/guild/{id}/operations/tickets` oldalon a kategóriájuk szerinti ügyeket látják. Átvehetik, kioszthatják, várakoztathatják, lezárhatják és újranyithatják a ticketeket. A `/owner/support` a központi ügyek kezelésére szolgál a fő owner számára. A privát ügyfélnézet, az élő frissítés és a beszélgetés exportja kizárja a belső jegyzeteket.
- **NEXA Blue.** A teljes web alaptémája az ezüst és kék NEXA-arculat. A korábban aktív Discord-téma és az időzítések változatlanul megmaradnak. A Theme Centerben a mentett téma kiválasztása után az **Alkalmazás a teljes weben** gomb a webes felületet frissíti. A **Globális téma követése** visszakapcsolja a naptárat a weben. Globális alaptéma vagy kézi felülbírálás beállításakor a web újra a globális témát követi. Az aktív webes és Discord-téma külön látható.
- **Adatok.** A főoldal az elérhető nyilvános szerverek összesített tagságát mutatja. Ugyanaz a személy több szerveren is tag lehet. A válaszidőgrafikon a Discord átjáró méréseiből épül. A kipróbálható ticket mintaadatokkal működik. A statisztikai lekérések a teljes forgalmi keretbe számítanak bele, a mentési keret külön marad.
- **Theme Center.** Az `/owner/themes` oldalon 11 téma, szín- és kontrasztellenőrzés, effektek, intenzitás, aktivitásszöveg, másolás a Custom témába és piszkozatok érhetők el. Van asztali és mobil webes minta, Discord-profil-, ticket- és streamkártya-előnézet. A mozgás kikapcsolható, az energiatakarékos mód a böngésző beállításait is követi.
- **Feltöltés.** A logó, háttér, avatar és banner PNG lehet, a betűtípus WOFF2. Fájlonként legfeljebb 2 MiB engedélyezett. A képek oldalanként 2048, összesen 2 097 152 képpontig, váltottsorosság nélkül tölthetők fel. A kiszolgáló újrakódolja a PNG-ket. A feltöltés azonnal tárhelyet foglal, a témából leválasztott fájlok a visszaállításhoz megmaradnak. A tárhelykeret 64 MiB. Nyilvánosan csak az aktív webes logó, háttér és betűtípus kérhető le.
- **Időzítés.** A mentett téma másolata kerül a naptárba, a szerverpróbába és az aktív változatba. A piszkozat további szerkesztése ezeket érintetlenül hagyja. A sorrend szerverpróba, kézi felülbírálás, időzített téma, alaptéma, majd a szerver saját színei. A próbát külön le kell állítani. A naptár legfeljebb 32 időszakot tartalmazhat egy közös IANA-időzónában. A kezdő perc beletartozik az időszakba, a záró perc már kívül esik rajta. Az éven átívelő ismétlést kezeli, ütközést és február 29-i éves határt elutasít. Óraátállításkor a helyi falióra szerinti perc számít. Az újévi visszaszámlálás a látogató helyi óráját használja.
- **Discord.** A közös megjelenítőt használó kártyák színei és a globális botaktivitás követik a témát. A nyilvántartott ticket-, rang-, reakció-, JátékosVC-, szolgálati és TGF-panelek eredeti üzenetén csak a szín változik. A szinkron ellenőrzi a csatornát, a szerzőt és a panel típusát. Megőrzi a gombokat és a szöveget, tiltja az említéseket. Szolgálati és TGF-paneleknél a regisztráció a funkció bekapcsolásától, illetve a meglévő TGF-panel telepítési ellenőrzésekor történik. A régi, nyilvántartás nélküli üzenetekhez nincs üzenettörténet-keresés.
- **Hibatűrés.** A web 12 másodpercenként frissít a látható lapokon, a bot 15 másodpercenként legfeljebb három panelt dolgoz fel sorban. Az aktivitás 30 másodpercenként frissül. Az adatbázis megőrzi a munkasort, a megszakadt foglalásokat és az eredeti színeket. A felület összesített állapotot és a kezelő által látható szerverek legfeljebb 20 legutóbbi hibáját mutatja. Az újrapróbálás kizárólag hibás tételeket vesz elő. Az egyidejű, elavult módosításokat a rendszer elutasítja.

### Telepítés és ellenőrzés

A keresőhöz, ticketekhez és önálló webes témához nem kell új környezeti változó vagy új adatbázis-migráció. A webes választás mentett másolata a meglévő `nexa6_theme.settings` JSON-mezőben kap helyet. A 006-os visszavonó SQL az aktív webes témát is ellenőrzi. Az alkalmazás korábbi verziójára visszaálláshoz nem kell lefuttatni a visszavonó SQL-t.

1. Futtasd az `npm test` és `node --check index.js` parancsokat. A Chromium-próba helyi adatbázissal, szimulált Discord-belépéssel és üzenetküldéssel ellenőrzi a keresést, mentést, ticketnyitást, ismételt beküldést, választ, jogosultságokat és témaváltást.
2. Jóváhagyás után a `main` ág frissítése elindítja a Render automatikus telepítését. Ellenőrizd a `/health` választ, az `/evolution/public` aktív webes témáját, a bejelentkezést és az `/assets/nexa-prism.svg` betöltését.
3. Ha vissza kell állni, a Renderen válaszd a korábbi működő telepítést, majd vond vissza az érintett változást a főágban. A régi verzió a weben ismét a globális témát használja.

## Owner Center és NEXA Stage

Az Owner Center áttekintése a kezdőlap fejlécét, illusztrációját, tipográfiáját és számsorát használja. Az adatok a kezelő számára látható szerverekből származnak. Az **Összes eszköz** vagy a menüikon nyitja a korábbi oldalsávot. A szerverbeállítások, a szerverválasztó, a Theme Center és a többi eszköz azonos szélességen, a közzétett webes témával jelenik meg.

A zene működését a README ismerteti. A `youtubei.js` névtelenül, a videó azonosítójával kér csak közvetlen hangot. Nem futtat távoli lejátszókódot. Nem kell hozzá YouTube-fiók vagy új titok. A külső szolgáltató megtagadhatja a hozzáférést. A próba ilyenkor az elérhető előadó és cím alapján az Audiusra vált. A hasonló verziók kiválasztása a kérdezőé.

A webes fájl a `POST /dashboard/guild/:id/music/upload` végpontra érkezik. A szerver tagságot, jogosultságot, CSRF-t, méretet, fájlformátumot és hangcsatornát ellenőriz. Egyszerre két webes feltöltés lehet folyamatban. A lejátszók összesen 36 MiB-ot használhatnak a lejátszott és sorban álló webes fájlokhoz. Ezek a hangok nem kerülnek lemezre, adatbázisba vagy az előzményekbe. A Discord saját feltöltéseinek megőrzését a Discord szabályozza. A webes feltöltések újraindításkor elvesznek.

## Jogosultságok és üzemeltetés

| Jogosultság | Engedélyezett művelet |
| --- | --- |
| `edit` | Piszkozat mentése, másolása és alaphelyzetbe állítása, arculati fájlok feltöltése |
| `test` | Próba indítása és leállítása a kezelő számára engedélyezett szerveren. A próba tényleges panelszíneket változtat |
| `publish` | Webes téma közzététele, globális alaptéma, kézi felülbírálás, naptár és a hibás panelműveletek globális újrapróbálása |
| `BOT_OWNER_ID` | Mindegyik művelet, jogosultságkiosztás, naplózott visszalépés és minden próba, időzítés, aktív téma törlése |

A Discord-szerver tulajdonosi, adminisztrátori és kezelői rangja önmagában nem ad témajogot. A közzétételi jog a teljes hálózatot érinti, függetlenül a delegált látható szervereinek számától. Az új felület és a témaszinkron külön bekapcsolásig inaktív. A meglevő automatikus ticketpanel-helyreállítás saját szabályai szerint fut tovább.

## Kód és adatok

- `src/access-policy.js`, `src/config.js`, `src/owner-access.js`, `src/platform-core.js` – hozzáférések és szerverhatárok.
- `src/evolution-web.js`, `assets/nexa-evolution.js`, `assets/nexa-evolution.css`, `src/dashboard.js` – web, előnézet és HTTP-végpontok.
- `src/evolution-theme.js`, `src/evolution-art.js`, `src/evolution-panels.js` – verziók, időzítés, feltöltés és feladatsor. A bekötések a `src/index.js`, `src/events.js`, `src/applications.js` és `src/next-design.js` fájlokban vannak.
- `migrations/006_evolution.up.sql` és `migrations/006_evolution.down.sql` – hat új tábla, egy nézet és egy részleges index. Az első automatikus telepítéskor a `src/evolution-install.js` egy további táblában megőrzi a korábbi beállításokat. A `nexabot_owner_settings` JSON-beállításába a `themeGrants` kulcs kerül, a globális módosításokat a meglévő auditnapló is rögzíti. A panelmunkákban üzenetszöveg vagy privát ticketbeszélgetés nincs.
- `module-order.txt` a forráslista. Az `index.js` generált fájl. Újraépítéshez használd a `node scripts/build-bundle.cjs` parancsot.

## Környezeti változók

| Név | Használat |
| --- | --- |
| `NEXA_EVOLUTION_ENABLED` | Egyetlen új kapcsoló. Pontosan `1` értékkel aktív, egyébként kikapcsolt |
| `DISCORD_TOKEN`, `CLIENT_ID`, `DISCORD_CLIENT_SECRET` | A meglévő Discord-alkalmazás és bejelentkezés. Teszthez külön alkalmazás kell |
| `BOT_OWNER_ID` | A NEXA főtulajdonosának Discord-azonosítója |
| `PUBLIC_URL` vagy `RENDER_EXTERNAL_URL` | A szolgáltatás HTTPS-címe. A Discordban ennek `/oauth/callback` útvonalát kell engedélyezni |
| `SESSION_SECRET` | Tartós, legalább 32 karakteres titok a munkamenetekhez |
| `DATABASE_URL`, `DATABASE_SSL` | A cél PostgreSQL-adatbázis és TLS-beállítás. `false` csak elkülönített helyi próbához |
| `PGSSLROOTCERT` | Szükség esetén a PostgreSQL mentőeszközök CA-fájlja. A Node-folyamat számára is biztosíts megbízható tanúsítványláncot |
| `PORT` | A Render adja a webszolgáltatásnak |

A többi meglévő környezeti változó maradjon meg. További AI- vagy fizetési kulcs erre a szakaszra nem kell. Titok és mentési fájl ne kerüljön a tárolóba.

## Telepítés Renderre

A `nexabot` szolgáltatáson az új kapcsoló külön Render-beállítás. Az automatikus telepítési útvonalhoz a kiadás előtt mentsd el az `NEXA_EVOLUTION_ENABLED=1` változót a többi változó megőrzésével, külön újraindítás nélkül. A `main` frissítése telepíti az új kódot. A beállítás a többi szerver arculatát nem módosítja.

Az első engedélyezett induláskor a bot a meglévő adatbázis-kapcsolattal, kizárólag hiányzó Evolution-séma esetén telepíti a bővítést. Azonos zárolást használ a kézi migrációval. Az eredeti tulajdonosi és szerverbeállításokról az adatbázison belül `nexa6_install_snapshot` néven ellenőrzött másolatot készít. A mentés és a séma létrehozása egy tranzakció. A másolat sértetlen marad az újraindításoknál. Hiányos séma vagy sikertelen ellenőrzés esetén a tranzakció visszagördül, az új példány nem válik üzemkésszé. A szerver a készenléti ellenőrzést csak az adatbázis inicializálása után teljesítheti.

Ez a másolat a beállításokat védi, a teljes adatbázis időpont szerinti visszaállítását a fizetős Render Postgres szolgáltatás biztosítja. A külön teljes exportot igénylő környezetekhez alább szerepel a kézi útvonal. Ha már megtörtént a kézi migráció, az indulás csak ellenőrzi a sémát.

## A web és a Music Center frissítése

A `394c97a` verzióról frissítve nincs új környezeti változó vagy adatbázis-migráció. A Render a `main` ágról indítja a telepítést. Az indításkor a Node újraépíti az `index.js`-t. Ellenőrizd a `/health` választ, a `/commands` keresőt és bejelentkezve a szerverválasztót. Ha gond van a felülettel, a Renderen állítsd vissza a `394c97a` kiadást az adatbázis és az aktív téma módosítása nélkül. A lenti migráció az Evolution első telepítéséhez tartozik.

## Szerverpróba, zene és parancslista

A `/dashboard/guild/{guildId}/next/journey` csak olvas. A szerepkörök ellenőrzését a Discord-adatokkal és a szerver saját mentett paneljeivel végzi. A szűrés helyben történik. Új tábla vagy titok nem kell. A webes zenekereső és a bot ugyanazzal a függvénnyel ismeri fel a YouTube-linkeket. A vágólapot csak a keresőbe beillesztéskor kapott szövegből olvassa a lap.

A globális parancslista frissítése után a NEXA induláskor végigellenőrzi a saját parancsait. A kivezetett `/mdt`, `/btk`, `/penz`, `/gazdasag` és a korábbi Crown parancsok maradványait egyenként távolítja el. A `/music`, `/zene`, a `/play`, a szerverenként létrehozott `nx-` parancsok és az ismeretlen nevek megmaradnak. A `NEXA slash cleanup` naplósorban az ellenőrzött listák, törlések és hibák száma látható. Az egyedi szerverparancsokat a kiadás nem írja felül. A korábbi verzióra visszaállás nem hoz létre kivezetett parancsokat.

## Közvetlen videóhang és böngészőlap megosztása

A videó lejátszásakor a NEXA legfeljebb két, az adott nyilvános videóhoz kapott közvetlen forrást próbál ki. A hozzáférési korlátok érvényben maradnak. A `NEXA MUSIC public source unavailable` naplósor a hiba típusát jelzi, a megosztott linket és a felhasználó adatait nem tartalmazza.

Az opcionális laphanghoz a webes Zene oldal HTTPS-en és az azonos eredetű `/dashboard/guild/{guildId}/music/live` útvonal WSS-en szükséges. A `ws` csomag már közvetlen függőség. A Render ugyanazon a porton szolgálja ki a két protokollt. Új környezeti változó, adatbázistábla vagy külön háttérfolyamat nem szükséges. A belépett felhasználó CSRF-védett kéréssel igényelhet egyszer használható, 30 másodpercig érvényes kulcsot. A lap kiválasztása nélkül a böngésző nem küld hangot. A bot csak üres lejátszóval és az indító saját csatornájában kezdi meg az átvitelt. Visszaállításkor az előző telepítés újraindítása megszakítja az élő kapcsolatokat.

A helyi próba szimulált lapválasztóval, valódi Chromium MediaRecorderrel, WebSocket-kapcsolattal és FFmpeggel fut. A nyilvános videóformátum tesztje generált MP4-hangmintát használ. Az adott YouTube-videó szolgáltatói elérhetősége, a valódi engedélyablak és a Discordon hallható eredmény külön ellenőrzést igényel.

## Kézi migráció külön teljes mentéssel

1. Először elkülönített PostgreSQL-adatbázist, külön Discord-botot és tesztszervert használj. A meglévő NEXA alapsémának már rendelkezésre kell állnia. A fejlesztői ágon futtasd az `npm ci`, `npm test` és `node --check index.js` parancsokat. Legalább Node 22 szükséges.
2. A mentést és a migrációt tartós, védett helyről futtasd. A `pg_dump` és `pg_restore` legyen kompatibilis a cél PostgreSQL-verziójával. A célhoz tartozó `DATABASE_URL` biztonságos környezeti változóként legyen elérhető. Legyen külön, saját tulajdonú, `0700` jogosultságú mappa a tárolón kívül. A lenti példa útvonalát cseréld a tényleges elérési útra.

```sh
node scripts/evolution-db.cjs status
node scripts/evolution-db.cjs up /secure/backups
node scripts/evolution-db.cjs status
```

3. Az első ellenőrzésnél `ready: true` szükséges. A futtató zárolja a migrációt, teljes egyedi formátumú mentést készít, kiolvassa a mentés tárgylistáját, majd tranzakcióban alkalmazza az SQL-fájlt. Sikertelen mentés vagy ellenőrzés leállítja a műveletet. A végén az `installed` értéke `true` legyen. A tárgylista ellenőrzését egészítsd ki külön üres adatbázisba végzett visszatöltési próbával.
4. A Renderen a `nexabot` egy Node webszolgáltatás Frankfurtban, egy példánnyal. A `main` ág frissítése automatikus telepítést indít. Csak az élesítés jóváhagyása után egyesítsd az ágat. A build `npm ci`, az indítás `npm start`, az állapotellenőrzés `/health`. A kézi migrációval előkészített sémát a szolgáltatás felismeri.
5. Ellenőrizd a korábbi funkciókat kikapcsolt kapcsolóval. A bekapcsoláshoz a migrált környezetben állítsd be a `NEXA_EVOLUTION_ENABLED=1` értéket, indítsd újra a szolgáltatást, majd ellenőrizd a `/health`, `/`, `/login`, `/dashboard` és `/owner/themes` útvonalakat. Friss adatbázisban nincs aktív témaváltás. Meglévő állapotnál az időzítések és próbák folytatódnak.
6. A tesztkörnyezetben ments egy Christmas-piszkozatot, próbáld ki egy szerveren, ellenőrizd a gombokat, majd állítsd le a próbát. Másik szerveren az eredeti színeknek kell megmaradniuk. Az éles globális aktiváláshoz és ütemezéshez külön jóváhagyás szükséges.

## Visszaállítás

1. Egy hibás váltás visszavonásához a főtulajdonos a Theme Center előzményeiben az adott módosítás előtti állapotot választhatja. A teljes kivezetéshez az eredeti színek visszaállítását válaszd. Ezzel az alaptéma, a kézi felülbírálás, a próbák és a naptár is kiürülnek. Várd meg a panelmunkák befejezését. A hibákat javítsd, majd próbáld újra.
2. Kapcsold ki a `NEXA_EVOLUTION_ENABLED` kapcsolót, majd indítsd újra a szolgáltatást. Szükség esetén a Renderen állj vissza az előző működő verzióra. A kapcsoló önmagában megállítja a szinkront, a már átszínezett Discord-üzeneteket nem írja át.
3. Az adatbázist a kód visszaállításakor meg lehet tartani. A `down` a teljes mentés után eltávolítja a telepítési beállításmásolatot, az Evolution fájljait, piszkozatait, kedvenceit, tématörténetét és jogosultságait. Csak szándékos kivezetéskor, leállított írófolyamatok mellett, mentés után futtasd. A futtató új mentést készít, a migráció aktív témák vagy befejezetlen munkák esetén megáll.

```sh
node scripts/evolution-db.cjs down /secure/backups
node scripts/evolution-db.cjs status
```

4. A meglévő auditnapló és a korábbi beállítások megmaradnak. Teljes helyreállításkor a megfelelő mentést előbb külön üres adatbázisba töltsd vissza, például `pg_restore --exit-on-error --no-owner --no-acl -d nexa_restore /secure/backups/mentes.dump` használatával, ahol a fájlnév helyére a mentés tényleges útvonala kerül. Ellenőrizd az adatokat és az időközben érkezett módosításokat az átállás előtt.

## Ellenőrzések

- Az `npm test` 109 tesztje sikeres. A JátékosVC-, PNG-banner- és csomagellenőrzés is átment. Az új tesztek külön futtathatók a `node --test test/evolution.test.js` paranccsal.
- A `test/evolution.test.js` helyi HTTP-szervert, Chromiumot, PGlite-ot és a projekt Discord-panelépítőit használja. A Discord API, a belépés külső válaszai és az üzenetszerkesztések szimuláltak. Ellenőrzött nézetek 390, 820 és 1280 képponton, magyar és angol felülettel, kikapcsolt és csökkentett mozgással.
- A tesztek ellenőrzik a jogosulatlan módosításokat, a CSRF-védelmet, a szerverhatárokat, a kedvencek elkülönítését, a privát feltöltéseket, a karácsonyi időzítés határait, az adatbázis újraolvasását, az ütközéseket, a zárolásokat, a gombok megőrzését és a visszaállítást.
- Külön helyi PostgreSQL 17 próbán sikerült a mentés, a fel- és visszamigrálás, az ismételt futtatás és a mentés visszatöltése egy másik adatbázisba. A visszatöltött mintában egy korábbi tulajdonosi rekord és két témaverzió volt. A külön indítási próba ellenőrizte a párhuzamos telepítést, a beállításmentést és az üres panelsort is. Éles adatot a teszt nem használt.

- A Music Center tesztjeiben a Chromium valódi HTTP-kéréssel próbálja ki a fájlküldést és a Színpad nézetet. A külső YouTube-válaszokat és a Discord hangkapcsolatot a teszt helyettesíti. A helyi hangpróba valódi WAV-mintát vezet át az FFmpeg és az Opus feldolgozásán.

## Még hiányzik

- A régebbi kezelőoldalak teljes kétnyelvű átalakítása, az összes egyedi ünnepi logó és motívum, a Discord-profilok tényleges avatar- és bannerváltása, a kártyaképek és ikonok teljes szinkronja. Az avatar és a banner jelenleg előnézeti elem.
- Az Őrszem menthető próbái, 5 és 30 másodperces ellenőrzései, összevont privát jelzései és a jóváhagyáshoz kötött újbóli közzététel. A korábbi ticketpanel-javító működése megmaradt.
- A Stream Center fiókcsatolása, közzétételi engedélyei, eseményfeldolgozása, összevont élő kártyája, rangjai, feliratkozásai és statisztikái. A témaszerkesztő streamkártyája minta.
- Az Owner Center 2.0 többi nézete és a tervben felsorolt további bővítések a szimulátorhoz, automatizáláshoz, aktivitástérképhez, beállítás-visszaállításhoz, űrlapokhoz, üdvözléshez, státuszhoz, visszajelzésekhez, eseményekhez, beállítási segédhez és ticketkezeléshez. A már meglévő modulok továbbra is használhatók.
- A korábbi ingyenes működés megmaradt. Az előfizetési csomagok és fizetési felületek továbbra is rejtve vannak.

## Külső hozzáféréssel ellenőrizhető

Az élesítés előtt külön Discord-tesztalkalmazás és tesztszerver szükséges a valódi OAuth-belépés, az API-korlátok, a profilok és a gombok ellenőrzéséhez. A későbbi streamintegrációhoz saját platformalkalmazások, engedélyezett visszahívási címek, hitelesített eseményvégpontok és tesztalkotói fiókok szükségesek. A Twitch EventSub, a YouTube Live, a Kick és a TikTok Login Kit elérhető jogosultságait külön kell igazolni. A fiókcsatolás önmagában nem jelent engedélyt nyilvános értesítésre.
