import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "rad-flow — ambient radiology dictation",
  description: "Ambient dictation for radiologists. MedASR + MedGemma.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
