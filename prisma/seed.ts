// Daciapont — fejlesztési seed (FÁZIS 1)
// MINDEN itteni termék MINTA-adat: a nevek „[MINTA]" előtaggal, az OEM-cikkszámok
// „MINTA-" előtaggal jelöltek, az árak nem valósak. Éles adat CSV-importtal érkezik (10. fázis).
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { CarModel, PrismaClient } from "../app/generated/prisma/client";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

const categories = [
  { name: "Fék", slug: "fek" },
  { name: "Futómű", slug: "futomu" },
  { name: "Vezérlés", slug: "vezerles" },
  { name: "Szűrők", slug: "szurok" },
  { name: "Karosszéria", slug: "karosszeria" },
  { name: "Elektromos", slug: "elektromos" },
];

type SeedProduct = {
  name: string;
  slug: string;
  oemNumber: string;
  description: string;
  priceGrossHuf: number;
  stockQty: number;
  leadTimeDays: number | null;
  brand: string;
  categorySlug: string;
  fitments: {
    model: CarModel;
    yearFrom: number;
    yearTo: number | null;
    engineCode: string | null;
  }[];
};

const SAMPLE_NOTE =
  "MINTA TERMÉK — fejlesztési seed-adat, nem valós ár és nem valós cikkszám. ";

