import { Suspense } from "react";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import TrainingConfig, {
  type TrainingCategoryChoice,
  type TrainingResumeChoice,
  type TrainingSourceChoice,
} from "@/components/training-config";
import {
  listOwnedCategories,
  listOwnedSources,
} from "@/lib/question-review";
import { countEligibleQuestions } from "@/lib/training";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

type ActiveAttemptRow = {
  id: string;
  mode: string;
  debut: string;
  total: number;
};

function getLoadError(errors: Array<{ code?: string } | null>) {
  const found = errors.filter((error): error is { code?: string } => error !== null);

  if (found.length === 0) {
    return null;
  }

  if (found.some((error) => error.code === "42501")) {
    return "Supabase refuse la lecture de certaines données. Vérifiez les privilèges SELECT et les politiques RLS du propriétaire.";
  }

  return "Impossible de charger la configuration des entraînements. Réessayez.";
}

export default function EntrainementsPage() {
  return (
    <Suspense
      fallback={
        <div className="page-container">
          <p className="module-message">Chargement des entraînements…</p>
        </div>
      }
    >
      <TrainingConfigContent />
    </Suspense>
  );
}

async function TrainingConfigContent() {
  await io();

  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    redirect("/connexion");
  }

  const { supabase, userId } = authenticated;
  const [categoriesResult, sourcesResult, attemptsResult, availableResult] =
    await Promise.all([
      listOwnedCategories(supabase, userId),
      listOwnedSources(supabase, userId),
      supabase
        .from("tentatives")
        .select("id, mode, debut, total")
        .eq("user_id", userId)
        .is("fin", null)
        .order("debut", { ascending: false }),
      countEligibleQuestions(supabase, userId, {
        sourceIds: [],
        categoryIds: [],
      }),
    ]);

  if (categoriesResult.error) {
    console.error("Impossible de charger les catégories d’entraînement.", categoriesResult.error);
  }

  if (sourcesResult.error) {
    console.error("Impossible de charger les sources d’entraînement.", sourcesResult.error);
  }

  if (attemptsResult.error) {
    console.error("Impossible de charger les tentatives en cours.", attemptsResult.error);
  }

  if (availableResult.error) {
    console.error("Impossible de compter les questions éligibles.", availableResult.error);
  }

  const error = getLoadError([
    categoriesResult.error,
    sourcesResult.error,
    attemptsResult.error,
    availableResult.error,
  ]);
  const categories: TrainingCategoryChoice[] = (categoriesResult.data ?? []).map(
    (category) => ({
      id: category.id,
      nom: category.nom,
    })
  );
  const sources: TrainingSourceChoice[] = (sourcesResult.data ?? []).map(
    (source) => ({
      id: source.id,
      titre: source.titre,
      nom_fichier: source.nom_fichier,
    })
  );
  const attempts = (attemptsResult.data ?? []) as ActiveAttemptRow[];
  const activeAttempts: TrainingResumeChoice[] = attempts.map((attempt) => ({
    id: attempt.id,
    mode: attempt.mode,
    debut: attempt.debut,
    total: attempt.total,
  }));

  return (
    <TrainingConfig
      categories={categories}
      sources={sources}
      activeAttempts={activeAttempts}
      initialAvailableCount={availableResult.count ?? 0}
      initialError={error}
    />
  );
}
