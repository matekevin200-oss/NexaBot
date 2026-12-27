# NEXA · Kiadási központ

A [Kiadási központot](https://nexabot-25vo.onrender.com/owner/launch) csak a Discorddal bejelentkezett fő tulajdonos érheti el. A delegált ownerek és a szerverkezelők nem kapnak kiadási jogosultságot.

## Kipróbálás

Az Owner Center kezdőlapján egy név, a kiadási központban pedig a **Kipróbálom** gomb nyitja meg a funkciót. Az első tíz program mintaszerverén kezelőként és résztvevőként is kipróbálhatod a működést. A próba lezárásával és törlésével saját feladatsort is készíthetsz. A **Próba újraindítása** gomb visszaállítja a mintát. A próba 30 perc tétlenség után újraindul. Az ORBIT külön szimulációja a böngészőben fut.

## Kiadás és visszavonás

1. A név szerinti keresővel vagy a **Zárva** szűrővel találd meg a funkciót.
2. Válaszd a **Kiadás** gombot. Ezzel csak a megerősítő oldalt nyitod meg.
3. Ellenőrizd a nevet. Írd be a megjelenő kifejezést, például `PUBLISH SYNC`, és válaszd a **Kiadás élesben** gombot.
4. A kiadási naplóban ellenőrizd a változást. A webes funkció azonnal elérhető a jogosult szervereken. A Discord-parancs frissülése késhet.
5. Leállításhoz válaszd a **Visszavonás** lehetőséget. A kifejezés például `HIDE SYNC`. A visszavonás a hozzáférést leállítja, a határidőket nem tolja ki.

A régi **Update Engine** közleményeket kezel. A Kiadási központ önmagában nem küld bejelentést, DM-et vagy meghívót. A telepítés, az évváltás, az újraindítás és egy próba sem ad ki funkciót. A kiadásokhoz nem kell újabb Render-telepítés.

## Mit kapnak a szerverek?

Az első tíz funkció közül az első kiadás után elérhető a `/kozosseg` parancs (angolul `/community`). A személyes válasz a kiadott programokat és a szerver webes oldalára mutató linkeket tartalmazza. A programokat a weben lehet beállítani és használni. Egy szerveren funkciónként egy program futhat. Az indításhoz a szerver tulajdonosának vagy a **Szerver kezelése** joggal rendelkező tagnak kell megerősítenie a beállításokat. A tagságot és a parancsra vonatkozó szerepkorlátokat a web is ellenőrzi.

| Kiadás | Első próba |
| --- | --- |
| SYNC | Jelölj meg időpontokat, majd véglegesíts egyet és mentsd le az egyórás ICS-meghívót. Az időpontok budapesti idő szerintiek. |
| BALANCE | Add meg a szinted és játékstílusod. A csapatbeosztás a nevezésekkel együtt változik a lezárásig. |
| MENTOR | Válassz témát és jelentkezz tanulónak. A párosítás mindkét fél döntését igényli. |
| QUEST | Teljesíts lépéseket a közös cél felé. A vállalásokat mindenki saját maga jelöli. |
| RADAR | Értékelj és válassz fejlesztési irányt. A lezárt összesítést legalább öt válasz után mutatja a rendszer. |
| COUNCIL | Rangsorolj minden lehetőséget. Zárás után körönként látható, hogyan kerültek át a szavazatok. |
| ACADEMY | Töltsd ki a kvízt. A sikerhatár elérése után letöltheted az SVG-oklevelet. |
| MOSAIC | Válassz színt, majd helyezz el egy képpontot. A közös kép PNG-ként letölthető. |
| CHRONICLE | Küldj be egy emléket, majd hagyd jóvá. Csak az ellenőrzött bejegyzések jelennek meg más tagoknak. |
| ESCAPE | Oldd meg az első feladványt. A nyitott zárak és a hátralévő feladványok közösek. |
| ORBIT | A külön `/orbit` paranccsal és [csillagtérképpel](ORBIT-2027.md) két szerver közös expedíciót indíthat. |

## Működtetés

- A PostgreSQL-táblákat az alkalmazás hozza létre. A `nexabot_launch_flags` tárolja az aktuális állapotot, a `nexabot_launch_events` a történetet, a `nexabot_launch_rooms` a szerverenként elkülönített programokat.
- A kiadási állapot és a napló együtt mentődik. A korábbi revízióval beküldött kérés elutasítást kap. Adatbázishibánál a játékok nem nyílnak meg. A Discord-szinkronizálás újrapróbálkozik.
- A tíz közösségi program egyenként legfeljebb 500 résztvevővel működik, az emlékfal 150 bejegyzést fogad. A játékállást 90 nap tétlenség után törli a rendszer. A nyitva hagyott weboldalon a **Frissítés** gomb hozza be mások módosításait.
- Az Owner Center a látható szerverek elérhetőségét, egyes botjogokat és a legutóbbi nyolc hibából a 24 órán belülieket jelzi. A kereső névvel és azonosítóval is működik.
- Az `npm test` az adatbázisteszteket és a böngészős próbákat is futtatja, szimulált Discord-kapcsolattal. A próba nem ad ki új funkciót az éles rendszeren.
