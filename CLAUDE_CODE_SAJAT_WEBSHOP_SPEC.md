# CLAUDE_CODE_SAJAT_WEBSHOP_SPEC.md — Daciapont saját fejlesztésű webshop

Használat: tedd ezt a fájlt a daciapont-web projekt gyökerébe, majd Claude Code-ban: „Olvasd be a CLAUDE_CODE_SAJAT_WEBSHOP_SPEC.md-t és a CLAUDE.md-t, és az 1. fázissal kezdj. Egy fázis = egy feladat. Minden fázis után npm run build, böngészős ellenőrzés mobil nézetben, és mutasd meg az eredményt, mielőtt továbbmennénk."

## 0. ARCHITEKTÚRA ÉS ABSZOLÚT SZABÁLYOK

Teljesen saját fejlesztésű webshop a meglévő prémium landing mellé/alá. Nincs Shopify, nincs külső webshop-motor.

Stack:

* Next.js 16 (App Router) + React 19 + TypeScript — a meglévő projekt bővítése (Route Handlers + Server Actions a backendhez)
* Tailwind v4 — a meglévő @theme tokenekkel (grafit/acél/amber, Barlow Condensed + Inter + IBM Plex Mono); a bolt vizuálisan a landing folytatása
* PostgreSQL (Neon, ingyenes tier) + Prisma ORM — termékek, rendelések, elállások
* Fizetés: OTP SimplePay v2 API (hosztolt fizetőoldal, átirányításos) + utánvét + előreutalás
* Számlázás: Számlázz.hu Számla Agent API — automata NAV-kompatibilis számla fizetés után
* E-mail: Resend — tranzakciós levelek
* Hosting: Vercel (a meglévő projekt), DB a Neonon

### ABSZOLÚT SZABÁLYOK — ezektől SOHA ne térj el

1. Bankkártya-adat SOHA nem érinti a mi szerverünket. Nincs saját kártyaűrlap, nincs kártyaszám-mező, nincs kártyaadat-tárolás — semmilyen formában. A kártyás fizetés kizárólag a SimplePay hosztolt fizetőoldalán történik, átirányítással. Mi csak tranzakció-azonosítót és státuszt tárolunk.
2. Minden titok .env-ben (DATABASE_URL, SIMPLEPAY_MERCHANT_ID, SIMPLEPAY_SECRET_KEY, SZAMLAZZ_AGENT_KEY, RESEND_API_KEY, ADMIN_PASSWORD_HASH, SESSION_SECRET), .gitignore-olva. Titok soha nem kerül kliensoldali kódba vagy a repóba.
3. Minden SimplePay üzenet aláírását ellenőrizni kell (HMAC aláírás-validálás a visszairányításnál és az IPN-nél is) — aláírás-ellenőrzés nélkül rendelés-státuszt módosítani TILOS. A pontos mező- és aláírás-képzést a hivatalos SimplePay v2 fejlesztői dokumentációból implementáld, ne emlékezetből.
4. Árak, készlet, rendelés-összegek kizárólag szerveroldalon számolódnak. A kliens által küldött árat/összeget soha nem fogadjuk el — a checkout a DB-beli árakból számol újra mindent.
5. Rendelés-státuszt csak szerveroldali, aláírás-ellenőrzött esemény változtathat (IPN), vagy admin kézzel.
6. Ne találj ki adatot (ár, cikkszám, cégadat, szállítási díj): [PLACEHOLDER].
7. Mobile-first, Lighthouse mobil ≥ 90. next/image mindenhol.
8. Minden fázis után: npm run build + mobil böngészős ellenőrzés + console-hiba-mentesség + git commit. Ha valami 3 próbálkozásra nem megy, állj meg és javasolj alternatívát.

### Környezeti változók (.env.local — értékeket a felhasználó tölti ki)

```
DATABASE_URL=postgres://...
SIMPLEPAY_MERCHANT_ID=[PLACEHOLDER]
SIMPLEPAY_SECRET_KEY=[PLACEHOLDER]
SIMPLEPAY_SANDBOX=true
SZAMLAZZ_AGENT_KEY=[PLACEHOLDER]
RESEND_API_KEY=[PLACEHOLDER]
ADMIN_PASSWORD_HASH=[PLACEHOLDER]
SESSION_SECRET=[hosszú véletlen string]
NEXT_PUBLIC_SITE_URL=https://daciapont.hu
```

## FÁZIS 1 — Adatbázis és séma

npm i prisma @prisma/client + Neon DB bekötés. Prisma séma:

