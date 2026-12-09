import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

type AuthenticatedSupabase = NonNullable<
  Awaited<ReturnType<typeof getAuthenticatedSupabase>>
>["supabase"];

export type ResultId = string | number;

export type CompletedAttempt = {
  id: ResultId;
  mode: string;
  debut: string;
  fin: string;
  score: number | null;
  total: number;
};

export type RecordedAnswer = {
  attemptId: string;
  questionId: string;
  selectedOptionIds: string[];
  isCorrect: boolean | null;
};

export type CompletedHistory = {
  attempts: CompletedAttempt[];
  answers: RecordedAnswer[];
};

const HISTORY_PAGE_SIZE = 500;
const ATTEMPT_ID_BATCH_SIZE = 100;

function parseSelectedOptionIds(value: unknown) {
  if (
    !Array.isArray(value) ||
    !value.every((id) => typeof id === "string" || typeof id === "number")
  ) {
    return [];
  }

  return value.map(String);
}

export async function loadCompletedHistory(
  supabase: AuthenticatedSupabase,
  userId: string
) {
  const attempts: CompletedAttempt[] = [];

  for (let offset = 0; ; offset += HISTORY_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("tentatives")
      .select("id, mode, debut, fin, score, total")
      .eq("user_id", userId)
      .not("fin", "is", null)
      .order("fin", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + HISTORY_PAGE_SIZE - 1);

    if (error) {
      return { data: { attempts, answers: [] }, error };
    }

    const page = (data ?? []) as CompletedAttempt[];
    attempts.push(...page);

    if (page.length < HISTORY_PAGE_SIZE) {
      break;
    }
  }

  const answers: RecordedAnswer[] = [];

  for (
    let attemptOffset = 0;
    attemptOffset < attempts.length;
    attemptOffset += ATTEMPT_ID_BATCH_SIZE
  ) {
    const attemptIds = attempts
      .slice(attemptOffset, attemptOffset + ATTEMPT_ID_BATCH_SIZE)
      .map((attempt) => String(attempt.id));

    for (let offset = 0; ; offset += HISTORY_PAGE_SIZE) {
      const { data, error } = await supabase
        .from("reponses")
        .select("tentative_id, question_id, options_choisies, est_correcte")
        .in("tentative_id", attemptIds)
        .order("tentative_id", { ascending: true })
        .order("question_id", { ascending: true })
        .range(offset, offset + HISTORY_PAGE_SIZE - 1);

      if (error) {
        return { data: { attempts, answers }, error };
      }

      const page = (data ?? []) as Array<{
        tentative_id: ResultId;
        question_id: ResultId;
        options_choisies: unknown;
        est_correcte: boolean | null;
      }>;
      answers.push(
        ...page.map((answer) => ({
          attemptId: String(answer.tentative_id),
          questionId: String(answer.question_id),
          selectedOptionIds: parseSelectedOptionIds(answer.options_choisies),
          isCorrect: answer.est_correcte,
        }))
      );

      if (page.length < HISTORY_PAGE_SIZE) {
        break;
      }
    }
  }

  return { data: { attempts, answers }, error: null };
}

export function isRecordedAnswer(answer: RecordedAnswer) {
  return answer.isCorrect !== null && answer.selectedOptionIds.length > 0;
}

export function getLatestRecordedAnswerByQuestion(
  attempts: CompletedAttempt[],
  answers: RecordedAnswer[]
) {
  const attemptOrder = new Map(
    attempts.map((attempt, index) => [String(attempt.id), index])
  );
  const latest = new Map<string, RecordedAnswer>();
  const orderedAnswers = [...answers].sort(
    (left, right) =>
      (attemptOrder.get(left.attemptId) ?? Number.MAX_SAFE_INTEGER) -
      (attemptOrder.get(right.attemptId) ?? Number.MAX_SAFE_INTEGER)
  );

  for (const answer of orderedAnswers) {
    if (
      isRecordedAnswer(answer) &&
      !latest.has(answer.questionId)
    ) {
      latest.set(answer.questionId, answer);
    }
  }

  return latest;
}

export async function listEligibleLatestWrongQuestionIds(
  supabase: AuthenticatedSupabase,
  userId: string,
  attempts: CompletedAttempt[],
  answers: RecordedAnswer[]
) {
  const latest = getLatestRecordedAnswerByQuestion(attempts, answers);
  const failedIds = [...latest.values()]
    .filter((answer) => answer.isCorrect === false)
    .map((answer) => answer.questionId);

  if (failedIds.length === 0) {
    return { data: [] as string[], error: null };
  }

  const eligibleIds: string[] = [];

  for (let offset = 0; offset < failedIds.length; offset += HISTORY_PAGE_SIZE) {
    const batch = failedIds.slice(offset, offset + HISTORY_PAGE_SIZE);
    const { data, error } = await supabase
      .from("questions")
      .select("id")
      .eq("owner_id", userId)
      .in("statut", ["verifie", "corrige"])
      .in("id", batch);

    if (error) {
      return { data: eligibleIds, error };
    }

    eligibleIds.push(...(data ?? []).map((question) => String(question.id)));
  }

  return { data: eligibleIds, error: null };
}
