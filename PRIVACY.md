# NEXA Bot – Adatvédelmi szabályzat

**Hatálybalépés:** 2026. október 3.  
**Üzemeltető:** NEXA Development

Ez a szabályzat ismerteti, hogy a NEXA Bot milyen adatokat kezel, miért kezeli azokat, és hogyan kérhető az adatok törlése.

## 1. Kezelt adatok

A szolgáltatások működéséhez a bot az alábbi adatokat kezelheti:

- Discord-felhasználói, szerver-, csatorna-, üzenet- és rangazonosítók;
- szerverenkénti beállítások és engedélyezett modulok;
- moderációs esetek, figyelmeztetések, naplóbejegyzések és ticketadatok;
- XP-, ranglista-, giveaway- és egyéni parancsadatok;
- AI-használati mennyiség és technikai statisztikák;
- hibák kivizsgálásához szükséges technikai naplók, időpontok és művelettípusok.

A bot jelszót, bankkártyaadatot vagy Discord bejelentkezési jelszót nem kér és nem tárol. A privát AI-beszélgetések tartalmát az Owner Center nem jeleníti meg. A személyes AI-memória csak külön felhasználói engedéllyel kapcsolható be.

### Kiadási központ és közösségi programok

A kiadás és a visszavonás naplója tartalmazza a funkciót, az időpontot, a revíziót és a fő tulajdonos Discord-azonosítóját. A próba a bejelentkezett tulajdonos munkamenetéhez kötődik, 30 perc tétlenség után újraindul és nem ír a szerverek játékadataiba.

A választható közösségi programok a szerver és a résztvevők Discord-azonosítóját, az önként megadott válaszokat, elérhető időpontokat, eredményeket, játékállást és beküldött emlékeket kezelik. A csapatbeosztás és mentorjelentkezés megjelenített neveket használ. A hangulatmérés és a rangsorolt szavazás az ismétlések ellen azonosítóhoz kötött. Mások csak a lezárt összesítéseket látják, a hangulatmérésnél legalább öt válasz szükséges. Az emlékek ellenőrzés után jelennek meg a tagoknak.

A programot a szerver kezelője lezárhatja és külön megerősítéssel törölheti. A funkció globális visszavonása minden szerveren elrejti a programot. Az utolsó módosítástól számított 90 nap elteltével az óránként futó takarítás törli a program adatait.

### NEXA ORBIT · választható expedíciók

A részvétel önkéntes. Az ORBIT a szerverek és a csatlakozott tagok Discord-azonosítóit, az expedíció nevét, időpontjait, szavazatait, pontjait, sorozatait és a teljesített napi feladatok jelölését tárolja. Az XP-feladatok külön bekapcsolhatók. A modul a nyilvános XP-jóváírás tényét és típusát használja. Az ORBIT nem ment beszélgetést, hangot, képernyőképet vagy csatornaazonosítót.

A meghívókódnak csak a lenyomata kerül az adatbázisba. A házigazda kezelői a partner kérelmével megkapják a szerver nevét és azonosítóját. Mindkét oldal jóváhagyása után a résztvevők láthatják a két szerver nevét, a közös expedíciót és az összesített játékállást. A személyes eredményeket a tag saját felületén látja. A letöltött kép helyben készül. A privát programötlet külön kérhető, a Gemini a játékról csak összesített számokat kap.

A kilépés megszünteti az aktív részvételt és az XP-követést. A már megszerzett energia és a többszöri jóváírást kizáró adatok megmaradnak. Az expedíció lezárásától vagy lejártától számított 30 nap után a takarítás törli a játék adatait. Ez aktív modulnál ötpercenként, visszavonás után óránként fut. A kilépő partner az útinaplóban csak a kiválásig elért eredményeket látja. A közös adatok megőrzése a közös expedíció lezárásához igazodik.

### Privát webes AI-chat

A `/ai` oldalon a NEXA a Discord-fiókod és szervertagságod alapján ellenőrzi a hozzáférésed. A Gemini a válaszadáshoz megkaphatja a kérdésedet, a szerverhez tartozó releváns információkat és legfeljebb négy korábbi kérdés–válasz párt az adott webes beszélgetésből. Ne küldj titkot vagy személyes adatot. A szolgáltató adatkezelésére a saját feltételei vonatkoznak.

