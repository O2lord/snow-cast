import type { Metadata } from "next";
import { Bricolage_Grotesque, Figtree } from "next/font/google";
import "./globals.css";

// Display face: a grotesque with some weight and character for headings.
const display = Bricolage_Grotesque({
  variable: "--font-display",
  subsets: ["latin"],
});

// Body face: plain and very legible on small phone screens.
const body = Figtree({
  variable: "--font-body",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Sowcast: weather and planting advice for farmers",
  description:
    "Sowcast gives smallholder farmers in Nigeria a 7-day forecast, what to plant now, and reminders from planting to harvest. Use it in Discord, Claude or ChatGPT.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
