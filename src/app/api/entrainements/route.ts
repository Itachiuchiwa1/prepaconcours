import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import {
  countEligibleQuestions,
  isTrainingMode,
  listEligibleQuestions,
  type TrainingFilters,
} from "@/lib/training";
import {
  listEligibleLatestWrongQuestionIds,
  loadCompletedHistory,
} from "@/lib/results";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
const RESPONSE_INSERT_BATCH_SIZE = 500;

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: PRIVATE_HEADERS }
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseIdList(value: unknown) {
  if (
    !Array.isArray(value) ||
    !value.every(
      (id) => typeof id === "string" && id.length > 0 && id.length <= 128
    )
  ) {
    return null;
  }

  const ids = [...new Set(value)];
  return ids.length === value.length ? ids : null;
}

function parseFilters(params: URLSearchParams): TrainingFilters | null {
  const sourceIds = params.getAll("source");
  const categoryIds = params.getAll("categorie");

  if ([...sourceIds, ...categoryIds].some(
    (id) => id.length === 0 || id.length > 128
  )) {
    return null;
  }

  return {
    sourceIds: [...new Set(sourceIds)],
    categoryIds: [...new Set(categoryIds)],
  };
}

function shuffle<T>(values: T[]) {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [values[index], values[swapIndex]] = [values[swapIndex], values[index]];
  }

  return values;
}

function getDatabaseErrorMessage(code: string | undefined, action: string) {
  return code === "42501"
    ? `Supabase refuse l’accès requis pour ${action}. Vérifiez les privilèges et les politiques RLS.`
    : `Impossible de ${action}. Réessayez.`;
}

async function validateOwnedFilters(
  supabase: NonNullable<
    Awaited<ReturnType<typeof getAuthenticatedSupabase>>
  >["supabase"],
  userId: string,
  filters: TrainingFilters
) {
  if (filters.sourceIds.length > 0) {
    const { data, error } = await supabase
      .from("sources")
      .select("id")
      .eq("owner_id", userId)
      .in("id", filters.sourceIds);

    if (error) {
      return {
        message: getDatabaseErrorMessage(error.code, "vérifier les sources"),
        status: 500,
      };
    }

    if ((data ?? []).length !== filters.sourceIds.length) {
      return {
        message: "Une des sources choisies n’existe pas ou ne vous appartient pas.",
        status: 400,
      };
    }
  }

  if (filters.categoryIds.length > 0) {
    const { data, error } = await supabase
      .from("categories")
      .select("id")
      .eq("owner_id", userId)
      .in("id", filters.categoryIds);

    if (error) {
      return {
        message: getDatabaseErrorMessage(error.code, "vérifier les catégories"),
        status: 500,
      };
    }

    if ((data ?? []).length !== filters.categoryIds.length) {
      return {
        message:
          "Une des catégories choisies n’existe pas ou ne vous appartient pas.",
        status: 400,
      };
    }
  }

  return null;
}

async function rollbackAttempt(
  supabase: NonNullable<
    Awaited<ReturnType<typeof getAuthenticatedSupabase>>
  >["supabase"],
  userId: string,
  attemptId: string,
  expectedResponseCount: number
) {
  const failures: string[] = [];
  const { count: responseCount, error: countError } = await supabase
    .from("reponses")
    .select("question_id", { count: "exact", head: true })
    .eq("tentative_id", attemptId);

  if (countError) {
    console.error("Impossible de vérifier les réponses à nettoyer.", countError);
  } else if (responseCount !== expectedResponseCount) {
    console.error(
      "Le nombre de réponses réservées avant nettoyage ne correspond pas au nombre inséré."
    );
  }

  const { error: responsesError } = await supabase
    .from("reponses")
    .delete()
    .eq("tentative_id", attemptId);
  if (responsesError) {
    console.error("Échec du nettoyage des réponses réservées.", responsesError);
    failures.push("les réponses réservées");
  } else {
    const { count: remainingCount, error: remainingError } = await supabase
      .from("reponses")
      .select("question_id", { count: "exact", head: true })
      .eq("tentative_id", attemptId);

    if (remainingError || remainingCount !== 0) {
      console.error(
        "Échec de la vérification du nettoyage des réponses réservées.",
        remainingError
      );
      failures.push("les réponses réservées");
    }
  }

  const { data: removedAttempt, error: attemptError } = await supabase
    .from("tentatives")
    .delete()
    .eq("id", attemptId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (attemptError) {
    console.error("Échec du nettoyage de la tentative.", attemptError);
    failures.push("la tentative");
  } else if (!removedAttempt) {
    console.error("Échec du nettoyage de la tentative : aucune ligne supprimée.");
    failures.push("la tentative");
  }

  return failures;
}

export async function GET(request: Request) {
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    return jsonError("Connectez-vous pour consulter les questions disponibles.", 401);
  }

  const filters = parseFilters(new URL(request.url).searchParams);

  if (!filters) {
    return jsonError("Les filtres envoyés sont invalides.", 400);
  }

  const { supabase, userId } = authenticated;
  const { count, error } = await countEligibleQuestions(
    supabase,
    userId,
    filters
  );

  if (error) {
    console.error("Impossible de compter les questions pour l’entraînement.", error);
    return jsonError(
      getDatabaseErrorMessage(error.code, "compter les questions vérifiées"),
      500
    );
  }

  return NextResponse.json(
    { count: count ?? 0 },
    { headers: PRIVATE_HEADERS }
  );
}