A NEXA a webes előzményt átmenetileg, a kiszolgáló memóriájában kezeli. Az utolsó válasz után 15 perccel lejár. Új beszélgetés indításával, szerverváltással vagy kijelentkezéssel korábban is törölheted. A webes szöveget nem mentjük tartósan, nem küldjük Discord-csatornára, és nem jelenítjük meg az Owner Centerben. A technikai statisztikában megjelenhet a felhasználó és a szerver azonosítója, a modell, az időpont és a tokenhasználat.

### Nyilvános AI-kérdések

A bot fő tulajdonosa az Owner Centerben hét napig visszakeresheti a NEXA AI által nyilvános csatornában megválaszolt kérdéseket. Ehhez a szerver, a csatorna, a kérdező és az üzenet Discord-azonosítóját, valamint az időpontot tároljuk. A lejárt bejegyzéseket az óránkénti takarítás törli. A név és a szöveg a megtekintéskor érkezik a Discordról, az oldalhoz ezekből külön másolatot nem tárolunk.

A fő tulajdonosnak a Discordon is olvasási jogosultsággal kell rendelkeznie. A törölt, szerkesztett vagy időközben elrejtett üzenetek, a privát csatornák, a DM-ek és a ticketek kimaradnak. A saját nyilvános kérdésedet az eredeti Discord-üzenet törlésével veheted le a listáról.

### Önként megosztott AI-kérdések

A `/nexa kerdes` privát marad, kivéve, ha egy adott kérdésnél bekapcsolod a `megosztas` lehetőséget. Ekkor a NEXA fő tulajdonosa hét napig láthatja a kérdést, a Discord-nevedet és azonosítódat, a szervert és az időpontot. A megosztott kérdést és nevet titkosítjuk. A válasz, a csatorna és a beszélgetési előzmények kimaradnak. A megosztás független a személyes memóriától.

A privát válasz alatt a **Megosztás visszavonása** gombbal törölheted a megosztott példányt. A `/nexa felejts` parancs **Az itt megosztott összes AI-kérdésem** lehetősége az adott szerveren megosztott összes kérdésedet törli. A lejárt megosztások nem látszanak, és a következő óránkénti takarítás törli őket.

### Szerverenkénti tudás és jóváhagyás

A ticketmodult használó szervereken a NEXA a szerver nevéből, leírásából és nyilvános csatornáinak adataiból helyben állapítja meg a témát. Témacímkéket vagy a szerver kezelője által megadott leírást tárol. A hivatalos közleményeket és szabályokat szerverenként indexeli. A hivatkozott forrás szövegét és elérhetőségét válaszadáskor ellenőrzi.

Lezárt segítségkéréseknél a bot helyben felismerhet ismert problémákat és megoldásokat. A tulajdonosnak küldött javaslat kizárólag előre megírt szövegekből állhat. A javaslathoz a szerver, a tulajdonos, az ügy és a jóváhagyó üzenet azonosítóját, az ügy verzióját és a döntés állapotát tárolja. A jóváhagyás hét nap után lejár, a javaslat adatait a következő takarítás törli. A már elküldött Discord-üzenet a privát beszélgetésben maradhat. Csak a jóváhagyott válasz válik az adott szerver tudásbázisának részévé. A szerver kezelője a webes felületen visszavonhatja a bejegyzést.

A nyilvános AI-válaszokhoz személyes emlékeket és privát beszélgetési előzményeket nem használunk. A zenekereső a cím értelmezéséhez a Geminit, a felvételek kereséséhez az Audiust használhatja. E szolgáltatásoknak ne küldj személyes vagy titkos adatokat.

Ha egy YouTube-videóhoz nem érhető el hang vagy pontos zenetári és Audius-találat, a NEXA a videó adataiból származó előadó és számcím alapján az Internet Archive nyilvános katalógusában is kereshet. A keresésből kimarad a videólink, az üzenetszöveg, a Discord-azonosító és a szerverazonosító. A bot csak a kiválasztott nyilvános tétel adatait és hangját kéri le. A Watch Together lehetőségnél a videólinket te illeszted be a Discord alkalmazásába.

