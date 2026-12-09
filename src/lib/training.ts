import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

export const TRAINING_MODES = ["entrainement", "examen_blanc"] as const;
export const TRAINING_QUESTION_STATUSES = ["verifie", "corrige"] as const;

export type TrainingMode = (typeof TRAINING_MODES)[number];
export type TrainingId = string | number;

type AuthenticatedSupabase = NonNullable<
  Awaited<ReturnType<typeof getAuthenticatedSupabase>>
>["supabase"];

export type TrainingFilters = {
  sourceIds: string[];
  categoryIds: string[];
  questionIds?: string[];
};

export type EligibleQuestion = {
  id: TrainingId;
  source_id: TrainingId | null;
  numero_source: number;
};

const QUESTION_PAGE_SIZE = 1000;

export function isTrainingMode(value: string): value is TrainingMode {
  return TRAINING_MODES.includes(value as TrainingMode);
}

export function isTrainingId(value: unknown): value is TrainingId {
  return typeof value === "string" || typeof value === "number";
}

export async function countEligibleQuestions(
  supabase: AuthenticatedSupabase,
  userId: string,
  filters: TrainingFilters
) {
  let query = supabase
    .from("questions")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", userId)
    .in("statut", [...TRAINING_QUESTION_STATUSES]);

  if (filters.sourceIds.length > 0) {
    query = query.in("source_id", filters.sourceIds);
  }

  if (filters.categoryIds.length > 0) {
    query = query.in("categorie_id", filters.categoryIds);
  }

  if (filters.questionIds && filters.questionIds.length > 0) {
    query = query.in("id", filters.questionIds);
  }

  const result = await query;
  return { count: result.count, error: result.error };
}

export async function listEligibleQuestions(
  supabase: AuthenticatedSupabase,
  userId: string,
  filters: TrainingFilters
) {
  const questions: EligibleQuestion[] = [];

  for (let offset = 0; ; offset += QUESTION_PAGE_SIZE) {
    let query = supabase
      .from("questions")
      .select("id, source_id, numero_source")
      .eq("owner_id", userId)
      .in("statut", [...TRAINING_QUESTION_STATUSES]);

    if (filters.sourceIds.length > 0) {
      query = query.in("source_id", filters.sourceIds);
    }

    if (filters.categoryIds.length > 0) {
      query = query.in("categorie_id", filters.categoryIds);
    }

    if (filters.questionIds && filters.questionIds.length > 0) {
      query = query.in("id", filters.questionIds);
    }

    const { data, error } = await query
      .order("source_id", { ascending: true })
      .order("numero_source", { ascending: true })
      .range(offset, offset + QUESTION_PAGE_SIZE - 1);

    if (error) {
      return { data: questions, error };
    }

    const page = (data ?? []) as EligibleQuestion[];
    questions.push(...page);

    if (page.length < QUESTION_PAGE_SIZE) {
      return { data: questions, error: null };
    }
  }
}
