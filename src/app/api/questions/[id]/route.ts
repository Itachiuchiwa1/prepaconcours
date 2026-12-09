import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import {
  findNextPendingQuestionId,
  isReviewDatabaseId,
} from "@/lib/question-review";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

type DatabaseId = string | number;

type ExistingOption = {
  id: DatabaseId;
  lettre: string;
  texte: string;
  est_correcte: boolean;
};

type QuestionSnapshot = {
  id: DatabaseId;
  source_id: DatabaseId | null;
  numero_source: number;
  enonce: string;
  categorie_id: DatabaseId | null;
  explication: string | null;
  statut: string;
  type: string;
};

type CorrectedOption = {
  id: DatabaseId;
  texte: string;
  est_correcte: boolean;
};

type RouteContext = { params: Promise<{ id: string }> };

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: PRIVATE_HEADERS }
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function createNavigationFields(
  nextId: DatabaseId | null,
  navigationError: string | null
) {
  return {
    nextId,
    ...(navigationError ? { navigationError } : {}),
  };
}

async function getNavigationFields(
  supabase: NonNullable<
    Awaited<ReturnType<typeof getAuthenticatedSupabase>>
  >["supabase"],
  userId: string,
  question: QuestionSnapshot
) {
  try {
    const next = await findNextPendingQuestionId(supabase, userId, question);

    if (next.error) {
      console.error(
        "Impossible de déterminer la prochaine question à vérifier.",
        next.error
      );
      return createNavigationFields(
        null,
        "La mise à jour a été enregistrée, mais la question suivante n’a pas pu être chargée."
      );
    }

    return createNavigationFields(next.id, null);
  } catch (error) {
    console.error("Impossible de déterminer la prochaine question à vérifier.", error);
    return createNavigationFields(
      null,
      "La mise à jour a été enregistrée, mais la question suivante n’a pas pu être chargée."
    );
  }
}

async function restoreCorrection(
  supabase: NonNullable<
    Awaited<ReturnType<typeof getAuthenticatedSupabase>>
  >["supabase"],
  userId: string,
  question: QuestionSnapshot,
  options: ExistingOption[]
) {
  const failures: string[] = [];

  try {
    const { data, error } = await supabase
      .from("questions")
      .update({
        enonce: question.enonce,
        categorie_id: question.categorie_id,
        explication: question.explication,
        statut: question.statut,
      })
      .eq("id", question.id)
      .eq("owner_id", userId)
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("Échec du rétablissement de la question.", error);
      failures.push("l’énoncé, la catégorie ou le statut");
    } else if (!data) {
      console.error("Échec du rétablissement de la question : aucune ligne modifiée.");
      failures.push("l’énoncé, la catégorie ou le statut");
    }
  } catch (error) {
    console.error("Échec du rétablissement de la question.", error);
    failures.push("l’énoncé, la catégorie ou le statut");
  }

  for (const option of options) {
    try {
      const { data, error } = await supabase
        .from("options")
        .update({
          texte: option.texte,
          est_correcte: option.est_correcte,
        })
        .eq("id", option.id)
        .eq("question_id", question.id)
        .select("id")
        .maybeSingle();

      if (error) {
        console.error("Échec du rétablissement d’une option.", error);
        failures.push(`l’option ${option.lettre}`);
      } else if (!data) {
        console.error(
          `Échec du rétablissement de l’option ${option.lettre} : aucune ligne modifiée.`
        );
        failures.push(`l’option ${option.lettre}`);
      }
    } catch (error) {
      console.error("Échec du rétablissement d’une option.", error);
      failures.push(`l’option ${option.lettre}`);
    }
  }

  return [...new Set(failures)];
}

export async function PATCH(
  request: Request,
  context: RouteContext
) {
  try {
    return await updateQuestion(request, context);
  } catch (error) {
    console.error("Erreur inattendue pendant la mise à jour d’une question.", error);
    return jsonError("Impossible de traiter la mise à jour. Réessayez.", 500);
  }
}

