# NEXA ORBIT · 2027

**Öt bolygó. Két szerver. Egy közös út.**

A Horizont expedíció két legénysége megérkezik az Aurora közelébe. A Napútra és a Holdútra is hét szavazat érkezett. Az egyik tag még átválthat a Holdútra. Ha így tesz, a következő szakaszon a közös beszélgetések és játékestek érnek többet. Ha marad a döntetlen, a napi jeladás kap bónuszt. Mindkét közösség ugyanazt a döntést látja.

![A Horizont expedíció térképe az interaktív demóban](orbit-2027-preview.png)

## Próbáld ki egy perc alatt

Nyisd meg a [NEXA-ORBIT-2027.html](NEXA-ORBIT-2027.html) fájlt böngészőben. Ha egy kódnézegetőben vagy, előbb töltsd le a fájlt. Minden benne van, internet és Discord-fiók nélkül is működik.

1. Válaszd a **Holdutat**. A szavazás 7–8-ra változik.
2. Nyomd meg a **Jeladás** gombot. A harmadik jel közös bónuszt ad. A **Következő nap** gombbal kipróbálhatod a sorozatot.
3. A **+ Csapatjelek** gombbal szimuláld a többi pilóta játékát. Ha mindenki jelzett, a demó új napra lép. Szavazz újra a következő állomás előtt.
4. A NEXA Prime elérése után válaszd az **Út visszajátszása** gombot, majd mentsd le az útleveledet PNG-ként.

Az előnézet ugyanazokat a játékszabályokat és térképet használja, mint a webes felület. Kitalált közösségekkel indul. A partnerkezelés, a Discord-kapcsolat és a Gemini a demóban ki van kapcsolva. Az **Újrakezdés** visszaállítja a kezdőhelyzetet.

## A tagok élménye

- A `/orbit` személyes panelt nyit. Innen csatlakozhatsz, jelezhetsz, válthatsz útvonalat, engedélyezheted a nyilvános XP-feladatokat vagy kiléphetsz. Nincs automatikus csatornaüzenet vagy DM.
- A webes **ORBIT** oldalon ugyanazt az állást látod. A nyitott térkép 25 másodpercenként frissül. Válassz bolygót a részletekhez. A Discord-panelen a **Frissítés** gombbal kérhetsz új állást.
- Az első jel, a három egymást követő nap, a 25 saját pont és a sikeres célba érés külön jelvényt ad. A győzelmi jelvényhez legalább egy saját pont kell.
- A navigátor megmutatja, mennyi energiára van szükség naponta. Ha a szerver és a felhasználó is jogosult az AI-ra, külön gombbal lehet 15 perces programötletet kérni. Az ötletet csak a kérdező látja. A játék AI nélkül is végigvihető.

## Szabályok

| Forrás | Alapenergia | Mikor számít? |
| --- | ---: | --- |
| Napi jeladás | 3 | Naponta egyszer, kézzel |
| Közös bónusz | 3 | A két szerver minden harmadik napi jele után, csak a csapatnak |
| Üzenet | 2 | Az első nyilvános üzenetért jóváírt XP után |
| Kapott reakció | 3 | Az első nyilvános reakcióért jóváírt XP után |
| Hangcsatorna | 4 | Az első nyilvános hangcsatornás XP után |
| Képernyőmegosztás | 2 | Az első nyilvános megosztási XP-bónusz után |

Az XP-feladatokhoz aktív szintrendszer, engedélyezett forrás és személyes bekapcsolás kell. Minden forrás naponta egyszer számít, a napi határ budapesti éjfél. Az energia az XP-től és a Discord-rangoktól független. Egy ember ugyanazon az úton egyetlen szerveren játszhat. Az ismételt csatlakozás nem nullázza a napi korlátot.

A cél öt egyenlő szakaszra oszlik. A Vega, Lyra, Aurora és Titan elérésekor az aktuális szavazás lezárul. A **Napút** minden napi jelhez 2 energiát ad. A **Holdút** minden teljesített XP-feladathoz 2 energiát ad. A bónusz egy szakaszra szól. Döntetlennél a Napút győz, nulla szavazatnál nincs bónusz. Az ötödik állomás a NEXA Prime.

