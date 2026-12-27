# NEXA 5.0 Next Generation · build 25.15.0

A meglévő NEXA továbbfejlesztése. A csomagolt futó alkalmazás a gyökér `index.js` fájlból indul.

Node >=22; az éles függőségek: discord.js 14.27.0, @discordjs/voice 0.19.2, dotenv 16.6.1, ffmpeg-static 5.2.0, opusscript 0.0.8 és pg ^8.23.0. Telepítéskor az éles adatbázist és titkokat őrizd meg.

## Kiadási központ

A fő tulajdonos az [Owner Centerben](https://nexabot-25vo.onrender.com/owner/launch) kezeli a tíz közösségi programot és az ORBIT-ot. Az alapállapot mindegyiknél zárt. [Kipróbálás, kiadás és visszavonás](docs/KIADASOK.md)

## NEXA ORBIT · 2027-es előzetes

A közösségi expedíciók alapértelmezésben ki vannak kapcsolva. [Kiadási útmutató, játékszabályok és képernyőkép](docs/ORBIT-2027.md) · [Önállóan megnyitható demó](docs/NEXA-ORBIT-2027.html)

## Fejlesztés

A hiteles forrás a `src/` könyvtár; a `module-order.txt` határozza meg a csomagolás sorrendjét. A régi gyökérszintű modulfájlok nem részei a buildnek.

- Build: `python3 bundle.py`
- Ellenőrzések: `npm test`
- Az ellenőrzés a forrásmodulok szintaxisát, a BELV jogosultsági és nyilvántartási szabályait, a szolgálati idő és pénzügyi levonás fontos invariánsait, valamint az `index.js` és a források egyezését vizsgálja.

BELV dokumentum-jóváhagyásnál add meg a szerveren a `BELV_APPROVAL_ROLE_ID` környezeti változót (vagy az Owner Center dokumentumbeállításában a jóváhagyó rangazonosítót). Rangnév alapján jóváhagyást a BELV nem fogad el.

## Szervertagság

A fő tulajdonos az **Owner Center → Szerverek** vagy a **Szervertagság** oldalon választhatja ki a szervert. A **NEXA kiléptetése** gomb megmutatja a szerver nevét és azonosítóját. A **Mégse** megszakítja a műveletet, az **Igen, lépjen ki** azonnal kilépteti a botot. A beállítások és a megszerzett XP megmaradnak. A bot újra meghívható.

## Havi szerverösszesítő

A **Statisztikák** oldalon a folyó hónap üzenetszáma, belépései, távozásai, legaktívabb napja, új ticketjei és a rögzített első ügyintézői válaszok mediánja látható. A programajánló az utolsó 28 lezárt UTC-nap üzeneteit hasonlítja össze a hét napjai szerint. Legalább hét megfigyelt nap, egyértelmű csúcs és a legaktívabb hétköznapon legalább két külön megfigyelés kell az ajánláshoz.

A NEXA minden hónap első napján budapesti idő szerint 9 órától küldi az előző UTC-hónap összesítőjét a szerver aktuális Discord-tulajdonosának. Az első jelentés az aktiválás hónapjának lezárása után esedékes. A számok a rögzített eseményeket mutatják, kimaradás esetén hiányosak lehetnek. Az üzenet kizárólag összesített adatokat tartalmaz. A tulajdonos a Statisztikák oldalon kikapcsolhatja a saját havi üzenetét.

A küldést a bot PostgreSQL-ben követi szerverenként és hónaponként. Tiltott privát üzenet esetén a jelentés a webes felületen érhető el. Bizonytalan kézbesítés után a bot nem ismétli meg automatikusan a küldést. Egyértelmű sebességkorlátozás után legfeljebb két újrapróbálkozás történik.

## NEXA AI a ticketekben

A támogatási és egyéb ticketekben az AI a kérdező számára is olvasható hivatalos Discord-kiírásokat, a szabályzati csatornát és a jóváhagyott tudásbázist használja. A botnak a forráscsatornában szüksége van a csatorna megtekintésére és az üzenetelőzmények olvasására. A szabályokat érdemes szövegként vagy beágyazott üzenetben közzétenni. A képek és a csatolt PDF-ek tartalmát a kereső nem olvassa.

Szabályértelmezésnél a bot ellenőrzi az idézetet, és Discord-forrás esetén az eredeti bejegyzésre hivatkozik. Bizonytalan esetben az **Emberi ügyintéző** gombbal kérhetsz segítséget. A ticketekhez tartozó AI engedélyezése és az emberi átvétel feltételei változatlanok.

## XP tevékenységenként

A **Szintek és jutalmak** oldalon vagy a `/beallitas szintek` paranccsal az egész szerverre egységesen állíthatod be a jutalmakat.

- Üzeneteknél a minimum és a maximum közötti XP jár. Fix jutalomhoz írd be mindkét helyre ugyanazt az értéket.
- A kapott reakcióért az üzenet szerzője kaphat XP-t, üzenetenként egyszer. Az üzenetekhez és a reakciókhoz külön várakozási idő tartozik.
- A hangcsatornánál az időszak hosszát, az érte járó XP-t, a minimumlétszámot és a némítás szabályát állíthatod.
- A képernyőmegosztási bónusz a hangcsatornás XP mellé jár. A 0 kikapcsolja a bónuszt.

## Szerverpróba

A szerver tulajdonosa és a **Szerver kezelése** joggal rendelkezők a webes beállításoknál nyithatják meg a **Szerverpróba** nézetet. Állítsd be a belépési és a választás utáni rangokat, majd indítsd el a próbát. Az @everyone mindkét oldalon érvényes. Szűrhetsz a megnyíló és eltűnő csatornákra, a hangszobákra vagy egy hiányzó jogosultság nevére.

A próba jelzi például, ha egy rang választópaneljét csak a rang megszerzése után lehet elolvasni. A mentett paneladatokat és a Discord aktuális jogosultságait használja. A csatornákból nem olvas üzeneteket, rangokat és engedélyeket sem módosít. A kezelő elől rejtett csatornák, privát NEXA-ticketek, egyéni felülírások és időkorlátok kimaradnak.

## NEXA AI minden szervertagnak

Az **Owner Center → Jogosultságok → Globális AI-hozzáférés** részen a fő tulajdonos válthat a tagok és az engedélylista között. Az első kiadáskor a tagok hozzáférése aktív, ahol a szerver AI modulja be van kapcsolva. A kapcsoló a meglévő owner-beállítások között tárolódik. Az engedélylista, a külön blokkolások, a kezelői jogok és a személyes memóriához adott hozzájárulás megmaradnak. A több AI-kérés növelheti a Gemini-keret felhasználását.

A tagok szerveren belül kérdezhetnek. A **Privát AI** gomb a külön engedéllyel nem rendelkező tagoknak csak általuk látható kérdésablakot nyit. A közvetlen üzenetben használható AI továbbra is az ownereké és az engedélylistán lévőké. A szerverenkénti ticketautomatizálás beállításait a kapcsoló nem módosítja.

### Privát webes chat

A menüben válaszd a [NEXA AI](https://nexabot-25vo.onrender.com/ai) oldalt, jelentkezz be Discorddal, majd válassz egy közös szervert. A tagság elég, ha a szerveren az AI aktív és van hozzáférésed. A NEXA a szerver publikus adatait, az engedélyezett szerverismeretet és a helyi súgót is használhatja. Az ötletkártyák szerkeszthető kérdést írnak a mezőbe. Asztali gépen az Enter küld, a Shift+Enter sort tör.

A chat a böngészőlaphoz és a bejelentkezett fiókhoz tartozik. A szerver legfeljebb az utolsó négy párt tartja ideiglenesen a memóriában. Az **Új beszélgetés** gomb és a szerverváltás törli az előzményt. A webes üzenetek nem kerülnek az Owner Centerbe vagy a Discord személyes memóriájába.

A telepítés a meglévő Discord OAuth és Gemini beállításokat használja. Új környezeti változó vagy adatbázis-migráció nem szükséges. A Netlify belépőoldal a `NEXA_DASHBOARD_URL` alapján mutatja a chat linkjét. Ellenőrzéshez futtasd az `npm test` parancsot. Jóváhagyás után a `main` frissítése elindítja a Render kiadását. Ellenőrizd a `/health` választ és a `/ai` bejelentkezést. Visszaállításhoz a megelőző működő Render-kiadásra lehet visszaváltani, majd a módosítást visszavonni a főágon a Netlify-linkkel együtt.

### AI-kérdések az Owner Centerben

Az **Owner Center → AI-kérdések** oldalon a bot fő tulajdonosa az utolsó hét nap nyilvános AI-kérdéseit látja, szerver és kérdező szerint szűrve. A lista a bevezetéstől indul. A bot csak sikeres válasz után tárol hivatkozást a nyilvános AI-csatornában vagy a NEXA említésével feltett kérdésre. A nevet és a szöveget az oldal a Discordról kéri le, a fő tulajdonos aktuális tagságát és olvasási jogát is ellenőrzi. Az eredeti üzenet a kártyáról megnyitható. A DM-ek, ticketek, privát válaszok és a személyes memória kimaradnak.

A `/nexa kerdes` parancsnál a `megosztas` alapból ki van kapcsolva. Ha a kérdező bekapcsolja, az adott kérdés és a neve hét napra megjelenik a fő tulajdonosnak. A válasz privát marad. A kérdező a válasznál lévő gombbal vagy a `/nexa felejts` megosztott kérdésekre vonatkozó lehetőségével visszavonhatja a megosztást. A név és a szöveg titkosításához a bot külön kulcsot származtat a legalább 32 bájtos `DISCORD_CLIENT_SECRET` értékből. Kulcscsere után a korábbi megosztások nem olvashatók.

## ✦ Szilveszter és személyes időkapszula

A Discord-számlálón a **Visszaszámlálás nagyban** gomb nyitja meg a webes oldalt. A weben a **10 mp-es próba** bármikor leállítható a kilépés gombbal vagy az Esc billentyűvel. A próba csak a saját böngészőlapodra hat. Az utolsó percben a szilveszteri oldalon a látható számláló kitölti az ablakot. A főoldali számláló a helyén marad. Az utolsó tíz másodpercben a számok aranyszínűre váltanak. A színvilág és az aláírás a képeslapnál állítható. A megosztott link személyes adatot nem tartalmaz.

A `/ujev?lang=hu` és a `/ujev?lang=en` oldalon teljes képernyőn is követheted a visszaszámlálást 2027. január 1. budapesti éjfélig. A főoldali köszöntő január 4-én eltűnik. A képeslapot saját felirattal, három színvilágban mentheted 1600 × 900 képpontos PNG-ként. A böngésződ készíti el. A megosztás gomb csak az oldal címét másolja.

A Discordon az `/idokapszula` parancs a saját leveleidet listázza. Új levélhez válaszd ki a `mikor` mezőt. Az angol parancs `/time-capsule`, az opció neve `when`. A weben az `/idokapszula` oldalon ugyanazzal a Discord-fiókkal jelentkezz be. A nyitás időpontja a következő budapesti újév vagy 7, 30, illetve 100 nap múlva lehet. Három, egyenként legfeljebb 750 karakteres levelet tarthatsz meg. A weben megerősítés után bármikor törölheted őket. Nincs automatikus értesítés.

Az üzemeltetéshez PostgreSQL szükséges. A bot induláskor létrehozza a táblát. A legalább 32 bájtos, véletlenszerű `NEXA_CAPSULE_KEY` értéket az első használat előtt érdemes beállítani. Ennek hiányában a bot a legalább 32 bájtos `DISCORD_CLIENT_SECRET` értékből származtat külön kulcsot. A használt titok cseréje vagy utólagos átállás másik kulcsra migráció nélkül olvashatatlanná teszi a régi leveleket. A kulcsot a mentésektől elkülönítve őrizd.

## 🏆 NEXA Arena

Versenyt szerverkezelési vagy eseménykezelési joggal készíthetsz elő. A **`/arena`** parancs a csatorna aktuális versenyét mutatja. Új versenyhez add meg a **nev** mezőt is.

1. Egy szövegcsatornában írd be, hogy `/arena nev:Midnight Cup csapat:2v2 letszam:16`. Az előnézetet csak te látod. A **Nevezés megnyitása** gomb teszi közzé a panelt.
2. A tagok a **Nevezek** gombbal kerülnek a listára. Legfeljebb 32 játékos és 8 tartalék jelentkezhet. A sorsolás előtt visszalépő játékos helyére a várólista első tagja kerül.
3. A **Szervezés → Sorsolás és indítás** lezárja a nevezést. Legalább két teljes csapat kell. A választható létszám 1v1, 2v2, 3v3 vagy 5v5. A NEXA véletlenszerűen alakítja ki a csapatokat és a párosításokat. Szükség esetén erőnyerőket sorsol.
4. A **Meccsem** alatt mindkét oldalról egy ember jelöli meg a győztest. Egyezéskor a győztes továbbjut. Vita vagy távolmaradás esetén a **Szervezés** menüben válaszd ki a meccset, majd a továbbjutót. Ez a döntés végleges.
5. Az **Élő ágrajz** a weben 20 másodpercenként frissül. A **Meccsem** a saját párosításodhoz ugrik. Az első két helyezett és a kiesett elődöntősök megjelennek a Discord-panelen.

Csatornánként egy verseny futhat. Ha eltűnt az üzenet, az `/arena` menüből frissíthető a panel. Új üzenet csak igazoltan törölt panel pótlására készül. A bejelentkezett nézőnek a Discord-csatorna és az üzenetelőzmények olvasására, valamint az Aréna használatára is jogosultnak kell lennie.

[Üzemeltetési leírás és képernyőkép](docs/ARENA.md)

## NEXA Music Center

### Zene YouTube-linkkel, feltöltés nélkül

Lépj be egy hangcsatornába, indítsd el a `/play` parancsot, és a `query` mezőbe másold be a YouTube-linket. A NEXA a szerverről játssza le az elérhető hangot. Ehhez külön gép vagy DJ nem kell.

Ha a YouTube nem ad hangot, a bot a szerver zenetárában, majd az Audiuson keres. Ha nincs pontos egyezés, az Internet Archive CC0 vagy Public Domain Mark jelölésű felvételeit is ellenőrzi. Csak egyező előadó és teljes cím esetén választ automatikusan. Az archívumból egyértelműen azonosítható, egyetlen nyilvános MP3-at tartalmazó tételeket fogad el. A cím és az előadó egyezése önmagában nem garantálja, hogy a két felvétel azonos.

Ha nincs alkalmas forrás, a Discord hangcsatornájában nyisd meg a **🚀 Alkalmazások → Watch Together** menüt, és a keresőbe másold be a NEXA válaszában kapott linket. A webes lejátszóban a **Link másolása** gomb is segít. A többiek a **Csatlakozás** gombbal léphetnek be. Ez külön Discord-tevékenység, saját lejátszási listával. A NEXA nem indítja el helyetted. A szerveren engedélyezni kell a tevékenységeket, és a YouTube korlátozhatja a beágyazást.

### Közös YouTube-lejátszás DJ-vel

1. A DJ csatlakozik a hangcsatornához, majd asztali Chrome-ban vagy Edge-ben a szerver **Zene** oldaláról megnyitja a **DJ-módot**. Ehhez webes zenei hozzáférés, zenevezérlési jogosultság és beszédjog szükséges.
2. A **DJ-mód indítása** után a DJ a **NEXA DJ** böngészőlapot választja a lap hangjával együtt. A lapot a zenehallgatás végéig nyitva kell hagyni. A megosztás kizárólag erre a lapra vonatkozik. A bot csak a hangot kapja meg.
3. A szobában a zenevezérlésre jogosult tagok a `/play` parancs `query` mezőjébe illesztik a YouTube-linket. A következő link a várólistára kerül. A privát válaszban szüneteltetni, léptetni, hangerőt állítani, új számot kérni és a listát megnézni is lehet. A frissítés az aktuális állapotot mutatja.
4. A DJ a **Megosztás befejezése** gombbal zárhatja le a kapcsolatot. A lap bezárása, a hangcsatornából kilépés, a jogosultság megszűnése vagy 30 perc tétlenség is bontja a megosztást. Új kapcsolathoz új engedély kell.

Ha a bot szerverén a YouTube bejelentkezést kér, a Discord-válasz **DJ-mód indítása** gombja a kiválasztott videót készíti elő. A böngésző kérheti a lejátszás kézi indítását. Nem minden videó engedélyezi a beágyazást. Amennyiben a videó hangja nem indul el, a NEXA megpróbálja a szerverhez rendelt forrást vagy azonos című és előadójú felvételt. Csak megosztásra engedélyezett tartalmat használj.

### Cím szerinti keresés és szerveres lejátszás

Lépj be egy hangcsatornába. A `/play` parancsnál írd a szám címét vagy az előadó nevét a `query` mezőbe az első találat lejátszásához. A `/zene kereses` és a `/music search` legfeljebb öt zenetári vagy Audius-találatot mutat. A listából a keresést indító tag három percig választhat.

A `/zene panel` vagy a `/musicpanel` paranccsal helyezd ki a panelt a zenekérések szövegcsatornájába. A hangcsatornában lévő tagok itt közvetlenül is beírhatják a címet, vagy használhatják a **Zenekeresés** gombot. A rövid zenekérések értelmezéséhez a bot a ticketek Gemini-beállításait használja (`GEMINI_API_KEY`, `NEXA_TICKET_GEMINI_MODEL`). A Gemini kiesésekor az eredeti szöveg alapján keres. A webes irányítópult **Zene** menüjében is kereshetsz és vezérelheted a kiválasztott csatornát.

A webes **Zene** kereső üres mezőjébe illessz be egy YouTube-videólinket. A beillesztés automatikusan lejátszást kér, folyamatban lévő zene esetén a szám a várólistára kerül. A `youtube.com/watch?v=…&list=RD…&start_radio=1` formából csak a kiválasztott videó indul. A `https://` előtag elhagyható. A zenepanelen, a `/play`, a `/zene kereses` és a `/music search` parancsnál ugyanez a link működik beküldés után.

A **Cím vagy link** gombbal előadót, számcímet vagy YouTube-linket adhatsz meg. A zenepanel csatornájában egy külön üzenetben küldött YouTube-videólink is lejátszást kér, ha hangcsatornában vagy. Más szövegcsatornákat ez nem érint. A NEXA a szerveren beállított hangforrást használja elsőként. Ennek hiányában a nyilvános videóhoz közvetlenül elérhető hangot próbálja indítani. Kapcsolati hibánál a NEXA a cím lekérésére használt HTTPS-kapcsolattal is megpróbálja elérni a lejátszót. Ha az átmeneti hiba továbbra is fennáll, ellenőrzi ugyanannak a videónak a nyilvános oldalát. Bejelentkezést igénylő vagy védett tartalomnál nem próbálkozik tovább a YouTube-on. Egyes videókhoz a YouTube nem ad lejátszható hangot a szerverről. Spotify-linknél a bot a beállított hangforrást és a szám adatait használja.

Ha nincs elérhető külön hangsáv, a NEXA az adott nyilvános videó közvetlenül elérhető, hangot is tartalmazó MP4 vagy WebM változatát is ellenőrzi. Csak a hang jut el a Discordra.

Ha csak a cím és az előadó érhető el, a NEXA az Audiuson is keres. Azonos előadó és teljes cím esetén elindíthatja a találatot. Más verziók közül te választhatsz. A közvetlen HTTPS hangfájlok tartományát a **Zene** menüben vagy a `NEXA_MUSIC_ALLOWED_HOSTS` változóban lehet engedélyezni. A **Zene → Jogosultságok és hangforrások** részben egy YouTube- vagy Spotify-linkhez saját engedélyezett hangforrást is rendelhetsz.

A hangforrás-hozzárendelésben a két URL után egy harmadik mező is megadható, például `YouTube-link | HTTPS-hanglink | Előadó - Számcím`. A névvel ellátott szám a címével és az eredeti linkkel is indítható. A kétmezős sorok továbbra is használhatók.

**Üzemeltetői hangpróba** – A `NEXA_MUSIC_PROBE` opcionális beállítás formája `videóazonosító@Unix-időbélyeg`, másodpercben. Indításkor a bot a megadott időtől számított 15 percen belül folyamatonként egyszer ellenőrzi a nyilvános forrást. A `NEXA MUSIC check · decoded-audio` azt jelzi, hogy az FFmpeg hangot dekódolt. A próba nem csatlakozik Discordra, nem ír fájlt és nem változtat a várólistákon. A naplóban csak az eredmény és a hibakategória jelenik meg. A próba után ürítsd a változót.

**Böngészőlap hangja** – Ha a videóhoz nincs elérhető hangforrás, a webes Zene oldalon külön, saját engedéllyel megoszthatod egy másik lap hangját. Ehhez asztali Chrome vagy Edge, webes zenei hozzáférés, üres lejátszó és beszédjog kell a saját hangcsatornádban. Nyisd meg az engedéllyel megosztható forrást egy másik lapon. A NEXA oldalán kattints a **Lap kiválasztása és megosztás** gombra, majd a lapválasztóban kapcsold be a laphangot. Ha a böngésző vagy a forrás tiltja a hangmegosztást, válassz másik engedélyezett forrást.

A NEXA csak a lap hangját kapja meg. A megosztás leállításakor, a hangcsatorna elhagyásakor vagy legkésőbb 30 perc elteltével véget ér az átvitel. Az élő adás nem kerül az előzményekbe és nem ismétlődik. A megosztás vezérlőgombja nem indítja újra az éppen szóló zenét.

**Saját hangfájl** megosztásához használd a Discord-panel **Hangfájl** gombját (legfeljebb 25 MB, a Discord saját korlátján belül), vagy a webes **Zene** oldalon húzd a fájlt a feltöltőre, és kattints a **Fájl lejátszása** gombra (legfeljebb 12 MB). Ha már szól zene, a következő szám a várólistára kerül. Egy feltöltésből legfeljebb 30 perc szól. A fájl neve megjelenhet a panelen, és a hangot a csatornában mindenki hallja. Csak megosztható fájlt válassz.

A webes **Színpad** gomb egész ablakos nézetben mutatja a borítót, az időt, a hangcsatornát és a következő számot. A hang a Discordon szól. Az Esc visszavisz a lejátszóhoz, a zene folytatódik.

### Két hangcsatorna egy szerveren

A Discord botfiókonként egy hangkapcsolatot enged szerverenként. Hozz létre egy második botot a [Discord Developer Portalon](https://discord.com/developers/applications), majd mentsd a külön tokenjét a Renderen a `nexabot` szolgáltatás `NEXA_MUSIC_SECOND_BOT_TOKEN` környezeti változójába. Az újraindítás után a szerverkezelők a **Zene → Második NEXA bot meghívása** gombbal adhatják hozzá a segédbotot. Mindkét fióknak legyen Csatorna megtekintése, Csatlakozás és Beszéd joga.

Indíts lejátszást mindkét hangcsatornából a fő bot parancsaival. A második lejátszó automatikusan csatlakozik, külön várólistával, hangerővel és ismétlési móddal. A 24/7 beállítás a fő botot foglalja le a megadott csatornára.

A bot indítása: `npm start`. Az élesítést a Render automatikus telepítése végzi a `main` frissítése után.
