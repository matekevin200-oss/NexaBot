# NEXA Next Generation

## GENESIS próbaüzem

A GENESIS a meglévő Discord-bejelentkezést, szerverjogosultságokat, AI-szolgáltatót és konfigurációverziózást használja. A Discord-szerver tulajdonosa és a Szerver kezelése jogosultsággal rendelkező tagok kaphatnak hozzáférést. A tervezéshez és a jóváhagyáshoz a meglévő, Ultimate csomaghoz tartozó AI-modulnak aktívnak kell lennie, és a felhasználónak rendelkeznie kell NEXA AI-hozzáféréssel.

1. Az alkalmazás környezetében add meg a tesztelendő szerver Discord-azonosítóját a `NEXA_GENESIS_GUILDS` változóban. Több azonosítót vessző választ el. Üres értéknél szünetel a tervezés és az alkalmazás.
2. A meglévő `DATABASE_URL` és `OPENAI_API_KEY` beállítások szükségesek. Az `OPENAI_MODEL` beállítás az Intelligence által már használt modellt választja.
3. Discord-bejelentkezés után válassz szervert, majd nyisd meg a **GENESIS** fület. Közvetlen útvonala `/dashboard/guild/<szerverazonosító>/next/genesis`.
4. Adj meg magyar vagy angol célt. Például „A nyitott ticketek tagonkénti limitjét emeld háromra, és írd le, mit érdemes utána figyelnem.” A jelölőnégyzettel engedélyezheted a cél, a támogatott beállítási értékek és az összesített mutatók elküldését az AI-szolgáltatónak.
5. Ellenőrizd a lépéseket és az előtte–utána nézetet. A saját terved jóváhagyására 24 óra áll rendelkezésedre. A mentés verziót és auditbejegyzést készít.
6. Az alkalmazott tervnél nézd meg a kiinduló és az aktuális, rögzített mutatókat. A **Módosítások visszavonása** csak akkor állítja vissza a tervben érintett értékeket, ha azok az alkalmazás óta továbbra is megegyeznek a tervben szereplő értékekkel. Szüneteltetéskor a közvetlen útvonalon továbbra is elérhető a visszavonás, amíg a terv megvan, és rendelkezel szerverkezelési jogosultsággal.

A próbaüzem az üdvözlőmodul kapcsolóját, a tagonként nyitható ticketek limitjét és a lezáráskori ticketátirat kapcsolóját tudja módosítani. A többi célhoz a terv kézi lépéseket javasolhat. A szolgáltató hívása legfeljebb 45 másodpercig fut, a válaszkeret 1800 token, a szerverenkénti keret öt kérés óránként. A tervek megőrzési idejét a meglévő `AI_HISTORY_RETENTION_DAYS` szabályozza, az alapérték 30 nap.

## A fejlesztés függőségi sorrendje

1. A meglévő hitelesítés, jogosultságkezelés, konfigurációmentés és naplózás ellenőrzése. A GENESIS próbaüzeme ezeket már használja.
2. Rewind és Digital Twin fejlesztése a változtatások próbafuttatásához, visszaállításához és a mentések hordozásához.
3. Godmode és GENESIS művelettípusok bővítése a Discord API és a jogosultsági hierarchia korlátai szerint.
4. Sentinel, Autopilot és Self-Healing fejlesztése az ellenőrzött eseményekre, tudásbázisra, emberi átadásra és a meglévő háttérfeladatokra építve.
5. Pulse, Creator Engine és Command Center integrációja a rögzített mutatókkal, a jogosultságokkal és az elkészült modulokkal.

## Rewind titkosított pillanatképek

A Rewind a Discord-szerver tulajdonosának érhető el a `/dashboard/guild/<szerverazonosító>/rewind` oldalon. Az első kézi pillanatkép elindítja az óránkénti ellenőrzést. Ha változás történt, az alkalmazás új pillanatképet ment.

1. Hozz létre egy 32 bájtos, Base64URL kódolt mentési kulcsot a következő paranccsal. Az értéket titkos környezeti változóként add meg a `NEXA_REWIND_BACKUP_KEYS` beállításban.

   ```sh
   node -p "require('node:crypto').randomBytes(32).toString('base64url')"
   ```

2. A kulcs beállítása után az új Rewind pillanatképek AES-256-GCM titkosítással kerülnek az adatbázisba. A korábbi pillanatképek továbbra is olvashatók és titkosított fájlba exportálhatók. A beállítás a Rewind pillanatképeire vonatkozik. A konfigurációverziók és a ChronoGuard külön tárolókat használnak.
3. Válassz pillanatképet és nyisd meg a változásokat. A **Titkosított mentés letöltése** gomb JSON-fájlt ad.
4. A **Mentés importálása** űrlapon töltheted vissza ugyanezt a fájlt a hozzá tartozó Discord-szerveren. A felső fájlméret 8 MiB. Az azonos tartalmú ismételt import a már importált pillanatképet nyitja meg.
5. A feltöltés után a változáslistában válaszd ki a visszaállítandó elemeket, futtasd a próbaüzemet, majd hagyd jóvá a tervet. A NEXA a Discord által engedélyezett szerepköröket, csatornákat és kapcsolódó beállításokat tudja helyreállítani. Az újra létrehozott szerepkörök és csatornák új Discord-azonosítót kapnak. Üzenetek, privát üzenetek, illetve a tagok korábbi szerepkör-kiosztásai nem részei a pillanatképnek.

