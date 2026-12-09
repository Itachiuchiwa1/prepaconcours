import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Suspense } from "react";
import AppNavigation from "@/components/app-navigation";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Prépa Concours",
    template: "%s | Prépa Concours",
  },
  description:
    "Un espace privé pour organiser votre préparation aux concours et vous entraîner aux QCM.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <div className="app-shell">
          <Suspense
            fallback={<aside className="sidebar" aria-hidden="true" />}
          >
            <AppNavigation />
          </Suspense>
          <main className="main-content">{children}</main>
        </div>
      </body>
    </html>
  );
}
