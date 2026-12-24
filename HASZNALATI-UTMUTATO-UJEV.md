# NEXA – Újévi visszaszámláló (2027) – használati útmutató

## Mi változott
- **Discord:** `/visszaszamlalo` mostantól egyetlen, magától frissülő üzenet (nap, óra, perc; az utolsó órában másodperc is).
  Újraindítás után is folytatja (adatbázisban él), törölhető és áthelyezhető.
- **Éjfél (magyar idő, 2027.01.01. 00:00):** az üzenet ünnepi köszöntővé alakul, a kijelölt csatornákba köszöntő érkezik,
  a feliratkozottak privát üdvözletet kapnak. Minden pontosan egyszer.
- **Weboldal:** főoldali visszaszámláló (nap/óra/perc/mp, magyar és angol), éjfélkor ünnepi felirat.
  A szerver idejéhez igazodik, így rossz órájú gépen is jó.

## Parancsok
| Parancs | Ki használhatja | Mit csinál |
|---|---|---|
| `/visszaszamlalo inditas [csatorna] [koszonto_csatorna]` | Szerver kezelése | Elindítja a visszaszámlálót |
| `/visszaszamlalo athelyezes csatorna` | Szerver kezelése | Új csatornába teszi, a régi üzenetet törli |
| `/visszaszamlalo torles` | Szerver kezelése | Törli az üzenetet és a beállítást |
| `/visszaszamlalo allapot` | Szerver kezelése | Állapot, hibák |
| `/visszaszamlalo tajekoztatas [kuldes]` | csak a NEXA tulajdonosa | Egyszeri tájékoztató a szervervezetőknek a bejelentési csatornába. Alapból csak előnézet; `kuldes:igen` küld |
| `/ujev-ertesites feliratkozas` / `leiratkozas` | bárki | Privát újévi üdvözlet |

## Telepítés
```bash
git apply -p1 ujev-visszaszamlalo.patch     # a repó gyökeréből
node scripts/build-bundle.cjs               # index.js újragenerálása (az npm start is megteszi)
node --test test/new-year.test.js           # 29 teszt, discord.js nélkül is fut
node --test test/new-year-sql.test.js       # npm ci után: az SQL-adattár ellenőrzése (PGlite)
git add -A && git commit -m "Újévi visszaszámláló: élő frissítés, éjféli köszöntés, feliratkozás, tájékoztató"
git push origin main
```
Az adatbázis-táblák (`nexabot_newyear_*`) az induláskor maguktól létrejönnek (`CREATE TABLE IF NOT EXISTS`).
A Discord-parancsok az induláskor regisztrálódnak.

## Éles próba előtt (ajánlott, tesztszerveren)
1. Renderen ideiglenesen add meg: `NEXA_NEWYEAR_TEST_TARGET_MS` = egy néhány perccel későbbi időpont ezredmásodpercben (pl. `node -e "console.log(Date.now()+10*60000)"`).
   Csak a valódi dátumnál korábbi érték fogadható el.
2. `/visszaszamlalo inditas`, `/ujev-ertesites feliratkozas`, majd várd meg az "éjfélt".
3. **A próba után töröld a változót**, és töröld a tesztszerver visszaszámlálóját (`/visszaszamlalo torles`).

## Ismert korlátok
- A másodperc nem pörög minden másodpercben (Discord-rátakorlát): nap/óra/perc percenként, az utolsó órában 15 mp-enként, az utolsó 10 percben 5 mp-enként frissül. Az üzenetben lévő élő időbélyeg (`<t:…:R>`) közben a kliensben folyamatosan fut.
- A privát üdvözlet csak akkor érkezik meg, ha a felhasználó engedi a szerverektől érkező privát üzeneteket.
- A tájékoztató csak ott megy ki, ahol be van állítva a bejelentési csatorna.