const products: SeedProduct[] = [
  {
    name: "[MINTA] Első fékbetét készlet",
    slug: "minta-elso-fekbetet-keszlet-trw",
    oemNumber: "MINTA-410602581R",
    description:
      SAMPLE_NOTE +
      "Első tengelyre való fékbetét készlet, 4 db-os, tartozékokkal.",
    priceGrossHuf: 18990,
    stockQty: 8,
    leadTimeDays: null,
    brand: "TRW",
    categorySlug: "fek",
    fitments: [
      { model: "DUSTER", yearFrom: 2018, yearTo: null, engineCode: "1.5 dCi K9K" },
      { model: "DUSTER", yearFrom: 2018, yearTo: null, engineCode: "1.3 TCe H5H" },
    ],
  },
  {
    name: "[MINTA] Első féktárcsa pár",
    slug: "minta-elso-fektarcsa-par-brembo",
    oemNumber: "MINTA-402064155R",
    description:
      SAMPLE_NOTE + "Szellőztetett első féktárcsa, párban szállítva.",
    priceGrossHuf: 27990,
    stockQty: 4,
    leadTimeDays: null,
    brand: "Brembo",
    categorySlug: "fek",
    fitments: [
      { model: "SANDERO", yearFrom: 2012, yearTo: 2020, engineCode: null },
      { model: "LOGAN", yearFrom: 2012, yearTo: 2020, engineCode: null },
    ],
  },
  {
    name: "[MINTA] Első lengéscsillapító",
    slug: "minta-elso-lengescsillapito-kyb",
    oemNumber: "MINTA-543026352R",
    description:
      SAMPLE_NOTE + "Gázos első lengéscsillapító, darabár.",
    priceGrossHuf: 21490,
    stockQty: 6,
    leadTimeDays: null,
    brand: "KYB",
    categorySlug: "futomu",
    fitments: [
      { model: "DUSTER", yearFrom: 2010, yearTo: 2017, engineCode: null },
    ],
  },
  {
    name: "[MINTA] Lengőkar szilent készlet",
    slug: "minta-lengokar-szilent-keszlet-febi",
    oemNumber: "MINTA-545004520R",
    description:
      SAMPLE_NOTE + "Első lengőkar szilentkészlet, mindkét oldalra.",
    priceGrossHuf: 9990,
    stockQty: 12,
    leadTimeDays: null,
    brand: "Febi",
    categorySlug: "futomu",
    fitments: [
      { model: "LOGAN", yearFrom: 2004, yearTo: 2012, engineCode: null },
      { model: "SANDERO", yearFrom: 2008, yearTo: 2012, engineCode: null },
    ],
  },
  {
    name: "[MINTA] Vezérműszíj készlet",
    slug: "minta-vezermuszij-keszlet-gates",
    oemNumber: "MINTA-130C17529R",
    description:
      SAMPLE_NOTE +
      "Komplett vezérműszíj készlet: szíj, feszítő- és vezetőgörgő.",
    priceGrossHuf: 32990,
    stockQty: 3,
    leadTimeDays: null,
    brand: "Gates",
    categorySlug: "vezerles",
    fitments: [
      { model: "LODGY", yearFrom: 2012, yearTo: 2022, engineCode: "1.5 dCi K9K" },
      { model: "DOKKER", yearFrom: 2012, yearTo: 2021, engineCode: "1.5 dCi K9K" },
    ],
  },
  {
    name: "[MINTA] Vízpumpa",
    slug: "minta-vizpumpa-skf",
    oemNumber: "MINTA-210101761R",
    description: SAMPLE_NOTE + "Vízpumpa tömítéssel.",
    priceGrossHuf: 14490,
    stockQty: 0,
    leadTimeDays: 4,
    brand: "SKF",
    categorySlug: "vezerles",
    fitments: [
      { model: "DOKKER", yearFrom: 2012, yearTo: 2021, engineCode: "1.6 MPI K7M" },
      { model: "LOGAN", yearFrom: 2013, yearTo: 2020, engineCode: "1.6 MPI K7M" },
    ],
  },
  {
    name: "[MINTA] Olajszűrő",
    slug: "minta-olajszuro-mann",
    oemNumber: "MINTA-152085758R",
    description:
      SAMPLE_NOTE + "Olajszűrő betét a dCi dízelmotorokhoz.",
    priceGrossHuf: 2490,
    stockQty: 40,
    leadTimeDays: null,
    brand: "Mann-Filter",
    categorySlug: "szurok",
    fitments: [
      { model: "SANDERO", yearFrom: 2012, yearTo: null, engineCode: "1.5 dCi K9K" },
      { model: "LOGAN", yearFrom: 2012, yearTo: null, engineCode: "1.5 dCi K9K" },
      { model: "DUSTER", yearFrom: 2010, yearTo: null, engineCode: "1.5 dCi K9K" },
    ],
  },
  {
    name: "[MINTA] Levegőszűrő",
    slug: "minta-levegoszuro-bosch",
    oemNumber: "MINTA-165467674R",
    description: SAMPLE_NOTE + "Levegőszűrő betét.",
    priceGrossHuf: 3990,
    stockQty: 25,
    leadTimeDays: null,
    brand: "Bosch",
    categorySlug: "szurok",
    fitments: [
      { model: "JOGGER", yearFrom: 2021, yearTo: null, engineCode: "1.0 TCe H4D" },
      { model: "SANDERO", yearFrom: 2020, yearTo: null, engineCode: "1.0 TCe H4D" },
    ],
  },
  {
    name: "[MINTA] Első sárvédő, jobb",
    slug: "minta-elso-sarvedo-jobb",
    oemNumber: "MINTA-631008399R",
    description:
      SAMPLE_NOTE + "Utángyártott első sárvédő, jobb oldali, alapozott.",
    priceGrossHuf: 24990,
    stockQty: 0,
    leadTimeDays: 5,
    brand: "[PLACEHOLDER: utángyártott beszállító]",
    categorySlug: "karosszeria",
    fitments: [
      { model: "SPRING", yearFrom: 2021, yearTo: null, engineCode: null },
    ],
  },
  {
    name: "[MINTA] Generátor",
    slug: "minta-generator-valeo",
    oemNumber: "MINTA-231007963R",
    description: SAMPLE_NOTE + "Generátor, 150 A, cseredarab nélkül.",
    priceGrossHuf: 58990,
    stockQty: 1,
    leadTimeDays: 3,
    brand: "Valeo",
    categorySlug: "elektromos",
    fitments: [
      { model: "DUSTER", yearFrom: 2013, yearTo: 2018, engineCode: "1.5 dCi K9K" },
    ],
  },
];

async function main() {
  // Fejlesztési seed: a katalógus-táblákat újraépítjük.
  // (Rendelés-táblákhoz nem nyúlunk — ha OrderItem hivatkozik egy termékre, a törlés hibát dob, ez dev-ben elfogadható.)
  await prisma.stockMovement.deleteMany();
  await prisma.fitment.deleteMany();
  await prisma.product.deleteMany();
  await prisma.category.deleteMany();

  const categoryBySlug = new Map<string, string>();
  for (const cat of categories) {
    const created = await prisma.category.create({ data: cat });
    categoryBySlug.set(cat.slug, created.id);
  }

  for (const p of products) {
    const { categorySlug, fitments, ...data } = p;
    await prisma.product.create({
      data: {
        ...data,
        status: "ACTIVE",
        images: [],
        categoryId: categoryBySlug.get(categorySlug)!,
        fitments: { create: fitments },
      },
    });
  }

  const counts = {
    categories: await prisma.category.count(),
    products: await prisma.product.count(),
    fitments: await prisma.fitment.count(),
  };
  console.log("Seed kész:", counts);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
