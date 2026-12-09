import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import {
  isTrainingMode,
  TRAINING_QUESTION_STATUSES,
  type TrainingId,
} from "@/lib/training";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
const RESPONSE_PAGE_SIZE = 500;
type RouteContext = { params: Promise<{ id: string }> };
type AttemptRow = {
  id: TrainingId;
  mode: string;
  debut: string;
  fin: string | null;
  total: number;
  score: number | null;
};
type ResponseRow = {
  question_id: TrainingId;
  options_choisies: unknown;
  est_correcte: boolean | null;
};
type OptionRow = {
  id: TrainingId;
  lettre: string;
  texte: string;
  est_correcte: boolean;
};

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: PRIVATE_HEADERS }
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getDatabaseErrorMessage(code: string | undefined, action: string) {
  return code === "42501"
    ? `Supabase refuse l’accès requis pour ${action}. Vérifiez les privilèges et les politiques RLS.`
    : `Impossible de ${action}. Réessayez.`;
}

function getSelectedOptions(value: unknown) {
  return Array.isArray(value) &&
    value.every((id) => typeof id === "string" || typeof id === "number")
    ? value.map(String)
    : null;
}

function sameOptionSet(selected: string[], correct: string[]) {
  const selectedSet = new Set(selected);
  const correctSet = new Set(correct);

  return (
    selectedSet.size === correctSet.size &&
    [...correctSet].every((id) => selectedSet.has(id))
  );
}

async function loadAttempt(
  supabase: NonNullable<
    Awaited<ReturnType<typeof getAuthenticatedSupabase>>
  >["supabase"],
  userId: string,
  id: string
) {
  const { data, error } = await supabase
    .from("tentatives")
    .select("id, mode, debut, fin, total, score")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    return { attempt: null, error };
  }

  return { attempt: data ? (data as AttemptRow) : null, error: null };
}

async function loadResponses(
  supabase: NonNullable<
    Awaited<ReturnType<typeof getAuthenticatedSupabase>>
  >["supabase"],
  attemptId: string
) {
  const responses: ResponseRow[] = [];

  for (let offset = 0; ; offset += RESPONSE_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("reponses")
      .select("question_id, options_choisies, est_correcte")
      .eq("tentative_id", attemptId)
      .order("question_id", { ascending: true })
      .range(offset, offset + RESPONSE_PAGE_SIZE - 1);

    if (error) {
      return { data: responses, error };
    }

    const page = (data ?? []) as ResponseRow[];
    responses.push(...page);

    if (page.length < RESPONSE_PAGE_SIZE) {
      return { data: responses, error: null };
    }
  }
}