Kulcscsere esetén az új kulcs kerüljön a lista elejére, a régebbiek utána, vesszővel elválasztva. A régi mentésekhez a saját kulcsuk szükséges. A kulcsot a mentésfájloktól elkülönítve őrizd.

## Pulse ticketválaszidő

A **Statisztikák** oldalon válassz kezdő- és zárónapot. Az első rögzített ügyintézői válaszig eltelt idő mediánja és átlaga a kiválasztott UTC-napokon nyitott ticketekből számol. A kártya a minta nagyságát is megmutatja a nyitott ticketek számához viszonyítva. Hiányzó vagy a ticket megnyitása előtti időpont kimarad a számításból. A GENESIS az utolsó hét UTC-nap összesített válaszidejét megjeleníti a kiinduló és az aktuális mutatók között. Régebben mentett GENESIS-tervek korábbi kiinduló adatai a mentéskori mezőket tartalmazzák.

## Build és ellenőrzés

A forrásváltozások futtatásához használd az `npm start` parancsot, amely friss bundle-t készít a `src/` alapján. A bundle önállóan is újraépíthető a `node scripts/build-bundle.cjs` paranccsal. A három új integrációs ellenőrzés a `node --test test/genesis.test.js test/rewind.test.js test/pulse.test.js` paranccsal futtatható. A teljes tesztcsomag az `npm test` paranccsal fut. A BELV-ellenőrzés védi a Discord rangsorrendjét és az állományfrissítő működését. Az állományt a `/allomany frissites` parancs és a meglévő automatikus figyelő frissíti.

## Autopilot ticket Copilot

A `NEXA_AUTOPILOT_GUILDS` változóban felsorolt szervereken a meglévő AI-modulhoz és az adott tickethez hozzáférő ügyintéző a ticket oldalán válaszjavaslatot, átadási összefoglalót vagy magyar, illetve angol fordítást készíthet. Minden futáshoz hozzájárulás szükséges az adott ügy legfeljebb 12 rögzített, nyilvános ügyüzenetének és a találó, jóváhagyott tudásbázis-bejegyzéseknek a továbbításához. A piszkozat 24 óráig érhető el a készítőjének. Az ügyintéző dönti el, melyik részt másolja át a válaszba és mikor küldi el. Az óránkénti keret szerverenként tíz kérés.

A **Ticketek → Autopilot tudásbázis** oldalon a szerverkezelők jóváhagyhatják a felhasználható válaszokat, kategóriához köthetik vagy inaktiválhatják azokat.

## Sentinel incidensek

A **Biztonsági radar** a Discord auditnaplójából rögzíti például az Adminisztrátor, a Rangok kezelése és a Webhookok kezelése engedélyek új kiosztását. Az incidens megnyitása után a szerverkezelő rögzítheti a vizsgálat állapotát és indoklását, többek között téves riasztásként jelölheti az eseményt. Az eredeti auditbizonyíték és a vizsgálat előzményei visszanézhetők.

## Self-Healing üzenetkézbesítés

Az ütemezett üzenet előkészítésekor észlelt átmeneti kapcsolati hibákat a háttérfolyamat 30, 60 és 120 másodperces késleltetéssel, legfeljebb háromszor próbálja újra. Az automatizálási futásnapló mutatja a következő próbálkozás időpontját. Ha a küldés már elindult és a Discord eredménye bizonytalan, az ügyintéző a csatornában ellenőrizheti a kézbesítést.

## Digital Twin jogosultság-előnézet

A **Jogosultságszimulátor → Virtuális tag** részen válassz kiinduló és tervezett rangkészletet. Csatorna kiválasztásakor a szimuláció a csatorna rangokra és az `@everyone` rangra vonatkozó felülírásait is figyelembe veszi. Az eredmény az új, elveszített és megmaradt jogosultságokat mutatja. A virtuális tagnak nincs egyéni csatornafelülírása. A szimuláció a Discordon sem rangot, sem csatornát nem módosít.

## Creator Engine piactér

A **Workflow Marketplace** oldal a jóváhagyott sablonok 1–5 pontos átlagát és az értékelések számát mutatja. Bejelentkezve más készítők nyilvános sablonjait értékelheted. Sablononként egy saját értékelésed van, amelyet később módosíthatsz.
