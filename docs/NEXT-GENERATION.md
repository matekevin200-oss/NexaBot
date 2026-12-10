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
