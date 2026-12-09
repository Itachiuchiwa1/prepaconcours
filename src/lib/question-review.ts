import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

export const QUESTION_STATUSES = [
  "a_verifier",
  "verifie",
  "corrige",
  "rejete",
] as const;

export type QuestionStatus = (typeof QUESTION_STATUSES)[number];
export type ReviewDatabaseId = string | number;

export const QUESTION_STATUS_LABELS: Record<QuestionStatus, string> = {
  a_verifier: "À vérifier",
  verifie: "Vérifiée",
  corrige: "Corrigée",
  rejete: "Rejetée",
};

type AuthenticatedSupabase = NonNullable<
  Awaited<ReturnType<typeof getAuthenticatedSupabase>>
>["supabase"];

const LOOKUP_PAGE_SIZE = 1000;

export type ReviewCategory = {
  id: ReviewDatabaseId;
  nom: string;
};

export type ReviewSource = {
  id: ReviewDatabaseId;
  titre: string;
  nom_fichier: string | null;
};

export type QuestionReviewLocation = {
  id: ReviewDatabaseId;
  source_id: ReviewDatabaseId | null;
  numero_source: number;
};

export async function listOwnedCategories(
  supabase: AuthenticatedSupabase,
  userId: string
) {
  const categories: ReviewCategory[] = [];

  for (let offset = 0; ; offset += LOOKUP_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("categories")
      .select("id, nom")
      .eq("owner_id", userId)
      .order("nom", { ascending: true })
      .range(offset, offset + LOOKUP_PAGE_SIZE - 1);

    if (error) {
      return { data: categories, error };
    }

    const page = (data ?? []) as ReviewCategory[];
    categories.push(...page);

    if (page.length < LOOKUP_PAGE_SIZE) {
      return { data: categories, error: null };
    }
  }
}

export async function listOwnedSources(
  supabase: AuthenticatedSupabase,
  userId: string
) {
  const sources: ReviewSource[] = [];

  for (let offset = 0; ; offset += LOOKUP_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("sources")
      .select("id, titre, nom_fichier")
      .eq("owner_id", userId)
      .order("created_at", { ascending: false })
      .range(offset, offset + LOOKUP_PAGE_SIZE - 1);

    if (error) {
      return { data: sources, error };
    }

    const page = (data ?? []) as ReviewSource[];
    sources.push(...page);

    if (page.length < LOOKUP_PAGE_SIZE) {
      return { data: sources, error: null };
    }
  }
}

export async function findNextPendingQuestionId(
  supabase: AuthenticatedSupabase,
  userId: string,
  current: QuestionReviewLocation
) {
  const sameSourceQuery =
    current.source_id === null
      ? supabase
          .from("questions")
          .select("id")
          .eq("owner_id", userId)
          .eq("statut", "a_verifier")
          .is("source_id", null)
      : supabase
          .from("questions")
          .select("id")
          .eq("owner_id", userId)
          .eq("statut", "a_verifier")
          .eq("source_id", current.source_id);
  const { data: nextInSource, error: sameSourceError } = await sameSourceQuery
    .gt("numero_source", current.numero_source)
    .order("numero_source", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (sameSourceError) {
    return { id: null, error: sameSourceError };
  }

  if (nextInSource && isReviewDatabaseId(nextInSource.id)) {
    return { id: nextInSource.id, error: null };
  }

  if (current.source_id !== null) {
    const { data: nextSource, error: nextSourceError } = await supabase
      .from("questions")
      .select("id")
      .eq("owner_id", userId)
      .eq("statut", "a_verifier")
      .gt("source_id", current.source_id)
      .order("source_id", { ascending: true })
      .order("numero_source", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (nextSourceError) {
      return { id: null, error: nextSourceError };
    }

    if (nextSource && isReviewDatabaseId(nextSource.id)) {
      return { id: nextSource.id, error: null };
    }

    const { data: ungroupedPending, error: ungroupedError } = await supabase
      .from("questions")
      .select("id")
      .eq("owner_id", userId)
      .eq("statut", "a_verifier")
      .is("source_id", null)
      .neq("id", current.id)
      .order("numero_source", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (ungroupedError) {
      return { id: null, error: ungroupedError };
    }

    if (ungroupedPending && isReviewDatabaseId(ungroupedPending.id)) {
      return { id: ungroupedPending.id, error: null };
    }

    const { data: earlierSource, error: earlierSourceError } = await supabase
      .from("questions")
      .select("id")
      .eq("owner_id", userId)
      .eq("statut", "a_verifier")
      .lt("source_id", current.source_id)
      .neq("id", current.id)
      .order("source_id", { ascending: true })
      .order("numero_source", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (earlierSourceError) {
      return { id: null, error: earlierSourceError };
    }

    if (earlierSource && isReviewDatabaseId(earlierSource.id)) {
      return { id: earlierSource.id, error: null };
    }

    const { data: earlierInSource, error: earlierInSourceError } = await supabase
      .from("questions")
      .select("id")
      .eq("owner_id", userId)
      .eq("statut", "a_verifier")
      .eq("source_id", current.source_id)
      .lt("numero_source", current.numero_source)
      .neq("id", current.id)
      .order("numero_source", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (earlierInSourceError) {
      return { id: null, error: earlierInSourceError };
    }

    if (earlierInSource && isReviewDatabaseId(earlierInSource.id)) {
      return { id: earlierInSource.id, error: null };
    }

    return { id: null, error: null };
  }

  const { data: firstSource, error: firstSourceError } = await supabase
    .from("questions")
    .select("id")
    .eq("owner_id", userId)
    .eq("statut", "a_verifier")
    .not("source_id", "is", null)
    .order("source_id", { ascending: true })
    .order("numero_source", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (firstSourceError) {
    return { id: null, error: firstSourceError };
  }

  if (firstSource && isReviewDatabaseId(firstSource.id)) {
    return { id: firstSource.id, error: null };
  }

  const { data: firstUngrouped, error: firstUngroupedError } = await supabase
    .from("questions")
    .select("id")
    .eq("owner_id", userId)
    .eq("statut", "a_verifier")
    .is("source_id", null)
    .neq("id", current.id)
    .order("numero_source", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (firstUngroupedError) {
    return { id: null, error: firstUngroupedError };
  }

  if (firstUngrouped && isReviewDatabaseId(firstUngrouped.id)) {
    return { id: firstUngrouped.id, error: null };
  }

  return { id: null, error: null };
}

export function isQuestionStatus(value: string): value is QuestionStatus {
  return QUESTION_STATUSES.includes(value as QuestionStatus);
}

export function isReviewDatabaseId(value: unknown): value is ReviewDatabaseId {
  return typeof value === "string" || typeof value === "number";
}
