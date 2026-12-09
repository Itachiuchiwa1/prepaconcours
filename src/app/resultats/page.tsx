import { Suspense } from "react";
import { io } from "next/cache";
import Link from "next/link";
import { redirect } from "next/navigation";
import RedoWrongQuestionsButton from "@/components/redo-wrong-questions-button";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";
import {
  getLatestRecordedAnswerByQuestion,
  isRecordedAnswer,
  loadCompletedHistory,
  type CompletedAttempt,
  type RecordedAnswer,
  type ResultId,
} from "@/lib/results";

type ResultsPageProps = {
  searchParams: Promise<{ page?: string | string[] }>;
};
type QuestionInfo = {
  id: ResultId;
  enonce: string;
  source_id: ResultId | null;
  categorie_id: ResultId | null;
  statut: string;
};
type CategoryInfo = { id: ResultId; nom: string };
type SourceInfo = { id: ResultId; titre: string };
type AttemptSummary = {
  attempt: CompletedAttempt;
  answered: number;
  unanswered: number;
  correct: number;
  successRate: number | null;
};
type Aggregate = {
  id: string;
  label: string;
  answered: number;
  correct: number;
};
type QuestionAggregate = {
  question: QuestionInfo;
  answered: number;
  incorrect: number;
};
type AuthenticatedSupabase = NonNullable<
  Awaited<ReturnType<typeof getAuthenticatedSupabase>>
>["supabase"];

const READ_BATCH_SIZE = 500;
const HISTORY_PAGE_SIZE = 20;

function getErrorMessage(code: string | undefined) {
  return code === "42501"
    ? "Supabase refuse l’accès requis aux résultats. Vérifiez les privilèges et les politiques RLS."
    : "Impossible de charger l’historique des résultats. Réessayez.";
}

