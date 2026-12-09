import { Suspense } from "react";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import QuestionImporter, {
  type SourceChoice,
} from "@/components/question-importer";
import QuestionReviewList, {
  type QuestionReviewFilters,
  type ReviewFilterOptions,
  type ReviewListItem,
} from "@/components/question-review-list";
import {
  isQuestionStatus,
  listOwnedCategories,
  listOwnedSources,
  QUESTION_STATUSES,
  type ReviewCategory,
  type ReviewSource,
  type QuestionStatus,
} from "@/lib/question-review";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

const PAGE_SIZE = 25;

type SearchParams = Record<string, string | string[] | undefined>;

type QuestionRow = {
  id: string | number;
  numero_source: number;
  enonce: string;
  statut: string;
  categorie_id: string | number | null;
  source_id: string | number | null;
};

function firstSearchParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function escapeLikePattern(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/[%_]/g, "\\$&");
}

function parsePage(value: string) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
}

function buildLoadError(errors: Array<{ code?: string } | null>) {
  const found = errors.filter((error): error is { code?: string } => error !== null);

  if (found.length === 0) {
    return null;
  }

  if (found.some((error) => error.code === "42501")) {
    return "Supabase refuse la lecture de certaines tables. Vérifiez les privilèges SELECT et les politiques RLS du propriétaire.";
  }

  return "Impossible de charger toutes les données de vérification. Réessayez.";
}

export default function QuestionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return (
    <Suspense
      fallback={
        <div className="page-container">
          <p className="module-message">Chargement de la bibliothèque…</p>
        </div>
      }
    >
      <QuestionsPageContent searchParams={searchParams} />
    </Suspense>
  );
}

async function QuestionsPageContent({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await io();

  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    redirect("/connexion");
  }

  const params = await searchParams;
  const requestedStatus = firstSearchParam(params.statut);
  const statusFilter = isQuestionStatus(requestedStatus)
    ? requestedStatus
    : "";
  const categoryFilter = firstSearchParam(params.categorie);
  const sourceFilter = firstSearchParam(params.source);
  const searchFilter = firstSearchParam(params.q).trim();
  const requestedPage = parsePage(firstSearchParam(params.page));
  const { supabase, userId } = authenticated;

  const statusCountRequests = QUESTION_STATUSES.map(async (status) => {
    const result = await supabase
      .from("questions")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", userId)
      .eq("statut", status);

    return {
      questionStatus: status,
      count: result.count,
      error: result.error,
    };
  });

  const [categoriesResult, sourcesResult, statusResults] = await Promise.all([
    listOwnedCategories(supabase, userId),
    listOwnedSources(supabase, userId),
    Promise.all(statusCountRequests),
  ]);

  let countQuery = supabase
    .from("questions")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", userId);

  if (statusFilter) countQuery = countQuery.eq("statut", statusFilter);
  if (categoryFilter) countQuery = countQuery.eq("categorie_id", categoryFilter);
  if (sourceFilter) countQuery = countQuery.eq("source_id", sourceFilter);
  if (searchFilter) {
    countQuery = countQuery.ilike(
      "enonce",
      `%${escapeLikePattern(searchFilter)}%`
    );
  }

  const { count, error: countError } = await countQuery;

  const totalCount = count ?? 0;
  const pageCount = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const page = Math.min(requestedPage, pageCount);

  let questionsQuery = supabase
    .from("questions")
    .select("id, numero_source, enonce, statut, categorie_id, source_id")
    .eq("owner_id", userId);

  if (statusFilter) questionsQuery = questionsQuery.eq("statut", statusFilter);
  if (categoryFilter) questionsQuery = questionsQuery.eq("categorie_id", categoryFilter);
  if (sourceFilter) questionsQuery = questionsQuery.eq("source_id", sourceFilter);
  if (searchFilter) {
    questionsQuery = questionsQuery.ilike(
      "enonce",
      `%${escapeLikePattern(searchFilter)}%`
    );
  }

  const { data: questionData, error: questionsError } = await questionsQuery
    .order("source_id", { ascending: true })
    .order("numero_source", { ascending: true })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  if (countError) {
    console.error("Impossible de compter les questions filtrées.", countError);
  }

  if (questionsError) {
    console.error("Impossible de charger les questions à vérifier.", questionsError);
  }

  for (const result of statusResults) {
    if (result.error) {
      console.error(
        `Impossible de compter les questions ${result.questionStatus}.`,
        result.error
      );
    }
  }

  if (categoriesResult.error) {
    console.error("Impossible de charger les catégories de vérification.", categoriesResult.error);
  }

  if (sourcesResult.error) {
    console.error("Impossible de charger les sources de vérification.", sourcesResult.error);
  }

  const categories = (categoriesResult.data ?? []) as ReviewCategory[];
  const sourceRows = (sourcesResult.data ?? []) as ReviewSource[];
  const questionRows = (questionData ?? []) as QuestionRow[];
  const categoryNames = new Map(
    categories.map((category) => [String(category.id), category.nom])
  );
  const sourceNames = new Map(
    sourceRows.map((source) => [
      String(source.id),
      source.nom_fichier
        ? `${source.titre} — ${source.nom_fichier}`
        : source.titre,
    ])
  );

  const items: ReviewListItem[] = questionRows.map((question) => ({
    id: question.id,
    numero_source: question.numero_source,
    enonce: question.enonce,
    statut: question.statut as QuestionStatus,
    categorie:
      question.categorie_id === null
        ? "Sans catégorie"
        : categoryNames.get(String(question.categorie_id)) ?? "Catégorie indisponible",
    source:
      question.source_id === null
        ? "Sans source"
        : sourceNames.get(String(question.source_id)) ?? "Source indisponible",
  }));
  const statusCounts: Record<QuestionStatus, number> = {
    a_verifier: 0,
    verifie: 0,
    corrige: 0,
    rejete: 0,
  };

  for (const result of statusResults) {
    if (!result.error) {
      statusCounts[result.questionStatus] = result.count ?? 0;
    }
  }

  const loadError = buildLoadError([
    countError,
    questionsError,
    ...statusResults.map((result) => result.error),
    categoriesResult.error,
    sourcesResult.error,
  ]);
  const sourceLoadError = sourcesResult.error
    ? sourcesResult.error.code === "42501"
      ? "Supabase refuse la lecture de public.sources. Vérifiez le privilège SELECT du rôle authenticated et la politique RLS du propriétaire."
      : "Impossible de charger vos sources. Réessayez."
    : null;
  const filterOptions: QuestionReviewFilters = {
    status: statusFilter,
    category: categoryFilter,
    source: sourceFilter,
    search: searchFilter,
  };
  const categoryOptions: ReviewFilterOptions[] = categories.map((category) => ({
    id: category.id,
    label: category.nom,
  }));
  const sourceOptions: ReviewFilterOptions[] = sourceRows.map((source) => ({
    id: source.id,
    label: sourceNames.get(String(source.id)) ?? source.titre,
  }));

  return (
    <div className="page-container question-importer">
      <QuestionImporter
        sources={sourceRows as SourceChoice[]}
        initialError={sourceLoadError}
      />
      <QuestionReviewList
        items={items}
        categories={categoryOptions}
        sources={sourceOptions}
        filters={filterOptions}
        statusCounts={statusCounts}
        page={page}
        pageCount={pageCount}
        totalCount={totalCount}
        error={loadError}
      />
    </div>
  );
}
