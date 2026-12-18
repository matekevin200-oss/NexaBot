# NEXA 5.0 Next Generation · build 25.15.0

A meglévő NEXA továbbfejlesztése. A csomagolt futó alkalmazás a gyökér `index.js` fájlból indul.

Node >=22; az éles függőségek: discord.js 14.27.0, @discordjs/voice 0.19.2, dotenv 16.6.1, ffmpeg-static 5.2.0, opusscript 0.0.8 és pg ^8.23.0. Telepítéskor az éles adatbázist és titkokat őrizd meg.

## Fejlesztés

A hiteles forrás a `src/` könyvtár; a `module-order.txt` határozza meg a csomagolás sorrendjét. A régi gyökérszintű modulfájlok nem részei a buildnek.

- Build: `python3 bundle.py`
- Ellenőrzések: `npm test`
- Az ellenőrzés a forrásmodulok szintaxisát, a BELV jogosultsági és nyilvántartási szabályait, a szolgálati idő és pénzügyi levonás fontos invariánsait, valamint az `index.js` és a források egyezését vizsgálja.

BELV dokumentum-jóváhagyásnál add meg a szerveren a `BELV_APPROVAL_ROLE_ID` környezeti változót (vagy az Owner Center dokumentumbeállításában a jóváhagyó rangazonosítót). Rangnév alapján jóváhagyást a BELV nem fogad el.

## XP csatornánként

A webes vezérlőpulton a **Szintek és jutalmak → XP csatornánként** résznél válassz csatornát, majd kattints a **+ Hozzáadás** gombra. A módosításokat mentsd el az oldal alján.

- Üzenetekre fix XP-t, kapott reakciókra a szerzőnek járó jutalmat adhatsz meg. A szálak a szülőcsatorna értékeit követik. A várakozási idő a szerver összes csatornájára együtt érvényes.
- Hangcsatornában az időszak hosszát, az érte járó XP-t és a képernyőmegosztási bónuszt is beállíthatod. A saját hangbeállítással rendelkező szobák a megkezdett időt külön tárolják.
- Üres mezőnél a szerver alapértéke érvényesül. A 0 XP az adott jutalmat, az **XP kikapcsolása** gomb a csatorna minden jutalmát kikapcsolja. Az **Alapértékek** gomb eltávolítja a csatorna beállításait. A már megszerzett XP megmarad.
- A szintrendszert és a használni kívánt XP-forrásokat a szerveren is engedélyezd. Az AFK-szobáért és az AI-csatorna üzeneteiért továbbra sem jár XP.

Discordon a `/beallitas csatorna-xp` parancsnál válassz csatornát. Ha csak a csatornát adod meg, látod az egyedi értékeket. Módosításkor csak a megadott mezők változnak. A `torles:True` visszaállítja a szerver alapértékeit. Például `hang-xp:20 hang-perc:5 megosztas-xp:5` beállításnál öt percenként 20 XP jár, folyamatos képernyőmegosztással összesen 25 XP.

## NEXA Music Center

Lépj be egy hangcsatornába. A `/play` parancsnál írd a szám címét vagy az előadó nevét a `query` mezőbe az első találat lejátszásához. A `/zene kereses` és a `/music search` legfeljebb öt lejátszható Audius-találatot mutat. A listából a keresést indító tag három percig választhat.

A `/zene panel` vagy a `/musicpanel` paranccsal helyezd ki a panelt a zenekérések szövegcsatornájába. A hangcsatornában lévő tagok itt közvetlenül is beírhatják a címet, vagy használhatják a **Zenekeresés** gombot. A rövid zenekérések értelmezéséhez a bot a ticketek Gemini-beállításait használja (`GEMINI_API_KEY`, `NEXA_TICKET_GEMINI_MODEL`). A Gemini kiesésekor az eredeti szöveg alapján keres. A webes irányítópult **Zene** menüjében is kereshetsz és vezérelheted a kiválasztott csatornát.

Az Audius nyilvánosan streamelhető zenéihez nincs szükség külön forrásbeállításra. A közvetlen HTTPS hangfájlok tartományát a **Zene** menüben vagy a `NEXA_MUSIC_ALLOWED_HOSTS` környezeti változóban engedélyezheted. A YouTube- és Spotify-linkekhez továbbra is a **Zene** menüben rendelhetsz jogtisztán használható hangforrást.

### Két hangcsatorna egy szerveren

A Discord botfiókonként egy hangkapcsolatot enged szerverenként. Hozz létre egy második botot a [Discord Developer Portalon](https://discord.com/developers/applications), majd mentsd a külön tokenjét a Renderen a `nexabot` szolgáltatás `NEXA_MUSIC_SECOND_BOT_TOKEN` környezeti változójába. Az újraindítás után a szerverkezelők a **Zene → Második NEXA bot meghívása** gombbal adhatják hozzá a segédbotot. Mindkét fióknak legyen Csatorna megtekintése, Csatlakozás és Beszéd joga.

Indíts lejátszást mindkét hangcsatornából a fő bot parancsaival. A második lejátszó automatikusan csatlakozik, külön várólistával, hangerővel és ismétlési móddal. A 24/7 beállítás a fő botot foglalja le a megadott csatornára.

A bot indítása: `npm start`. Az élesítést a Render automatikus telepítése végzi a `main` frissítése után.