* Category — id, name, slug (fék, futómű, vezérlés, szűrők, karosszéria, elektromos)
* Product — id, name, slug, oemNumber (gyári cikkszám), description, priceGrossHuf (Int, bruttó, 27% ÁFA-tartalommal), vatPercent (default 27), stockQty (Int), leadTimeDays (Int? — „beszerezzük X nap alatt", ha nincs készleten), status (DRAFT/ACTIVE/ARCHIVED), images (String[]), categoryId, brand (gyártó, pl. Bosch/TRW), createdAt/updatedAt
* Fitment — id, productId, model (SANDERO/DUSTER/LOGAN/DOKKER/LODGY/SPRING/JOGGER enum), yearFrom, yearTo, engineCode (String?, pl. „1.5 dCi K9K") → egy terméknek több fitment-sora lehet
* Order — id, orderNumber (emberi, pl. DP-2026-0001), status (PENDING/AWAITING_PAYMENT/PAID/PROCESSING/SHIPPED/COMPLETED/CANCELLED/REFUNDED), paymentMethod (CARD_SIMPLEPAY/COD/BANK_TRANSFER), paymentStatus (UNPAID/PAID/FAILED/REFUNDED), simplepayTransactionId (String?), vevőadatok (name, email, phone), számlázási cím, szállítási mód (FOXPOST/GLS_HOME/PICKUP_BEKESCSABA) + szállítási cím vagy csomagpont-azonosító, itemsTotalHuf, shippingFeeHuf, codFeeHuf, grandTotalHuf, invoiceNumber (String?), note, createdAt
* OrderItem — orderId, productId, nameSnapshot, oemSnapshot, unitPriceHufSnapshot, qty (árakat SNAPSHOT-ként tárolunk — a termék későbbi árváltozása nem írhatja át a régi rendelést)
* WithdrawalRequest (elállási nyilatkozat) — id, orderNumber, email, items (Json), message?, createdAt, status (RECEIVED/PROCESSING/DONE)
* StockMovement — productId, delta, reason (ORDER/RESTOCK/CORRECTION), orderId?, createdAt (készlet-audit)

Seedelj 10 minta-terméket fitment-adatokkal a fejlesztéshez (jelöld, hogy minta).

STOP: prisma migrate dev lefut, a seed-adatok Prisma Studio-ban láthatók.

## FÁZIS 2 — Katalógus: terméklista + fitment szűrő (/webshop)

* Kategórianavigáció + rácsos terméklista (kép, név, mono OEM-cikkszám-címke, bruttó ár, készlet-jelzés: „Raktáron" / „Beszerezzük ~X nap").
* Fitment szűrő a lista tetején: Modell → Évjárat → Motor legördülők, a Fitment táblára szűrve, URL query paramokban (megosztható). Az évjárat-legördülő a kiválasztott modell fitment-soraiból épüljön.
* Keresőmező: név ÉS OEM-cikkszám szerint is találjon (a szerelők cikkszámra keresnek!).
* Üres találat: „Ehhez a kombinációhoz nincs találat — kérj ajánlatot" + link a meglévő ajánlatkérő űrlapra.
* Szerveroldali renderelés + lapozás (SEO miatt), a landing kártya-esztétikájával.

STOP: build + mobil + a szűrő és a cikkszám-kereső ténylegesen működik a seed-adatokon.

## FÁZIS 3 — Termékoldal (/webshop/[slug])

* Képgaléria, név, OEM-cikkszám, bruttó ár („bruttó, 27% ÁFÁ-val"), kompatibilitási táblázat (modell/évjárat/motor a Fitment-sorokból), leírás, gyártó, készlet/beszerzési idő.
* Mennyiség-választó + „Kosárba".
* „Hasonló alkatrészek" (ugyanaz a kategória).
* SEO: Product JSON-LD (név, ár HUF, elérhetőség), magyar meta title/description.

STOP: build + mobil + kosárba tétel működik.

## FÁZIS 4 — Kosár

* Szerveroldali kosár: cartId httpOnly cookie-ban, kosártartalom a DB-ben VAGY aláírt cookie-ban — személyes adat localStorage-ba NEM kerül.
* Kosár-oldal: tételek, mennyiség módosítás, törlés, részösszeg. Az összegeket MINDIG a szerver számolja a DB-árakból.
* Készlet-ellenőrzés kosárba tételkor és checkout előtt (ne lehessen többet rendelni, mint a stockQty, kivéve ha leadTimeDays engedi — ilyenkor jelezd a vevőnek).

STOP: build + mobil + kosár állapota oldalfrissítés után is megmarad.

## FÁZIS 5 — Checkout (vendég-vásárlás, kötelező fiók NÉLKÜL)

Egyoldalas checkout (/penztar):

1. Vevőadatok: név, e-mail, telefon, számlázási cím (cégnév + adószám mező opcionálisan — B2B műhelyeknek!)
2. Szállítási mód (díjak [PLACEHOLDER], adminban állítható):
   * Foxpost csomagpont (csomagpont-választó: induláskor egyszerű kereshető lista/irányítószámos keresés a Foxpost nyilvános csomagpont-adataiból; térképes választó később)
   * GLS házhozszállítás (cím)
   * Személyes átvétel Békéscsabán (ingyenes)
3. Fizetési mód: SimplePay bankkártya / utánvét (+utánvét-díj) / előreutalás (proforma e-maillel)
4. Összegzés — mindent a szerver számol újra.
5. Jogi checkboxok (kötelező, alapból ÜRESEN): „Elolvastam és elfogadom az ÁSZF-et és az Adatkezelési tájékoztatót" (linkekkel) + a rendelés gomb felirata: „Megrendelés fizetési kötelezettséggel" (ez jogszabályi elvárás — a gomb szövege egyértelműen utaljon a fizetési kötelezettségre).
6. Rendelés létrejön (PENDING/AWAITING_PAYMENT), készlet levonás/foglalás StockMovement-tel, e-mail visszaigazolás megy.

STOP: build + mobil + utánvétes teszt-rendelés végigmegy, e-mail megérkezik, admin nélkül is látszik a DB-ben.

## FÁZIS 6 — SimplePay v2 integráció (kártyás fizetés)

A pontos request-mezőket és az aláírás-képzést a hivatalos SimplePay v2 fejlesztői dokumentációból implementáld (simplepay.hu fejlesztői oldal / PDF). Az alábbi a folyamat-szintű követelmény. Először SANDBOX módban építs és tesztelj.

* Start: a checkout „Fizetés" gombja szerveroldalon meghívja a SimplePay Start API-t (rendelés-azonosító, összeg HUF, vevő e-mail, visszairányítási URL-ek), HMAC-aláírt kéréssel → a válasz paymentUrl-jére irányítjuk a vevőt. A SimplePay hosztolt oldalán adja meg a kártyaadatait — HOZZÁNK kártyaadat nem jön.
* Visszairányítás (/fizetes/eredmeny): a visszatérő paraméterek aláírását ELLENŐRIZZÜK, és a vevőnek státusz-oldalt mutatunk (sikeres/sikertelen/megszakított/időtúllépés). Ez az oldal NEM állít végleges fizetési státuszt — csak tájékoztat.
* IPN endpoint (/api/simplepay/ipn): a SimplePay szerver-szerver értesítése. Aláírás-ellenőrzés → ha érvényes és sikeres: Order.paymentStatus = PAID, status = PAID, StockMovement véglegesítés, számlázás trigger (7. fázis), visszaigazoló e-mail. Az IPN-t a doksinak megfelelő válasszal kell nyugtázni. Kizárólag az IPN állíthat PAID státuszt.
* Sikertelen/megszakított fizetés: a rendelés AWAITING_PAYMENT marad, a vevő újrapróbálhatja; X óra után auto-CANCELLED + készlet-visszaengedés (egyszerű cron/ütemezett route).
* Naplózd minden SimplePay hívás kérés/válasz párját (titkok nélkül) egy PaymentLog táblába — vitás eseteknél arany.

STOP: sandbox teszt-kártyával teljes kör: rendelés → SimplePay → sikeres fizetés → IPN → PAID státusz + e-mail. ÉS: sikertelen fizetés ág is tesztelve.

## FÁZIS 7 — Számlázz.hu automata számla

* Fizetéskor (kártya: IPN után; utánvét: SHIPPED státuszra; utalás: admin „beérkezett" gombra) a Számla Agent API-val (SZAMLAZZ_AGENT_KEY) automatikus számla: vevőadatok, tételek 27% ÁFÁ-val, szállítási díj tételként, fizetési mód. A visszakapott számlaszámot az Orderbe mentjük, a számla PDF-et a Számlázz.hu küldi a vevőnek (vagy mi csatoljuk a Resend-levélhez).
* Hibakezelés: ha a számlázás elhasal, a rendelés státusza NEM sérül — hibasor egy RetryQueue/log táblába + admin értesítés, kézi újraküldés gombbal.

STOP: teszt-számla készül a Számlázz.hu teszt/e-számla fiókkal, a számlaszám bekerül a rendelésbe.

## FÁZIS 8 — Tranzakciós e-mailek (Resend)

Magyar nyelvű, a márka-arculattal (egyszerű, letisztult HTML): rendelés-visszaigazolás; fizetés-visszaigazolás; „csomagod feladva" (+ követési szám mező az adminból); elállás-visszaigazolás (9. fázis); proforma előreutaláshoz. Minden levélben: cégadatok, ügyfélszolgálati elérhetőség, ÁSZF-link.

STOP: mindegyik sablon kimegy teszt-címre és jól néz ki mobilon is.

## FÁZIS 9 — Kötelező jogi funkciók (2026)

### 9/a — Online elállási funkció („elállási gomb") — 2026.06.19 óta kötelező

* /elallas oldal, elérhető footerből ÉS menüből, „Elállás a szerződéstől" néven.
* Vendégként is működik: e-mail + rendelésszám → a rendszer kilistázza a rendelés tételeit → a vevő kiválasztja, mitől áll el → összegzés → megerősítés.
* Beküldésre: WithdrawalRequest mentés a DB-be + automatikus visszaigazoló e-mail, amely tartalmazza az elállási nyilatkozat tartalmát ÉS a beküldés dátumát/időpontját + értesítés a boltnak. A nyilatkozatok az adminban visszakereshetők.
* Kevés kötelező mező — az elállást tilos megnehezíteni.

### 9/b — Cookie-consent

* GA4/Meta Pixel CSAK hozzájárulás UTÁN töltődik. Alapból semmi nem fut. „Elfogadom / Elutasítom / Beállítások", a döntés tárolva és visszavonható (footer-link).

### 9/c — Jogi oldalak

* /aszf, /adatkezeles, /elallasi-tajekoztato, /impresszum route-ok — a szövegek [PLACEHOLDER: generátorból/ügyvédtől]. Footer: mindezek + „Független alkatrész-kereskedés, nem a Dacia/Renault hivatalos partnere." + békéltető testület blokk [PLACEHOLDER].

STOP: elállási teszt végig (e-mail megjön a helyes tartalommal), consent előtt a Network fülön NULLA pixel-kérés.

## FÁZIS 10 — Admin felület (/admin)

* Auth: egyszerű, biztonságos bejelentkezés (jelszó bcrypt-hash env-ből vagy Auth.js Credentials), httpOnly session-cookie, minden /admin és admin-API route védve middleware-rel. Rate limit a login-ra.
* Rendelések: lista (szűrés státuszra), részletnézet, státusz-váltás (PROCESSING/SHIPPED + követési szám → triggereli a „feladva" e-mailt), utalás beérkezett gomb, számla újraküldés.
* Termékek: CRUD + fitment-sorok kezelése + képfeltöltés (Vercel Blob) + készlet-módosítás (StockMovement-tel). CSV-import termékekre és fitmentre — az ügyfél Excel-listája így kerül be.
* Elállások: WithdrawalRequest lista + státusz.
* Beállítások: szállítási díjak, utánvét-díj, ingyenes szállítási értékhatár.

STOP: build + egy teljes rendelés-életciklus végigvihető az adminból, védettség ellenőrizve (kijelentkezve 401/redirect).

## FÁZIS 11 — Biztonság + élesítés

* Ellenőrzőlista:
   * [ ] Minden input validálva szerveroldalon (zod), SQL-injection kizárva (Prisma), XSS: semmi dangerouslySetInnerHTML felhasználói tartalomra
   * [ ] Admin-route-ok és API-k auth mögött; IPN endpoint aláírás-ellenőrzött; CSRF-védelem a mutáló űrlapokon (Server Actions + origin-ellenőrzés)
   * [ ] Titkok csak env-ben; SIMPLEPAY_SANDBOX=false csak az éles kulcsokkal együtt vált
   * [ ] Lighthouse mobil ≥ 90 a bolt-oldalakon
   * [ ] Teljes éles-előtti teszt: kártyás (sandbox→éles teszt-tranzakció), utánvétes, utalásos rendelés + számla + e-mailek + elállás
   * [ ] Minden [PLACEHOLDER] cserélve (jogi szövegek generátorból, díjak, cégadatok, békéltető testület)
   * [ ] DB-backup bekapcsolva (Neon), PaymentLog működik
* Deploy: Vercel + Neon éles ág, domain bekötés.

## MEGJEGYZÉSEK A CLAUDE CODE-NAK

* A SimplePay és a Számlázz.hu pontos API-mezőit MINDIG a hivatalos, aktuális fejlesztői dokumentációból vedd (kérd el a felhasználótól a doksit/linket, vagy jelezd, ha kell) — ne emlékezetből implementáld az aláírás-képzést.
* A kereskedői szerződések (SimplePay szerződés a Daciapont nevére, Számlázz.hu fiók, Foxpost/GLS szerződés) a felhasználó/ügyfél dolga — te a kódot építed; amíg nincs éles kulcs, sandbox/teszt módban dolgozol.
* Egy fázis = egy feladat. Soha ne ugorj előre félkész fázisról.
