# Daciapont — saját fejlesztésű webshop

Dacia-alkatrész webshop, teljesen saját fejlesztés (nincs Shopify, nincs külső bolt-motor).
A teljes fázisokra bontott specifikáció: **`CLAUDE_CODE_SAJAT_WEBSHOP_SPEC.md`** — az ottani
ABSZOLÚT SZABÁLYOK minden fázisra kötelezőek (kártyaadat soha nem ér a szerverünkhöz, titkok
csak env-ben, SimplePay aláírás-ellenőrzés kötelező, összegek csak szerveroldalon számolódnak,
ne találj ki adatot: `[PLACEHOLDER]`).

## Stack

- Next.js 16 (App Router, Turbopack) + React 19 + TypeScript
- Tailwind CSS v4 — `@theme` tokenek az `app/globals.css`-ben (grafit/acél/amber; Barlow Condensed + Inter + IBM Plex Mono a `next/font`-ból, a font-változók a `<html>` elemen vannak — ott is kell maradniuk, különben a `:root`-on nem oldódnak fel)
- PostgreSQL + Prisma 7 (`prisma-client` generátor → `app/generated/prisma`, gitignore-olva; `@prisma/adapter-pg` driver adapter; konfiguráció: `prisma.config.ts`)
- Fizetés: OTP SimplePay v2 (hosztolt fizetőoldal) · Számlázás: Számlázz.hu Agent · E-mail: Resend
- Hosting: Vercel + Neon

## Parancsok

```bash
npm run dev        # fejlesztői szerver
npm run build      # prisma generate + next build (minden fázis után kötelező!)
npm run db:migrate # prisma migrate dev
npm run db:seed    # minta-adatok (10 [MINTA] termék + fitmentek)
npm run db:studio  # Prisma Studio
```

## Lokális DB (fejlesztéshez)

`.env`-ben `DATABASE_URL` (a `.env` nem kerül a repóba; sablon: `.env.example`).
A remote/CI konténerben lokális PostgreSQL 16 használható:

```bash
service postgresql start
su postgres -c "psql -c \"CREATE USER daciapont WITH PASSWORD 'daciapont_dev' CREATEDB;\" -c \"CREATE DATABASE daciapont_dev OWNER daciapont;\""
# DATABASE_URL=postgres://daciapont:daciapont_dev@localhost:5432/daciapont_dev
```

## Konvenciók

- Pénzösszegek: `Int`, bruttó HUF (27% ÁFA-tartalommal) — nincs tizedes.
- Rendelés-tételek ár/név/OEM **snapshotként** tárolódnak (`OrderItem`), a termék későbbi módosítása nem érintheti a régi rendelést.
- Készletváltozás kizárólag `StockMovement` sorral együtt.
- A seed-adat MINTA: nevek `[MINTA]`, cikkszámok `MINTA-` előtaggal — élesben CSV-import váltja (10. fázis).
- UI-szövegek magyarul; mobile-first; `next/image` minden képre.

## Fázis-állapot

- [x] FÁZIS 1 — Adatbázis és séma (Prisma séma + migráció + seed)
- [ ] FÁZIS 2 — Katalógus (/webshop): lista + fitment-szűrő + kereső
- [ ] FÁZIS 3 — Termékoldal (/webshop/[slug])
- [ ] FÁZIS 4 — Kosár
- [ ] FÁZIS 5 — Checkout (/penztar)
- [ ] FÁZIS 6 — SimplePay v2
- [ ] FÁZIS 7 — Számlázz.hu
- [ ] FÁZIS 8 — Tranzakciós e-mailek
- [ ] FÁZIS 9 — Jogi funkciók (elállás, cookie-consent, jogi oldalak)
- [ ] FÁZIS 10 — Admin
- [ ] FÁZIS 11 — Biztonság + élesítés

Megjegyzés: a repó gyökerében lévő `sections/` és `templates/` mappák egy korábbi
Shopify-témából maradtak itt — a webshop NEM használja őket.