export async function GET(request: Request, { params }: RouteContext) {
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    return jsonError("Connectez-vous pour accéder à cette tentative.", 401);
  }

  const { id } = await params;
  const { supabase, userId } = authenticated;
  const { attempt, error: attemptError } = await loadAttempt(
    supabase,
    userId,
    id
  );

  if (attemptError) {
    console.error("Impossible de charger la tentative.", attemptError);
    return jsonError(
      getDatabaseErrorMessage(attemptError.code, "charger la tentative"),
      500
    );
  }

  if (!attempt) {
    return jsonError("Cette tentative n’existe pas ou vous n’y avez pas accès.", 404);
  }

  if (!isTrainingMode(attempt.mode)) {
    return jsonError("Le mode enregistré pour cette tentative n’est pas reconnu.", 500);
  }

  if (attempt.fin) {
    return NextResponse.json(
      { completed: true },
      { headers: PRIVATE_HEADERS }
    );
  }

  const { data: responses, error: responsesError } = await loadResponses(
    supabase,
    id
  );

  if (responsesError) {
    console.error("Impossible de charger les questions réservées.", responsesError);
    return jsonError(
      getDatabaseErrorMessage(responsesError.code, "charger les réponses réservées"),
      500
    );
  }

  const questionIds = responses.map((response) => String(response.question_id));

  if (
    questionIds.length !== attempt.total ||
    questionIds.length === 0 ||
    new Set(questionIds).size !== questionIds.length
  ) {
    return jsonError(
      "La liste des questions réservées est incomplète. Vous pouvez abandonner cette tentative et en créer une nouvelle.",
      409
    );
  }

  const search = new URL(request.url).searchParams;
  const requestedQuestionId = search.get("questionId");
  const currentQuestionId =
    requestedQuestionId ?? questionIds[0] ?? null;

  if (
    !currentQuestionId ||
    !questionIds.includes(currentQuestionId)
  ) {
    return jsonError("Cette question ne fait pas partie de votre tentative.", 400);
  }

  const response = responses.find(
    (item) => String(item.question_id) === currentQuestionId
  );
  const selectedOptionIds = getSelectedOptions(response?.options_choisies);

  if (!response || !selectedOptionIds) {
    return jsonError("La réponse réservée pour cette question est invalide.", 500);
  }

  const { data: questionData, error: questionError } = await supabase
    .from("questions")
    .select("id, numero_source, enonce, type, explication, statut")
    .eq("id", currentQuestionId)
    .eq("owner_id", userId)
    .in("statut", [...TRAINING_QUESTION_STATUSES])
    .maybeSingle();

  if (questionError) {
    console.error("Impossible de charger la question de la tentative.", questionError);
    return jsonError(
      getDatabaseErrorMessage(questionError.code, "charger la question"),
      500
    );
  }

  if (!questionData) {
    return jsonError(
      "Une question de cette tentative n’est plus vérifiée ou disponible. Abandonnez la tentative pour en démarrer une autre.",
      409
    );
  }

  const { data: rawOptions, error: optionsError } = await supabase
    .from("options")
    .select("id, lettre, texte, est_correcte")
    .eq("question_id", currentQuestionId)
    .order("lettre", { ascending: true });

  if (optionsError) {
    console.error("Impossible de charger les options de l’entraînement.", optionsError);
    return jsonError(
      getDatabaseErrorMessage(optionsError.code, "charger les options"),
      500
    );
  }

  const options = (rawOptions ?? []) as OptionRow[];
  const answered =
    selectedOptionIds.length > 0 && response.est_correcte !== null;
  const mayShowCorrection = attempt.mode === "entrainement" && answered;

  if (mayShowCorrection) {
    const storedCorrect = Boolean(response.est_correcte);
    const correctOptionIds = options
      .filter((option) => option.est_correcte)
      .map((option) => String(option.id));

    return NextResponse.json(
      {
        completed: false,
        attempt: {
          id,
          mode: attempt.mode,
          total: attempt.total,
        },
        questionIds,
        answeredQuestionIds: responses
          .filter(
            (item) =>
              item.est_correcte !== null &&
              (getSelectedOptions(item.options_choisies)?.length ?? 0) > 0
          )
          .map((item) => String(item.question_id)),
        question: {
          id: String(questionData.id),
          numero: questionData.numero_source,
          enonce: questionData.enonce,
          type: questionData.type,
          options: options.map(({ id: optionId, lettre, texte, est_correcte }) => ({
            id: String(optionId),
            lettre,
            texte,
            estCorrecte: est_correcte,
          })),
          selectedOptionIds,
          answered: true,
          isCorrect: storedCorrect,
          explication: questionData.explication,
          correctOptionIds,
        },
      },
      { headers: PRIVATE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      completed: false,
      attempt: {
        id,
        mode: attempt.mode,
        total: attempt.total,
      },
      questionIds,
      answeredQuestionIds: responses
        .filter(
          (item) =>
            item.est_correcte !== null &&
            (getSelectedOptions(item.options_choisies)?.length ?? 0) > 0
        )
        .map((item) => String(item.question_id)),
      question: {
        id: String(questionData.id),
        numero: questionData.numero_source,
        enonce: questionData.enonce,
        type: questionData.type,
        options: options.map(({ id: optionId, lettre, texte }) => ({
          id: String(optionId),
          lettre,
          texte,
        })),
        selectedOptionIds,
        answered,
      },
    },
    { headers: PRIVATE_HEADERS }
  );
}