async function updateQuestion(
  request: Request,
  { params }: RouteContext
) {
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    return jsonError("Connectez-vous pour modifier une question.", 401);
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch (error) {
    console.error("Impossible de lire la requête de mise à jour.", error);
    return jsonError("Le corps de la requête est invalide.", 400);
  }

  if (!isRecord(body) || typeof body.action !== "string") {
    return jsonError("L’action demandée est invalide.", 400);
  }

  const { id } = await params;
  const { supabase, userId } = authenticated;
  const { data: rawQuestion, error: questionError } = await supabase
    .from("questions")
    .select(
      "id, source_id, numero_source, enonce, categorie_id, explication, statut, type"
    )
    .eq("id", id)
    .eq("owner_id", userId)
    .maybeSingle();

  if (questionError) {
    console.error("Impossible de charger la question à modifier.", questionError);
    return jsonError(
      questionError.code === "42501"
        ? "Supabase refuse la lecture de public.questions. Vérifiez le privilège SELECT et la politique RLS du propriétaire."
        : "Impossible de charger cette question.",
      500
    );
  }

  if (!rawQuestion) {
    return jsonError("Cette question n’existe pas ou vous n’y avez pas accès.", 404);
  }

  const question = rawQuestion as QuestionSnapshot;

  if (body.action !== "correct") {
    const statusByAction = {
      validate: "verifie",
      reject: "rejete",
      reopen: "a_verifier",
    } as const;

    if (
      body.action !== "validate" &&
      body.action !== "reject" &&
      body.action !== "reopen"
    ) {
      return jsonError("L’action demandée n’est pas reconnue.", 400);
    }

    const nextStatus = statusByAction[body.action];
    let updateError: { code?: string } | null = null;

    try {
      const result = await supabase
        .from("questions")
        .update({ statut: nextStatus })
        .eq("id", id)
        .eq("owner_id", userId)
        .select("id")
        .maybeSingle();
      updateError = result.error;

      if (!result.error && !result.data) {
        return jsonError("La question n’a pas été modifiée. Vérifiez vos droits.", 403);
      }
    } catch (error) {
      console.error("Impossible de confirmer la mise à jour du statut.", error);
      return jsonError(
        "La mise à jour du statut n’a pas pu être confirmée. Rechargez la question avant de réessayer.",
        502
      );
    }

    if (updateError) {
      console.error("Impossible de mettre à jour le statut de la question.", updateError);
      return jsonError(
        updateError.code === "42501"
          ? "Supabase refuse la mise à jour de public.questions. Vérifiez le privilège UPDATE et la politique RLS du propriétaire."
          : "Impossible de mettre à jour le statut de cette question.",
        500
      );
    }

    revalidatePath("/questions");
    revalidatePath(`/questions/${id}`);

    return NextResponse.json(
      {
        success: true,
        ...(await getNavigationFields(supabase, userId, question)),
      },
      { headers: PRIVATE_HEADERS }
    );
  }

  if (
    typeof body.enonce !== "string" ||
    body.enonce.trim().length === 0 ||
    typeof body.categoryId !== "string" ||
    body.categoryId.length === 0 ||
    (body.explication !== null && typeof body.explication !== "string") ||
    !Array.isArray(body.options)
  ) {
    return jsonError("L’énoncé, la catégorie, l’explication ou les options sont invalides.", 400);
  }

  const { data: category, error: categoryError } = await supabase
    .from("categories")
    .select("id")
    .eq("id", body.categoryId)
    .eq("owner_id", userId)
    .maybeSingle();

  if (categoryError) {
    console.error("Impossible de vérifier la catégorie de correction.", categoryError);
    return jsonError(
      categoryError.code === "42501"
        ? "Supabase refuse la lecture de public.categories. Vérifiez le privilège SELECT et la politique RLS du propriétaire."
        : "Impossible de vérifier la catégorie choisie.",
      500
    );
  }

  if (!category || !isReviewDatabaseId(category.id)) {
    return jsonError("La catégorie choisie n’existe pas ou vous n’y avez pas accès.", 400);
  }

  const { data: rawOptions, error: optionsError } = await supabase
    .from("options")
    .select("id, lettre, texte, est_correcte")
    .eq("question_id", question.id)
    .order("lettre", { ascending: true });

  if (optionsError) {
    console.error("Impossible de charger les options à corriger.", optionsError);
    return jsonError(
      optionsError.code === "42501"
        ? "Supabase refuse la lecture de public.options. Vérifiez le privilège SELECT et les politiques RLS."
        : "Impossible de charger les options de cette question.",
      500
    );
  }

  const existingOptions = (rawOptions ?? []) as ExistingOption[];

  if (existingOptions.length === 0 || existingOptions.length !== body.options.length) {
    return jsonError(
      "Le nombre d’options a changé. Cette phase autorise uniquement la modification des options existantes.",
      400
    );
  }

  if (question.type !== "single" && question.type !== "multiple") {
    return jsonError("Le type enregistré pour cette question n’est pas reconnu.", 400);
  }

  const existingIds = new Set(existingOptions.map((option) => String(option.id)));
  const seenIds = new Set<string>();
  const correctedOptions: CorrectedOption[] = [];

  for (const option of body.options) {
    if (
      !isRecord(option) ||
      !isReviewDatabaseId(option.id) ||
      typeof option.texte !== "string" ||
      option.texte.trim().length === 0 ||
      typeof option.est_correcte !== "boolean"
    ) {
      return jsonError(
        "Chaque option doit conserver son identifiant, avoir un texte non vide et une bonne réponse définie.",
        400
      );
    }

    const optionId = String(option.id);

    if (!existingIds.has(optionId) || seenIds.has(optionId)) {
      return jsonError(
        "Une option a été ajoutée, supprimée ou répétée. Cette phase ne permet que de modifier les options existantes.",
        400
      );
    }

    seenIds.add(optionId);
    correctedOptions.push({
      id: option.id,
      texte: option.texte.trim(),
      est_correcte: option.est_correcte,
    });
  }

  if (seenIds.size !== existingIds.size) {
    return jsonError(
      "Une option existante manque dans la correction. L’ajout et la suppression d’options ne sont pas autorisés.",
      400
    );
  }

  const correctCount = correctedOptions.filter(
    (option) => option.est_correcte
  ).length;

  if (
    (question.type === "single" && correctCount !== 1) ||
    (question.type === "multiple" && correctCount < 2)
  ) {
    return jsonError(
      question.type === "single"
        ? "Une question de type « single » doit avoir exactement une bonne réponse."
        : "Une question de type « multiple » doit avoir au moins deux bonnes réponses.",
      400
    );
  }

  let questionUpdateError: { code?: string } | null = null;

  try {
    const result = await supabase
      .from("questions")
      .update({
        enonce: body.enonce.trim(),
        categorie_id: category.id,
        explication:
          typeof body.explication === "string" && body.explication.trim()
            ? body.explication.trim()
            : null,
        statut: "corrige",
      })
      .eq("id", id)
      .eq("owner_id", userId)
      .select("id")
      .maybeSingle();
    questionUpdateError = result.error;

    if (!result.error && !result.data) {
      return jsonError("La question n’a pas été modifiée. Vérifiez vos droits.", 403);
    }
  } catch (error) {
    console.error("Impossible de confirmer la correction de la question.", error);
    const rollbackFailures = await restoreCorrection(
      supabase,
      userId,
      question,
      existingOptions
    );
    return jsonError(
      rollbackFailures.length > 0
        ? `L’enregistrement de la correction a échoué et le rétablissement est incomplet : ${rollbackFailures.join(", ")}.`
        : "La correction n’a pas pu être confirmée. Les valeurs précédentes ont été rétablies.",
      502
    );
  }

  if (questionUpdateError) {
    console.error("Impossible d’enregistrer la correction de la question.", questionUpdateError);
    return jsonError(
      questionUpdateError.code === "42501"
        ? "Supabase refuse la mise à jour de public.questions. Vérifiez le privilège UPDATE et la politique RLS du propriétaire."
        : "Impossible d’enregistrer la correction de la question.",
      500
    );
  }

  let optionUpdateError: unknown = null;

  try {
    for (const option of correctedOptions) {
      const { data, error } = await supabase
        .from("options")
        .update({
          texte: option.texte,
          est_correcte: option.est_correcte,
        })
        .eq("id", option.id)
        .eq("question_id", question.id)
        .select("id")
        .maybeSingle();

      if (error || !data) {
        optionUpdateError =
          error ?? new Error(`L’option ${option.id} n’a pas été modifiée.`);
        break;
      }
    }
  } catch (error) {
    optionUpdateError = error;
  }

  if (optionUpdateError) {
    console.error("Impossible d’enregistrer toutes les options corrigées.", optionUpdateError);
    const rollbackFailures = await restoreCorrection(
      supabase,
      userId,
      question,
      existingOptions
    );
    const rollbackMessage =
      rollbackFailures.length > 0
        ? ` Le rétablissement a également échoué pour ${rollbackFailures.join(", ")}.`
        : " Les valeurs précédentes ont été rétablies.";
    const optionErrorCode =
      isRecord(optionUpdateError) && typeof optionUpdateError.code === "string"
        ? optionUpdateError.code
        : null;
    const errorMessage =
      optionErrorCode === "42501"
        ? "Supabase refuse la mise à jour de public.options. Vérifiez le privilège UPDATE et la politique RLS des options."
        : "La correction des options a échoué.";

    return jsonError(
      `${errorMessage}${rollbackMessage}`,
      500
    );
  }

  revalidatePath("/questions");
  revalidatePath(`/questions/${id}`);

  return NextResponse.json(
    {
      success: true,
      ...(await getNavigationFields(supabase, userId, question)),
    },
    { headers: PRIVATE_HEADERS }
  );
}
