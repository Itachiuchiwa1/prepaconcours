import { Suspense } from "react";
import { io } from "next/cache";
import { notFound, redirect } from "next/navigation";
import QuestionDetail, {
  type DetailCategory,
  type DetailOption,
  type QuestionDetailRecord,
} from "@/components/question-detail";
import {
  findNextPendingQuestionId,
  isQuestionStatus,
  listOwnedCategories,
  type ReviewDatabaseId,
} from "@/lib/question-review";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

type QuestionRow = {
  id: ReviewDatabaseId;
  source_id: ReviewDatabaseId | null;
  categorie_id: ReviewDatabaseId | null;
  numero_source: number;
  enonce: string;
  type: "single" | "multiple";
  explication: string | null;
  statut: string;
};

function describeReadError(
  errors: Array<{ code?: string } | null>,
  subject: string
) {
  const found = errors.filter((error): error is { code?: string } => error !== null);

  if (found.length === 0) {
    return null;
  }

  if (found.some((error) => error.code === "42501")) {
    return "Supabase refuse la lecture de certaines données. Vérifiez les privilèges SELECT et les politiques RLS du propriétaire.";
  }

  return `Impossible de charger ${subject}. Réessayez.`;
}

export default function QuestionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="page-container">
          <p className="module-message">Chargement de la question…</p>
        </div>
      }
    >
      <QuestionDetailContent params={params} />
    </Suspense>
  );
}

async function QuestionDetailContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await io();

  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    redirect("/connexion");
  }

  const { id } = await params;
  const { supabase, userId } = authenticated;
  const { data: rawQuestion, error: questionError } = await supabase
    .from("questions")
    .select(
      "id, source_id, categorie_id, numero_source, enonce, type, explication, statut"
    )
    .eq("id", id)
    .eq("owner_id", userId)
    .maybeSingle();

  if (questionError) {
    console.error("Impossible de charger la question demandée.", questionError);

    return (
      <div className="page-container">
        <p className="pdf-feedback pdf-feedback-error" role="alert">
          {questionError.code === "42501"
            ? "Supabase refuse la lecture de public.questions. Vérifiez le privilège SELECT et la politique RLS du propriétaire."
            : "Impossible de charger cette question. Réessayez."}
        </p>
      </div>
    );
  }

  if (!rawQuestion) {
    notFound();
  }

  const question = rawQuestion as QuestionRow;
  const [optionsResult, categoriesResult, sourceResult, nextResult] =
    await Promise.all([
      supabase
        .from("options")
        .select("id, lettre, texte, est_correcte")
        .eq("question_id", question.id)
        .order("lettre", { ascending: true }),
      listOwnedCategories(supabase, userId),
      question.source_id === null
        ? Promise.resolve({ data: null, error: null })
        : supabase
            .from("sources")
            .select("id, titre, nom_fichier")
            .eq("id", question.source_id)
            .eq("owner_id", userId)
            .maybeSingle(),
      findNextPendingQuestionId(supabase, userId, question),
    ]);

  if (optionsResult.error) {
    console.error("Impossible de charger les options de la question.", optionsResult.error);
  }

  if (categoriesResult.error) {
    console.error("Impossible de charger les catégories de correction.", categoriesResult.error);
  }

  if (sourceResult.error) {
    console.error("Impossible de charger la source de la question.", sourceResult.error);
  }

  if (nextResult.error) {
    console.error("Impossible de déterminer la prochaine question à vérifier.", nextResult.error);
  }

  const loadError = describeReadError(
    [optionsResult.error, categoriesResult.error, sourceResult.error],
    "les détails de la question"
  );
  const source = sourceResult.data as
    | { titre: string; nom_fichier: string | null }
    | null;
  const categories = (categoriesResult.data ?? []) as DetailCategory[];
  const options = (optionsResult.data ?? []) as DetailOption[];
  const currentCategory = categories.find(
    (category) => String(category.id) === String(question.categorie_id)
  );
  const sourceLabel = source
    ? source.nom_fichier
      ? `${source.titre} — ${source.nom_fichier}`
      : source.titre
    : question.source_id === null
      ? "Sans source"
      : "Source indisponible";
  const categoryLabel = currentCategory?.nom ?? "Catégorie indisponible";

  if (!isQuestionStatus(question.statut)) {
    return (
      <div className="page-container">
        <p className="pdf-feedback pdf-feedback-error" role="alert">
          Le statut enregistré pour cette question n’est pas reconnu.
        </p>
      </div>
    );
  }

  const detail: QuestionDetailRecord = {
    ...question,
    statut: question.statut,
    categorie: categoryLabel,
    source: sourceLabel,
    options,
    categories,
    nextId: nextResult.id,
    loadError,
    navigationError: nextResult.error
      ? "La question suivante n’a pas pu être déterminée."
      : null,
  };

  return <QuestionDetail question={detail} />;
}