export async function POST(request: Request, { params }: RouteContext) {
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    return jsonError("Connectez-vous pour répondre ou terminer une tentative.", 401);
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch (error) {
    console.error("Impossible de lire la réponse à l’entraînement.", error);
    return jsonError("La requête envoyée n’est pas un JSON valide.", 400);
  }

  if (!isRecord(body) || typeof body.action !== "string") {
    return jsonError("L’action demandée est invalide.", 400);
  }

  const { id } = await params;
  const { supabase, userId } = authenticated;
  const { attempt, error: attemptError } = await loadAttempt(
    supabase,
    userId,
    id
  );

  if (attemptError) {
    console.error("Impossible de vérifier la tentative avant l’action.", attemptError);
    return jsonError(
      getDatabaseErrorMessage(attemptError.code, "vérifier la tentative"),
      500
    );
  }

  if (!attempt) {
    return jsonError("Cette tentative n’existe pas ou vous n’y avez pas accès.", 404);
  }

  if (attempt.fin) {
    return jsonError("Cette tentative est déjà terminée.", 409);
  }

  if (!isTrainingMode(attempt.mode)) {
    return jsonError("Le mode enregistré pour cette tentative n’est pas reconnu.", 500);
  }

  if (body.action === "answer") {
    return saveAnswer(supabase, userId, attempt, id, body);
  }

  if (body.action === "finish") {
    return finishAttempt(supabase, userId, attempt, id);
  }

  return jsonError("L’action demandée n’est pas reconnue.", 400);
}

