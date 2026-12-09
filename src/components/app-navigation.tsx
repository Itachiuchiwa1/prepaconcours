"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

const modules = [
  { href: "/dashboard", label: "Tableau de bord" },
  { href: "/pdf", label: "Mes PDF" },
  { href: "/questions", label: "Bibliothèque de questions" },
  { href: "/entrainements", label: "Entraînements" },
  { href: "/resultats", label: "Résultats" },
  { href: "/parametres", label: "Paramètres" },
];

export default function AppNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const isProtectedRoute = modules.some(
    ({ href }) => pathname === href || pathname?.startsWith(`${href}/`)
  );

  async function handleSignOut() {
    setSignOutError(null);
    setIsSigningOut(true);

    try {
      const { error } = await createClient().auth.signOut();

      if (error) {
        console.error("Échec de la déconnexion Supabase.", error);
        setSignOutError("La déconnexion a échoué. Réessayez.");
        return;
      }

      router.replace("/connexion");
      router.refresh();
    } catch (error) {
      console.error("Échec de la déconnexion Supabase.", error);
      setSignOutError("Le service d’authentification est indisponible.");
    } finally {
      setIsSigningOut(false);
    }
  }

  return (
    <aside className="sidebar">
      <Link className="brand" href="/" aria-label="Prépa Concours, accueil">
        <span className="brand-mark" aria-hidden="true">
          PC
        </span>
        <span className="brand-name">Prépa Concours</span>
      </Link>
      <p className="navigation-label">Espace de travail</p>
      <nav aria-label="Navigation principale">
        <ul className="navigation-list">
          {modules.map((module) => (
            <li key={module.href}>
              <Link
                className="navigation-link"
                href={module.href}
                aria-current={
                  pathname === module.href ||
                  pathname?.startsWith(`${module.href}/`)
                    ? "page"
                    : undefined
                }
              >
                {module.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {isProtectedRoute && (
        <div className="navigation-footer">
          {signOutError && (
            <p className="navigation-error" role="alert">
              {signOutError}
            </p>
          )}
          <button
            className="logout-button"
            type="button"
            onClick={handleSignOut}
            disabled={isSigningOut}
          >
            {isSigningOut ? "Déconnexion…" : "Se déconnecter"}
          </button>
        </div>
      )}
    </aside>
  );
}