## Indítás és partnerség

1. A szerver tulajdonosa vagy a **Szerver kezelése** joggal rendelkező tag belép a weben, majd az **ORBIT** menüben szervert választ. Szerverenként egy expedíció futhat.
2. Adj neki nevet és válassz 7, 14 vagy 28 napot, valamint 50 és 50 000 közötti célt. Első szezonra 14 nap és 150 energia jó kezdés. Ehhez napi négy jeladás bónuszok nélkül is elég. Erősítsd meg az indítást.
3. Az expedíció egyedül is indulhat. Szövetséghez a házigazda egyszeri kódot készít, amit bizalmasan átad a partner kezelőjének. A másik szerveren nem futhat közben expedíció.
4. A partner a webes űrlapon megerősíti a kérelmet. A házigazda ellenőrzi a szerver nevét és azonosítóját, majd külön jóváhagyja. A teljes folyamatra a kód létrehozásától tíz perc van. A kód visszavonható.
5. A partner kilépéskor lezárt állást visz magával, az addig elért energia megmarad. A házigazda egyedül folytathatja az utat. A házigazda általi lezárás minden résztvevő számára befejezi a játékot.

## Kiadás a választott 2027-es időpontban

Az ORBIT kizárólag a fő tulajdonos **Kiadási központjából** kapcsolható be. Az évváltás, az újraindítás és a korábbi környezeti kapcsoló nem indítja el. [Kiadási útmutató](KIADASOK.md)

- A böngészős próba a `/owner/launch/preview/orbit` címen a fő tulajdonosnak elérhető. A játék teljesen elkülönül az éles expedícióktól.
- A tényleges bekapcsoláshoz a `/owner/launch/orbit` oldalon írd be, hogy `PUBLISH ORBIT`, majd erősítsd meg. Visszavonáshoz a megerősítés `HIDE ORBIT`.
- Az opcionális `NEXA_ORBIT_GUILDS` környezeti változóval a kiadás utáni szerverhozzáférés azonosítók vesszővel elválasztott listájára korlátozható. Üresen minden jogosult szerver használhatja.
- A szerveroldalnak Node.js 22 vagy újabb, működő PostgreSQL-kapcsolat, Discord-hitelesítés és HTTPS `PUBLIC_URL` szükséges. A `GEMINI_API_KEY` csak a választható programötlethez kell.
- A kiadási folyamat a `nexabot_orbit_runs`, `nexabot_orbit_slots` és `nexabot_orbit_pilots` táblákat hozza létre. A határidők visszavonás alatt is telnek.
- A teljes Discord-élményt külön tesztszerveren ellenőrizd a jogosultságokkal és az egyszeri meghívással együtt. Az automatizált tesztek a külső szolgáltatásokat helyettesítik.

### Fejlesztői ellenőrzés

```sh
npm ci
npm run orbit:demo
node --test test/orbit.test.js test/orbit-web.test.js
node --test test/music-registration.test.js
npm test
node --check index.js
```

A `scripts/build-orbit-demo.cjs` állítja elő a hordozható HTML-fájlt. Az adatbázisteszt a PostgreSQL beágyazott változatát, a webes teszt Chromiumot használ. Az útinapló az utolsó hat expedíciót mutatja 30 napon belül. A részletes megőrzési szabályok az [adatvédelmi leírásban](../PRIVACY.md) találhatók.

## Másolható bejelentés a megjelenés napjára

> 🚀 **Elindult a NEXA ORBIT!**
>
> Ma elindulunk a Vega felé. A cél a NEXA Prime, az útvonalról pedig ti döntötök. A Napúton a napi jeladás ér többet, a Holdúton a közös aktivitás. Egy másik szerver legénysége is mellénk állhat.
>
> Nyisd meg a `/orbit` parancsot, csatlakozz, majd add le az első jeledet. Minden harmadik jel közös bónuszt ad. A végén visszanézheted az egész utat, és letöltheted a saját csillagútleveledet.
>
> **Ki adja le az első jelet?**