async function saveAnswer(
  supabase: NonNullable<
    Awaited<ReturnType<typeof getAuthenticatedSupabase>>
  >["supabase"],
  userId: string,
  attempt: AttemptRow,
  attemptId: string,
  body: Record<string, unknown>
) {
  if (
    typeof body.questionId !== "string" ||
    !Array.isArray(body.optionIds) ||
    body.optionIds.length > 100 ||
    !body.optionIds.every((optionId) => typeof optionId === "string") ||
    new Set(body.optionIds).size !== body.optionIds.length
  ) {
    return jsonError(
      "Choisissez au moins une option, sans répéter de réponse.",
      400
    );
  }

  const { data: reservedResponse, error: responseError } = await supabase
    .from("reponses")
    .select("question_id, options_choisies, est_correcte")
    .eq("tentative_id", attemptId)
    .eq("question_id", body.questionId)
    .maybeSingle();

  if (responseError) {
    console.error("Impossible de vérifier la question réservée.", responseError);
    return jsonError(
      getDatabaseErrorMessage(responseError.code, "vérifier la question réservée"),
      500
    );
  }

  if (!reservedResponse) {
    return jsonError("Cette question ne fait pas partie de votre tentative.", 400);
  }

  const previousSelection = getSelectedOptions(reservedResponse.options_choisies);

  if (!previousSelection) {
    return jsonError("La réponse réservée pour cette question est invalide.", 500);
  }

  if (attempt.mode === "entrainement" && previousSelection.length > 0) {
    return jsonError("Vous avez déjà répondu à cette question.", 409);
  }

  if (attempt.mode === "entrainement" && body.optionIds.length === 0) {
    return jsonError("Choisissez au moins une réponse avant de valider.", 400);
  }

  const { data: question, error: questionError } = await supabase
    .from("questions")
    .select("id, type, explication")
    .eq("id", body.questionId)
    .eq("owner_id", userId)
    .in("statut", [...TRAINING_QUESTION_STATUSES])
    .maybeSingle();

  if (questionError) {
    console.error("Impossible de vérifier la question avant la réponse.", questionError);
    return jsonError(
      getDatabaseErrorMessage(questionError.code, "vérifier la question"),
      500
    );
  }

  if (!question) {
    return jsonError(
      "Cette question n’est plus vérifiée ou disponible et ne peut pas recevoir de réponse.",
      409
    );
  }

  if (question.type !== "single" && question.type !== "multiple") {
    return jsonError("Le type de cette question n’est pas reconnu.", 500);
  }

  if (
    question.type === "single" &&
    body.optionIds.length > 0 &&
    body.optionIds.length !== 1
  ) {
    return jsonError("Cette question demande une seule réponse.", 400);
  }

  const { data: rawOptions, error: optionsError } = await supabase
    .from("options")
    .select("id, lettre, texte, est_correcte")
    .eq("question_id", body.questionId)
    .order("lettre", { ascending: true });

  if (optionsError) {
    console.error("Impossible de vérifier les options sélectionnées.", optionsError);
    return jsonError(
      getDatabaseErrorMessage(optionsError.code, "vérifier les options"),
      500
    );
  }

  const options = (rawOptions ?? []) as OptionRow[];
  const optionIds = new Set(options.map((option) => String(option.id)));
  const selectedOptionIds = body.optionIds as string[];

  if (selectedOptionIds.some((optionId) => !optionIds.has(optionId))) {
    return jsonError("Une option sélectionnée ne fait pas partie de cette question.", 400);
  }

  const correctOptionIds = options
    .filter((option) => option.est_correcte)
    .map((option) => String(option.id));
  const isCorrect = sameOptionSet(selectedOptionIds, correctOptionIds);
  let updateQuery = supabase
    .from("reponses")
    .update({
      options_choisies: selectedOptionIds,
      est_correcte: selectedOptionIds.length === 0 ? null : isCorrect,
    })
    .eq("tentative_id", attemptId)
    .eq("question_id", body.questionId);

  if (attempt.mode === "entrainement") {
    updateQuery = updateQuery.eq("options_choisies", "{}");
  }

  const { data: updatedResponse, error: updateError } = await updateQuery
    .select("question_id")
    .maybeSingle();

  if (!updateError && !updatedResponse) {
    return jsonError(
      attempt.mode === "entrainement"
        ? "Vous avez déjà répondu à cette question."
        : "La réponse n’a pas été modifiée. Rechargez la question avant de réessayer.",
      409
    );
  }

  if (updateError) {
    console.error("Impossible d’enregistrer la réponse.", updateError);
    return jsonError(
      getDatabaseErrorMessage(updateError.code, "enregistrer la réponse"),
      500
    );
  }

  revalidatePath(`/entrainements/${attemptId}`);
  revalidatePath("/resultats");

  if (attempt.mode === "entrainement") {
    return NextResponse.json(
      {
        saved: true,
        correction: {
          isCorrect,
          correctOptionIds,
          explanation: question.explication,
        },
      },
      { headers: PRIVATE_HEADERS }
    );
  }

  return NextResponse.json({ saved: true }, { headers: PRIVATE_HEADERS });
}