export async function POST(request: Request) {
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    return jsonError("Connectez-vous pour démarrer un entraînement.", 401);
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch (error) {
    console.error("Impossible de lire la configuration de l’entraînement.", error);
    return jsonError("La configuration envoyée n’est pas un JSON valide.", 400);
  }

  if (
    !isRecord(body) ||
    typeof body.mode !== "string" ||
    !isTrainingMode(body.mode) ||
    typeof body.questionCount !== "string" ||
    !["10", "20", "30", "45", "all"].includes(body.questionCount) ||
    typeof body.randomOrder !== "boolean" ||
    (body.wrongOnly !== undefined && typeof body.wrongOnly !== "boolean")
  ) {
    return jsonError("La configuration de l’entraînement est invalide.", 400);
  }

  const sourceIds = parseIdList(body.sourceIds);
  const categoryIds = parseIdList(body.categoryIds);

  if (!sourceIds || !categoryIds) {
    return jsonError("Les filtres de source ou de catégorie sont invalides.", 400);
  }

  const filters = { sourceIds, categoryIds };
  const { supabase, userId } = authenticated;

  if (
    body.wrongOnly === true &&
    (body.mode !== "entrainement" ||
      body.questionCount !== "all" ||
      sourceIds.length > 0 ||
      categoryIds.length > 0)
  ) {
    return jsonError(
      "Le mode « refaire les questions ratées » doit utiliser toutes les questions ratées en mode Entraînement.",
      400
    );
  }

  let questionFilters: TrainingFilters = filters;

  if (body.wrongOnly === true) {
    const history = await loadCompletedHistory(supabase, userId);

    if (history.error) {
      console.error("Impossible de charger l’historique pour les questions ratées.", history.error);
      return jsonError(
        getDatabaseErrorMessage(history.error.code, "charger l’historique des tentatives"),
        500
      );
    }

    const latestWrong = await listEligibleLatestWrongQuestionIds(
      supabase,
      userId,
      history.data.attempts,
      history.data.answers
    );

    if (latestWrong.error) {
      console.error("Impossible de sélectionner les questions ratées.", latestWrong.error);
      return jsonError(
        getDatabaseErrorMessage(latestWrong.error.code, "sélectionner les questions ratées"),
        500
      );
    }

    if (latestWrong.data.length === 0) {
      return jsonError(
        "Aucune question vérifiée dont la dernière réponse était fausse n’est disponible.",
        409
      );
    }

    questionFilters = {
      sourceIds: [],
      categoryIds: [],
      questionIds: latestWrong.data,
    };
  } else {
    const filterError = await validateOwnedFilters(supabase, userId, filters);

    if (filterError) {
      return jsonError(filterError.message, filterError.status);
    }
  }

  const { data: eligibleQuestions, error: questionsError } =
    await listEligibleQuestions(supabase, userId, questionFilters);

  if (questionsError) {
    console.error("Impossible de charger les questions vérifiées.", questionsError);
    return jsonError(
      getDatabaseErrorMessage(questionsError.code, "charger les questions vérifiées"),
      500
    );
  }

  const requestedCount =
    body.questionCount === "all"
      ? eligibleQuestions.length
      : Number(body.questionCount);

  if (eligibleQuestions.length === 0) {
    return jsonError(
      "Aucune question vérifiée disponible : validez d'abord des questions dans la Bibliothèque.",
      409
    );
  }

  if (requestedCount > eligibleQuestions.length) {
    return jsonError(
      `Vous avez choisi ${requestedCount} questions, mais seules ${eligibleQuestions.length} sont disponibles avec ces filtres.`,
      400
    );
  }

  const selectedQuestions = body.randomOrder
    ? shuffle([...eligibleQuestions]).slice(0, requestedCount)
    : eligibleQuestions.slice(0, requestedCount);
  const questionIds = selectedQuestions.map((question) => String(question.id));
  const { data: attempt, error: attemptError } = await supabase
    .from("tentatives")
    .insert({
      user_id: userId,
      mode: body.mode,
      debut: new Date().toISOString(),
      total: questionIds.length,
    })
    .select("id")
    .single();

  if (attemptError || !attempt) {
    console.error("Impossible de créer la tentative.", attemptError);
    return jsonError(
      getDatabaseErrorMessage(attemptError?.code, "créer la tentative"),
      500
    );
  }

  const attemptId = String(attempt.id);
  let responseInsertError: { code?: string } | null = null;
  let insertedResponseCount = 0;

  for (
    let offset = 0;
    offset < questionIds.length;
    offset += RESPONSE_INSERT_BATCH_SIZE
  ) {
    const batch = questionIds
      .slice(offset, offset + RESPONSE_INSERT_BATCH_SIZE)
      .map((questionId) => ({
        tentative_id: attemptId,
        question_id: questionId,
        options_choisies: [],
        est_correcte: null,
      }));
    const { error } = await supabase.from("reponses").insert(batch);

    if (error) {
      responseInsertError = error;
      break;
    }

    insertedResponseCount += batch.length;
  }

  if (responseInsertError) {
    console.error(
      "Impossible de réserver les questions de la tentative.",
      responseInsertError
    );
    const rollbackFailures = await rollbackAttempt(
      supabase,
      userId,
      attemptId,
      insertedResponseCount
    );
    const cleanupMessage =
      rollbackFailures.length > 0
        ? ` Le nettoyage a échoué pour ${rollbackFailures.join(" et ")}.`
        : " La tentative partielle a été nettoyée.";
    return jsonError(
      `${getDatabaseErrorMessage(responseInsertError.code, "réserver les questions")}${cleanupMessage}`,
      500
    );
  }

  revalidatePath("/entrainements");
  return NextResponse.json(
    { attemptId, questionIds },
    { status: 201, headers: PRIVATE_HEADERS }
  );
}