function parsePage(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number(raw);

  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

function formatDate(value: string) {
  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "Date indisponible"
    : new Intl.DateTimeFormat("fr-FR", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

function modeLabel(mode: string) {
  if (mode === "examen_blanc") return "Examen blanc";
  if (mode === "entrainement") return "Entraînement";
  return "Mode inconnu";
}

function statusLabel(status: string) {
  if (status === "verifie") return "Vérifiée";
  if (status === "corrige") return "Corrigée";
  if (status === "a_verifier") return "À vérifier";
  if (status === "rejete") return "Rejetée";
  return "Statut inconnu";
}

function getAttemptAnswers(
  attempts: CompletedAttempt[],
  answers: RecordedAnswer[]
) {
  const answerByAttempt = new Map<string, RecordedAnswer[]>();

  for (const answer of answers) {
    const current = answerByAttempt.get(answer.attemptId) ?? [];
    current.push(answer);
    answerByAttempt.set(answer.attemptId, current);
  }

  return attempts.map((attempt) => {
    const attemptAnswers = answerByAttempt.get(String(attempt.id)) ?? [];
    const answered = attemptAnswers.filter(isRecordedAnswer);
    const correct = answered.filter((answer) => answer.isCorrect === true).length;

    return {
      attempt,
      answered: answered.length,
      unanswered: attemptAnswers.length - answered.length,
      correct,
      successRate:
        answered.length > 0 ? (correct / answered.length) * 100 : null,
    } satisfies AttemptSummary;
  });
}

async function loadQuestionInfo(
  supabase: AuthenticatedSupabase,
  userId: string,
  questionIds: string[]
) {
  const questions: QuestionInfo[] = [];

  for (let offset = 0; offset < questionIds.length; offset += READ_BATCH_SIZE) {
    const batch = questionIds.slice(offset, offset + READ_BATCH_SIZE);
    const { data, error } = await supabase
      .from("questions")
      .select("id, enonce, source_id, categorie_id, statut")
      .eq("owner_id", userId)
      .in("id", batch);

    if (error) {
      return { data: questions, error };
    }

    questions.push(...((data ?? []) as QuestionInfo[]));
  }

  return { data: questions, error: null };
}

async function loadCategories(
  supabase: AuthenticatedSupabase,
  userId: string,
  categoryIds: string[]
) {
  const categories: CategoryInfo[] = [];

  for (let offset = 0; offset < categoryIds.length; offset += READ_BATCH_SIZE) {
    const batch = categoryIds.slice(offset, offset + READ_BATCH_SIZE);
    const { data, error } = await supabase
      .from("categories")
      .select("id, nom")
      .eq("owner_id", userId)
      .in("id", batch);

    if (error) {
      return { data: categories, error };
    }

    categories.push(...((data ?? []) as CategoryInfo[]));
  }

  return { data: categories, error: null };
}

async function loadSources(
  supabase: AuthenticatedSupabase,
  userId: string,
  sourceIds: string[]
) {
  const sources: SourceInfo[] = [];

  for (let offset = 0; offset < sourceIds.length; offset += READ_BATCH_SIZE) {
    const batch = sourceIds.slice(offset, offset + READ_BATCH_SIZE);
    const { data, error } = await supabase
      .from("sources")
      .select("id, titre")
      .eq("owner_id", userId)
      .in("id", batch);

    if (error) {
      return { data: sources, error };
    }

    sources.push(...((data ?? []) as SourceInfo[]));
  }

  return { data: sources, error: null };
}

function buildAggregates(
  answers: RecordedAnswer[],
  questionsById: Map<string, QuestionInfo>,
  labelsById: Map<string, string>,
  kind: "categorie" | "source"
) {
  const aggregates = new Map<string, Aggregate>();

  for (const answer of answers) {
    if (!isRecordedAnswer(answer)) continue;

    const question = questionsById.get(answer.questionId);

    if (!question) continue;

    const rawId =
      kind === "categorie" ? question.categorie_id : question.source_id;
    const id = rawId === null ? "__sans_lien__" : String(rawId);
    const label =
      rawId === null
        ? kind === "categorie"
          ? "Sans catégorie"
          : "Sans source"
        : labelsById.get(id) ??
          (kind === "categorie"
            ? "Catégorie indisponible"
            : "Source indisponible");
    const aggregate = aggregates.get(id) ?? {
      id,
      label,
      answered: 0,
      correct: 0,
    };

    aggregate.answered += 1;
    if (answer.isCorrect === true) aggregate.correct += 1;
    aggregates.set(id, aggregate);
  }

  return [...aggregates.values()].sort((left, right) => {
    const leftRate = left.correct / left.answered;
    const rightRate = right.correct / right.answered;

    return leftRate - rightRate || left.label.localeCompare(right.label, "fr");
  });
}

function ResultsTrendChart({ summaries }: { summaries: AttemptSummary[] }) {
  const chartData = summaries
    .filter(
      (summary): summary is AttemptSummary & { successRate: number } =>
        summary.successRate !== null
    )
    .slice(0, 30)
    .reverse();

  if (chartData.length < 2) {
    return (
      <p className="results-not-enough">
        Pas assez de données pour afficher une évolution : il faut au moins deux tentatives avec des réponses.
      </p>
    );
  }

  const width = 720;
  const height = 270;
  const paddingLeft = 42;
  const paddingRight = 18;
  const paddingTop = 18;
  const paddingBottom = 38;
  const plotWidth = width - paddingLeft - paddingRight;
  const plotHeight = height - paddingTop - paddingBottom;
  const points = chartData.map((summary, index) => {
    const x =
      paddingLeft +
      (index * plotWidth) / Math.max(chartData.length - 1, 1);
    const y =
      paddingTop + ((100 - summary.successRate) / 100) * plotHeight;

    return { x, y, summary };
  });
  const linePoints = points.map((point) => `${point.x},${point.y}`).join(" ");

  return (
    <div className="results-chart-wrap">
      <svg
        className="results-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-labelledby="results-chart-title results-chart-description"
      >
        <title id="results-chart-title">Évolution du taux de réussite</title>
        <desc id="results-chart-description">
          Pourcentage de réponses correctes parmi les questions répondues, pour les 30 dernières tentatives au maximum.
        </desc>
        {[0, 25, 50, 75, 100].map((rate) => {
          const y = paddingTop + ((100 - rate) / 100) * plotHeight;

          return (
            <g key={rate}>
              <line
                x1={paddingLeft}
                x2={width - paddingRight}
                y1={y}
                y2={y}
                className="results-chart-gridline"
              />
              <text
                x={paddingLeft - 8}
                y={y + 4}
                textAnchor="end"
                className="results-chart-axis-label"
              >
                {rate}%
              </text>
            </g>
          );
        })}
        <polyline
          points={linePoints}
          fill="none"
          className="results-chart-line"
        />
        {points.map(({ x, y, summary }) => (
          <circle
            key={String(summary.attempt.id)}
            cx={x}
            cy={y}
            r="4.5"
            className="results-chart-point"
          >
            <title>
              {formatDate(summary.attempt.fin)} —{" "}
              {Math.round(summary.successRate)}%
            </title>
          </circle>
        ))}
        <text
          x={paddingLeft}
          y={height - 10}
          textAnchor="start"
          className="results-chart-axis-label"
        >
          {formatDate(chartData[0].attempt.fin)}
        </text>
        <text
          x={width - paddingRight}
          y={height - 10}
          textAnchor="end"
          className="results-chart-axis-label"
        >
          {formatDate(chartData[chartData.length - 1].attempt.fin)}
        </text>
      </svg>
      <p className="results-muted">
        Taux calculé sur les questions répondues. Graphique limité aux 30 tentatives les plus récentes.
      </p>
    </div>
  );
}

export default function ResultatsPage({ searchParams }: ResultsPageProps) {
  return (
    <Suspense
      fallback={
        <div className="page-container">
          <p className="module-message">Chargement de vos résultats…</p>
        </div>
      }
    >
      <ResultsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function ResultsContent({ searchParams }: ResultsPageProps) {
  await io();
  const requestedPage = parsePage((await searchParams).page);
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    redirect("/connexion");
  }

  const { supabase, userId } = authenticated;
  const history = await loadCompletedHistory(supabase, userId);

  if (history.error) {
    console.error("Impossible de charger les tentatives terminées.", history.error);
    return <ResultsError message={getErrorMessage(history.error.code)} />;
  }

  const { attempts, answers } = history.data;

  if (
    attempts.some(
      (attempt) =>
        !Number.isInteger(attempt.total) ||
        attempt.total < 1 ||
        attempt.score === null
    )
  ) {
    console.error("Une tentative terminée possède un score ou un total invalide.");
    return (
      <ResultsError message="Certaines tentatives terminées ne possèdent pas de score exploitable." />
    );
  }

  const answersByAttempt = new Map<string, RecordedAnswer[]>();

  for (const answer of answers) {
    const current = answersByAttempt.get(answer.attemptId) ?? [];
    current.push(answer);
    answersByAttempt.set(answer.attemptId, current);
  }

  if (
    attempts.some(
      (attempt) =>
        (answersByAttempt.get(String(attempt.id)) ?? []).length !== attempt.total
    )
  ) {
    console.error("Les réponses enregistrées ne correspondent pas aux totaux des tentatives.");
    return (
      <ResultsError message="Certaines tentatives ont un nombre de réponses incohérent. Vérifiez les droits et les données de public.reponses." />
    );
  }

  const questionIds = [...new Set(answers.map((answer) => answer.questionId))];
  const questionResult = await loadQuestionInfo(supabase, userId, questionIds);

  if (questionResult.error) {
    console.error("Impossible de charger les questions de l’historique.", questionResult.error);
    return <ResultsError message={getErrorMessage(questionResult.error.code)} />;
  }

  if (questionResult.data.length !== questionIds.length) {
    console.error("Certaines réponses ne pointent pas vers une question appartenant à l’utilisateur.");
    return (
      <ResultsError message="Certaines questions de l’historique ne sont plus accessibles." />
    );
  }

  const questionsById = new Map(
    questionResult.data.map((question) => [String(question.id), question])
  );
  const categoryIds = [
    ...new Set(
      questionResult.data
        .map((question) =>
          question.categorie_id === null ? null : String(question.categorie_id)
        )
        .filter((id): id is string => id !== null)
    ),
  ];
  const sourceIds = [
    ...new Set(
      questionResult.data
        .map((question) =>
          question.source_id === null ? null : String(question.source_id)
        )
        .filter((id): id is string => id !== null)
    ),
  ];
  const [categoryResult, sourceResult] = await Promise.all([
    loadCategories(supabase, userId, categoryIds),
    loadSources(supabase, userId, sourceIds),
  ]);

  if (categoryResult.error) {
    console.error("Impossible de charger les catégories des résultats.", categoryResult.error);
    return <ResultsError message={getErrorMessage(categoryResult.error.code)} />;
  }

  if (sourceResult.error) {
    console.error("Impossible de charger les sources des résultats.", sourceResult.error);
    return <ResultsError message={getErrorMessage(sourceResult.error.code)} />;
  }

  const categoryNames = new Map(
    categoryResult.data.map((category) => [String(category.id), category.nom])
  );
  const sourceNames = new Map(
    sourceResult.data.map((source) => [String(source.id), source.titre])
  );
  const summaries = getAttemptAnswers(attempts, answers);
  const answeredCount = answers.filter(isRecordedAnswer).length;
  const unansweredCount = answers.length - answeredCount;
  const overallSuccessRates = summaries
    .map((summary) => summary.successRate)
    .filter((rate): rate is number => rate !== null);
  const averageSuccessRate =
    overallSuccessRates.length >= 2
      ? overallSuccessRates.reduce((sum, rate) => sum + rate, 0) /
        overallSuccessRates.length
      : null;
  const categoryStats = buildAggregates(
    answers,
    questionsById,
    categoryNames,
    "categorie"
  );
  const sourceStats = buildAggregates(
    answers,
    questionsById,
    sourceNames,
    "source"
  );
  const questionStats = new Map<string, QuestionAggregate>();

  for (const answer of answers) {
    if (!isRecordedAnswer(answer)) continue;

    const question = questionsById.get(answer.questionId);
    if (!question) continue;

    const aggregate = questionStats.get(answer.questionId) ?? {
      question,
      answered: 0,
      incorrect: 0,
    };
    aggregate.answered += 1;
    if (answer.isCorrect === false) aggregate.incorrect += 1;
    questionStats.set(answer.questionId, aggregate);
  }

  const reviewQuestions = [...questionStats.values()]
    .filter((item) => item.answered >= 2 && item.incorrect > 0)
    .sort(
      (left, right) =>
        right.incorrect - left.incorrect ||
        right.incorrect / right.answered - left.incorrect / left.answered ||
        left.question.enonce.localeCompare(right.question.enonce, "fr")
    );
  const latestAnswers = getLatestRecordedAnswerByQuestion(attempts, answers);
  const redoCount = [...latestAnswers.values()].filter((answer) => {
    const question = questionsById.get(answer.questionId);

    return (
      answer.isCorrect === false &&
      question !== undefined &&
      (question.statut === "verifie" || question.statut === "corrige")
    );
  }).length;
  const pageCount = Math.max(1, Math.ceil(attempts.length / HISTORY_PAGE_SIZE));
  const currentPage = Math.min(requestedPage, pageCount);
  const visibleAttempts = attempts.slice(
    (currentPage - 1) * HISTORY_PAGE_SIZE,
    currentPage * HISTORY_PAGE_SIZE
  );

  return (
    <div className="page-container results-page">
      <header className="question-page-header">
        <h1 className="page-heading">Résultats</h1>
        <p className="page-description">
          Historique et progression calculés à partir de vos tentatives terminées.
        </p>
      </header>

      <section className="results-overview" aria-label="Indicateurs personnels">
        <article className="results-stat-card">
          <span>Tentatives terminées</span>
          <strong>{attempts.length}</strong>
        </article>
        <article className="results-stat-card">
          <span>Questions répondues</span>
          <strong>{answeredCount}</strong>
        </article>
        <article className="results-stat-card">
          <span>Questions sans réponse</span>
          <strong>{unansweredCount}</strong>
        </article>
        <article className="results-stat-card">
          <span>Taux de réussite moyen</span>
          <strong>
            {averageSuccessRate === null
              ? "Pas assez de données"
              : `${Math.round(averageSuccessRate)} %`}
          </strong>
          {averageSuccessRate !== null && (
            <small>Moyenne par tentative, sans les questions sans réponse</small>
          )}
        </article>
      </section>

      <section className="results-panel" aria-labelledby="results-chart-heading">
        <div className="results-panel-heading">
          <div>
            <h2 id="results-chart-heading">Évolution dans le temps</h2>
            <p>Pourcentage de bonnes réponses parmi les questions répondues.</p>
          </div>
        </div>
        <ResultsTrendChart summaries={summaries} />
      </section>

      <section className="results-panel" aria-labelledby="results-category-heading">
        <div className="results-panel-heading">
          <div>
            <h2 id="results-category-heading">Statistiques par catégorie</h2>
            <p>Classées du taux le plus faible au plus élevé.</p>
          </div>
        </div>
        {categoryStats.length === 0 ? (
          <p className="results-not-enough">Pas assez de données pour les catégories.</p>
        ) : (
          <StatsTable aggregates={categoryStats} />
        )}
      </section>

      <section className="results-panel" aria-labelledby="results-source-heading">
        <div className="results-panel-heading">
          <div>
            <h2 id="results-source-heading">Statistiques par source</h2>
            <p>Les réponses sans source sont également regroupées.</p>
          </div>
        </div>
        {sourceStats.length === 0 ? (
          <p className="results-not-enough">Pas assez de données pour les sources.</p>
        ) : (
          <StatsTable aggregates={sourceStats} />
        )}
      </section>

      <section className="results-panel" aria-labelledby="results-review-heading">
        <div className="results-panel-heading">
          <div>
            <h2 id="results-review-heading">Questions à revoir</h2>
            <p>
              Questions répondues au moins deux fois et ratées au moins une fois.
            </p>
          </div>
        </div>
        {reviewQuestions.length === 0 ? (
          <p className="results-not-enough">
            Pas assez de données pour identifier des questions à revoir.
          </p>
        ) : (
          <ul className="results-review-list">
            {reviewQuestions.map((item) => (
              <li key={String(item.question.id)}>
                <div>
                  <Link
                    className="results-question-link"
                    href={`/questions/${encodeURIComponent(String(item.question.id))}`}
                  >
                    {item.question.enonce}
                  </Link>
                  <p>
                    {item.incorrect} fois ratée sur {item.answered} réponse(s)
                    {item.question.categorie_id
                      ? ` · ${categoryNames.get(String(item.question.categorie_id)) ?? "Catégorie indisponible"}`
                      : " · Sans catégorie"}
                  </p>
                </div>
                <span className={`question-status-badge status-${item.question.statut}`}>
                  {statusLabel(item.question.statut)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <RedoWrongQuestionsButton availableCount={redoCount} />
      </section>

      <section className="results-panel" aria-labelledby="results-history-heading">
        <div className="results-panel-heading">
          <div>
            <h2 id="results-history-heading">Historique des tentatives</h2>
            <p>De la plus récente à la plus ancienne.</p>
          </div>
        </div>
        {attempts.length === 0 ? (
          <p className="results-empty-state">
            Aucune tentative terminée pour le moment
          </p>
        ) : (
          <>
            <div className="results-history-list">
              {visibleAttempts.map((attempt) => {
                const summary = summaries.find(
                  (item) => String(item.attempt.id) === String(attempt.id)
                );
                const percentage =
                  attempt.total > 0 && attempt.score !== null
                    ? Math.round((attempt.score / attempt.total) * 100)
                    : null;

                return (
                  <article
                    className="results-history-item"
                    key={String(attempt.id)}
                  >
                    <div className="results-history-info">
                      <strong>{modeLabel(attempt.mode)}</strong>
                      <span>{formatDate(attempt.fin)}</span>
                      <span>
                        {summary?.unanswered ?? 0} question(s) sans réponse
                      </span>
                    </div>
                    <div className="results-history-score">
                      <strong>
                        {attempt.score} / {attempt.total}
                      </strong>
                      <span>
                        {percentage === null ? "Pas assez de données" : `${percentage} %`}
                      </span>
                    </div>
                    <Link
                      className="secondary-button"
                      href={`/resultats/${encodeURIComponent(String(attempt.id))}`}
                    >
                      Voir le détail
                    </Link>
                  </article>
                );
              })}
            </div>
            {pageCount > 1 && (
              <nav className="results-pagination" aria-label="Pagination de l’historique">
                {currentPage > 1 ? (
                  <Link
                    className="secondary-button"
                    href={`/resultats?page=${currentPage - 1}`}
                  >
                    Précédent
                  </Link>
                ) : (
                  <span />
                )}
                <span>
                  Page {currentPage} sur {pageCount}
                </span>
                {currentPage < pageCount ? (
                  <Link
                    className="secondary-button"
                    href={`/resultats?page=${currentPage + 1}`}
                  >
                    Suivant
                  </Link>
                ) : (
                  <span />
                )}
              </nav>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function StatsTable({ aggregates }: { aggregates: Aggregate[] }) {
  return (
    <div className="results-table-wrap">
      <table className="results-stats-table">
        <thead>
          <tr>
            <th scope="col">Élément</th>
            <th scope="col">Questions répondues</th>
            <th scope="col">Réussite</th>
          </tr>
        </thead>
        <tbody>
          {aggregates.map((aggregate) => (
            <tr key={aggregate.id}>
              <th scope="row">{aggregate.label}</th>
              <td>{aggregate.answered}</td>
              <td>
                {aggregate.answered >= 2 ? (
                  <>
                    {Math.round((aggregate.correct / aggregate.answered) * 100)} %
                    <span className="results-muted">
                      {" "}
                      ({aggregate.correct}/{aggregate.answered})
                    </span>
                  </>
                ) : (
                  <span className="results-muted">
                    Pas assez de données (1 réponse)
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ResultsError({ message }: { message: string }) {
  return (
    <div className="page-container">
      <h1 className="page-heading">Résultats indisponibles</h1>
      <p className="pdf-feedback pdf-feedback-error" role="alert">
        {message}
      </p>
      <Link className="primary-link" href="/dashboard">
        Retour au tableau de bord
      </Link>
    </div>
  );
}