async function finishAttempt(
  supabase: NonNullable<
    Awaited<ReturnType<typeof getAuthenticatedSupabase>>
  >["supabase"],
  userId: string,
  attempt: AttemptRow,
  attemptId: string
) {
  const { data: responses, error: responsesError } = await loadResponses(
    supabase,
    attemptId
  );

  if (responsesError) {
    console.error("Impossible de calculer le résultat de la tentative.", responsesError);
    return jsonError(
      getDatabaseErrorMessage(responsesError.code, "calculer le résultat"),
      500
    );
  }

  if (responses.length !== attempt.total) {
    return jsonError(
      "Le nombre de réponses réservées ne correspond pas au total de la tentative.",
      409
    );
  }

  if (
    attempt.mode === "entrainement" &&
    responses.some((response) => (getSelectedOptions(response.options_choisies)?.length ?? 0) === 0)
  ) {
    return jsonError(
      "Répondez à toutes les questions avant de terminer cet entraînement.",
      409
    );
  }

  const score = responses.filter(
    (response) =>
      (getSelectedOptions(response.options_choisies)?.length ?? 0) > 0 &&
      response.est_correcte
  ).length;
  const { data: updatedAttempt, error: updateError } = await supabase
    .from("tentatives")
    .update({
      fin: new Date().toISOString(),
      score,
      total: attempt.total,
    })
    .eq("id", attemptId)
    .eq("user_id", userId)
    .is("fin", null)
    .select("id")
    .maybeSingle();

  if (!updateError && !updatedAttempt) {
    return jsonError("Cette tentative vient d’être terminée.", 409);
  }

  if (updateError) {
    console.error("Impossible de finaliser la tentative.", updateError);
    return jsonError(
      getDatabaseErrorMessage(updateError.code, "finaliser la tentative"),
      500
    );
  }

  revalidatePath("/entrainements");
  revalidatePath("/resultats");
  return NextResponse.json(
    { finished: true, score, total: attempt.total },
    { headers: PRIVATE_HEADERS }
  );
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    return jsonError("Connectez-vous pour abandonner une tentative.", 401);
  }

  const { id } = await params;
  const { supabase, userId } = authenticated;
  const { attempt, error: attemptError } = await loadAttempt(
    supabase,
    userId,
    id
  );

  if (attemptError) {
    console.error("Impossible de vérifier la tentative à abandonner.", attemptError);
    return jsonError(
      getDatabaseErrorMessage(attemptError.code, "vérifier la tentative"),
      500
    );
  }

  if (!attempt) {
    return jsonError("Cette tentative n’existe pas ou vous n’y avez pas accès.", 404);
  }

  if (attempt.fin) {
    return jsonError("Une tentative terminée ne peut pas être abandonnée.", 409);
  }

  const { count: responseCount, error: responseCountError } = await supabase
    .from("reponses")
    .select("question_id", { count: "exact", head: true })
    .eq("tentative_id", id);

  if (responseCountError) {
    console.error("Impossible de vérifier les réponses à abandonner.", responseCountError);
    return jsonError(
      getDatabaseErrorMessage(responseCountError.code, "vérifier les réponses"),
      500
    );
  }

  if (responseCount !== attempt.total) {
    return jsonError(
      "Les réponses enregistrées ne correspondent pas au total attendu. La tentative est conservée pour vérification.",
      409
    );
  }

  const { error: responsesError } = await supabase
    .from("reponses")
    .delete()
    .eq("tentative_id", id);

  if (responsesError) {
    console.error("Impossible de supprimer les réponses de la tentative.", responsesError);
    return jsonError(
      getDatabaseErrorMessage(responsesError.code, "supprimer les réponses"),
      500
    );
  }

  const { count: remainingResponseCount, error: remainingCountError } =
    await supabase
      .from("reponses")
      .select("question_id", { count: "exact", head: true })
      .eq("tentative_id", id);

  if (remainingCountError) {
    console.error("Impossible de confirmer la suppression des réponses.", remainingCountError);
    return jsonError(
      getDatabaseErrorMessage(remainingCountError.code, "confirmer la suppression des réponses"),
      500
    );
  }

  if (remainingResponseCount !== 0) {
    console.error(
      "Certaines réponses n’ont pas été supprimées."
    );
    return jsonError(
      "Certaines réponses n’ont pas été supprimées. La tentative est conservée pour vérification.",
      409
    );
  }

  const { data: removedAttempt, error: attemptDeleteError } = await supabase
    .from("tentatives")
    .delete()
    .eq("id", id)
    .eq("user_id", userId)
    .is("fin", null)
    .select("id")
    .maybeSingle();

  if (attemptDeleteError) {
    console.error("Impossible de supprimer la tentative abandonnée.", attemptDeleteError);
    return jsonError(
      getDatabaseErrorMessage(attemptDeleteError.code, "supprimer la tentative"),
      500
    );
  }

  if (!removedAttempt) {
    return jsonError("La tentative n’a pas été supprimée. Rechargez la page.", 409);
  }

  revalidatePath("/entrainements");
  return NextResponse.json(
    { abandoned: true },
    { headers: PRIVATE_HEADERS }
  );
}
