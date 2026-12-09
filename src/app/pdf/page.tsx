import { Suspense } from "react";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import PdfManager, { type PdfRecord } from "@/components/pdf-manager";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

export default function PdfPage() {
  return (
    <Suspense
      fallback={
        <div className="page-container">
          <p className="module-message">Chargement de vos PDF…</p>
        </div>
      }
    >
      <PdfPageContent />
    </Suspense>
  );
}

async function PdfPageContent() {
  await io();

  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    redirect("/connexion");
  }

  const { data, error } = await authenticated.supabase
    .from("sources")
    .select("id, titre, nom_fichier, created_at")
    .eq("owner_id", authenticated.userId)
    .not("chemin_stockage", "is", null)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Impossible de charger les PDF de l’utilisateur.", error);
  }

  const loadError =
    error?.code === "42501"
      ? "Supabase refuse la lecture de public.sources. Vérifiez le privilège SELECT du rôle authenticated et la politique RLS du propriétaire."
      : error
        ? "Impossible de charger vos PDF. Réessayez."
        : null;

  return (
    <PdfManager
      initialPdfs={(data ?? []) as PdfRecord[]}
      initialError={loadError}
    />
  );
}
