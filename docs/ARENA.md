# NEXA Arena

![A Midnight Cup próbaágrajza](arena-preview.png)

A képen kitalált játékosok szerepelnek. Az ágrajzot a NEXA weboldala jeleníti meg. Az eredményeket a Discord-panelen lehet rögzíteni.

## Üzembe helyezés

- Node.js 22 vagy újabb és a meglévő PostgreSQL-kapcsolat szükséges. Az Aréna új függőséget, API-kulcsot vagy környezeti változót nem igényel. A webes hivatkozáshoz a meglévő HTTPS-cím és a Discord-belépés kell.
- A `src/arena.js` fájlban lévő `SCHEMA` hozza létre a `nexabot_arena` táblát és a `nexabot_arena_current` egyedi indexet. Többször is biztonságosan lefut. A tárolás szerverenként különül el. A párhuzamos frissítések a sorszámot is ellenőrzik.
- A botnak szüksége van a csatorna és az előzmények olvasására, az üzenetküldésre és a beágyazásokra. Meglévő szerepköröket és csatornákat a modul nem módosít.
- A `npm ci` után futtasd az `npm test` parancsot. A Render a jóváhagyott főági frissítés után az `npm start` paranccsal újraépíti a csomagot és regisztrálja az `/arena` parancsot. Az indulás önmagában nem hoz létre versenyt.

## Ellenőrzés és helyreállítás

A `test/arena.test.js` végigjátssza az összes engedélyezett létszámot, ellenőrzi a jogosultságokat, az eltérő eredményeket, a párhuzamos mentéseket és az újranyitást PostgreSQL-kompatibilis PGlite adatbázissal. A `test/arena-web.test.js` a helyi webkiszolgálót Chromiumon keresztül vizsgálja próbafiókkal, magyarul és angolul. A teszt nem kér valódi Discord-tokent.

Indítás után ellenőrizd a `/health` végpontot. A funkció egy szerveren az `arena` parancs tiltásával leállítható. A gombok és a webes lekérések is ellenőrzik ezt a beállítást. Teljes visszaállításhoz a korábbi működő kiadást telepítsd vissza a Renderen. A versenytábla elkülönül a többi modultól, ezért a visszaállításkor megőrizhető. A Discord-panel megmarad, de az előző verzió nem kezeli az Aréna gombjait.