A NEXA DJ használatakor a DJ külön engedélyezi a NEXA DJ lap hangjának megosztását. A kiválasztott YouTube-videó azonosítója a DJ böngészőjébe kerül. A YouTube beágyazott lejátszója a böngészőből kapcsolódik a YouTube-hoz. A bot nem kapja meg a YouTube-jelszót és a szolgáltatás sütijeit. A böngésző a lap képét csak a kiválasztott lap helyi ellenőrzésére használja. A megosztott hangot a bot a Discord-hangcsatornába továbbítja, felvételt nem ment. A DJ bármikor leállíthatja a megosztást.

## 2. Az adatkezelés célja

Az adatokat kizárólag a kért botfunkciók biztosítására, a szerverbeállítások megőrzésére, visszaélések megelőzésére, hibakeresésre, biztonságra és használati statisztikák készítésére használjuk.

## 3. Adattovábbítás és szolgáltatók

A működéshez szükséges adatok a Discord, a Render, a PostgreSQL-adatbázis szolgáltatója, valamint az engedélyezett AI-funkció használatakor az AI API szolgáltatója rendszerein haladhatnak át. Adatokat nem értékesítünk, és reklámcélú profilalkotást nem végzünk.

## 4. Megőrzés

Az adatokat csak a funkciók működéséhez és biztonsági ellenőrzéshez szükséges ideig őrizzük meg. A szerver beállításai a bot eltávolításáig vagy törlési kérelemig maradhatnak meg. Egyes biztonsági és hibakeresési naplók korlátozott ideig megőrizhetők.

A NEXA Arena a nevezéskor menti a megjelenített nevet és a Discord-felhasználó azonosítóját. A versenyhez tárolja a szerver, a csatorna és a panel azonosítóját, a nevezési sorrendet, a csapatokat és a meccsek eredményeit. Az ágrajz eléréséhez bejelentkezés és az adott csatornához való hozzáférés szükséges. A sorsolás előtt visszalépő játékos adatai lekerülnek a listáról. A bot a 30 napja változatlan versenyadatokat a következő napi takarításkor törli az adatbázisból. A Discordon közzétett panelt a szerver kezelői külön törölhetik.

Az időkapszula a Discord-fiókod azonosítóját, a levél azonosítóját, a létrehozás és a nyitás időpontját, valamint a szerver által AES-256-GCM eljárással titkosított szöveget tárolja. A levél a nyitás időpontjától 30 napig érhető el a szerző számára. A lejárt leveleket a következő napi takarítás törli. A webes időkapszulában korábban is végleg törölheted a levelet. A bot a tartalmat nem használja AI-tanulásra, és nem küld automatikus üzenetet. Az újévi képeslap szövegét a böngésző helyben dolgozza fel.

## 5. Adatbiztonság

A titkos kulcsok szerveroldali környezeti változókban vagy hitelesített titkosítással tárolódnak. Jogosultság-ellenőrzést, biztonságos munkameneteket, sebességkorlátozást és naplózást alkalmazunk.

## 6. Felhasználói jogok és törlés

A felhasználó vagy a Discord-szerver tulajdonosa kérheti a hozzá vagy a szerveréhez kapcsolódó, azonosítható adatok megtekintését, helyesbítését vagy törlését. A kérelem a NEXA Bot üzemeltetőjének Discordon, illetve a bot támogatási felületén küldhető el. A kérés teljesítéséhez szükség lehet a Discord-azonosító és a jogosultság ellenőrzésére.

## 7. Gyermekek adatainak védelme

A NEXA Bot kizárólag a Discord által engedélyezett korhatárt betöltött felhasználóknak készült. Tudatosan nem gyűjtünk a Discord használatára nem jogosult gyermekektől adatot.

## 8. Változások

A szabályzat a szolgáltatás vagy a jogi követelmények változásakor frissülhet. A mindenkori változat ezen a nyilvános oldalon érhető el.

