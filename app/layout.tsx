import type { Metadata } from "next";
import { Barlow_Condensed, IBM_Plex_Mono, Inter } from "next/font/google";
import "./globals.css";

const barlowCondensed = Barlow_Condensed({
  subsets: ["latin", "latin-ext"],
  weight: ["500", "600", "700"],
  variable: "--font-barlow-condensed",
});

const inter = Inter({
  subsets: ["latin", "latin-ext"],
  variable: "--font-inter",
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500"],
  variable: "--font-ibm-plex-mono",
});

export const metadata: Metadata = {
  title: "Daciapont — Dacia alkatrészek",
  description:
    "Dacia alkatrészek raktárról és gyors beszerzéssel. Független alkatrész-kereskedés, nem a Dacia/Renault hivatalos partnere.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="hu"
      className={`${barlowCondensed.variable} ${inter.variable} ${ibmPlexMono.variable}`}
    >
      <body className="antialiased">
        {children}
      </body>
    </html>
  );
}
