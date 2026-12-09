import { Suspense } from "react";
import { io } from "next/cache";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";
import { isTrainingMode, type TrainingId } from "@/lib/training";

type ResultPageProps = { params: Promise<{ id: string }> };
type AttemptResultRow = {
  id: TrainingId;
  mode: string;
  debut: string;
  fin: string | null;
  score: number | null;
  total: number;
};
type ResponseResultRow = {
  question_id: TrainingId;
  options_choisies: unknown;
  est_correcte: boolean | null;
};
type QuestionResultRow = {
  id: TrainingId;
  source_id: TrainingId | null;
  numero_source: number;
  enonce: string;
  explication: string | null;
};
type OptionResultRow = {
  id: TrainingId;
  question_id: TrainingId;
  lettre: string;
  texte: string;
  est_correcte: boolean;
};
type AuthenticatedSupabase = NonNullable<
  Awaited<ReturnType<typeof getAuthenticatedSupabase>>
>["supabase"];

const READ_BATCH_SIZE = 500;

function getErrorMessage(code: string | undefined) {
  return code === "42501"
    ? "Supabase refuse l’accès requis pour afficher ce résultat. Vérifiez les privilèges et les politiques RLS."
    : "Impossible de charger le résultat de cette tentative.";
}

function getSelectedIds(value: unknown) {
  return Array.isArray(value) &&
    value.every((id) => typeof id === "string" || typeof id === "number")
    ? value.map(String)
    : [];
}

function modeLabel(mode: string) {
  return mode === "examen_blanc" ? "Examen blanc" : "Entraînement";
}

async function listAttemptResponses(
  supabase: AuthenticatedSupabase,
  attemptId: string
) {
  const responses: ResponseResultRow[] = [];

  for (let offset = 0; ; offset += READ_BATCH_SIZE) {
    const { data, error } = await supabase
      .from("reponses")
      .select("question_id, options_choisies, est_correcte")
      .eq("tentative_id", attemptId)
      .order("question_id", { ascending: true })
      .range(offset, offset + READ_BATCH_SIZE - 1);

    if (error) {
      return { data: responses, error };
    }

    const page = (data ?? []) as ResponseResultRow[];
    responses.push(...page);

    if (page.length < READ_BATCH_SIZE) {
      return { data: responses, error: null };
    }
  }
}

export default function ResultPage({ params }: ResultPageProps) {
  return (
    <Suspense
      fallback={
        <div className="page-container">
          <p className="module-message">Chargement du résultat…</p>
        </div>
      }
    >
      <ResultPageContent params={params} />
    </Suspense>
  );
}

async function ResultPageContent({ params }: ResultPageProps) {
  await io();
  const { id } = await params;
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    redirect("/connexion");
  }

  const { supabase, userId } = authenticated;
  const { data: rawAttempt, error: attemptError } = await supabase
    .from("tentatives")
    .select("id, mode, debut, fin, score, total")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (attemptError) {
    console.error("Impossible de charger la tentative pour son résultat.", attemptError);
    return (
      <ResultError message={getErrorMessage(attemptError.code)} />
    );
  }

  if (!rawAttempt) {
    return (
      <ResultError message="Cette tentative n’existe pas ou vous n’y avez pas accès." />
    );
  }

  const attempt = rawAttempt as AttemptResultRow;

  if (!isTrainingMode(attempt.mode)) {
    return <ResultError message="Le mode de cette tentative n’est pas reconnu." />;
  }

  if (!attempt.fin) {
    redirect(`/entrainements/${encodeURIComponent(id)}`);
  }

  const { data: responses, error: responsesError } = await listAttemptResponses(
    supabase,
    id
  );

  if (responsesError) {
    console.error("Impossible de charger les réponses du résultat.", responsesError);
    return <ResultError message={getErrorMessage(responsesError.code)} />;
  }

  const questionIds = [...new Set(responses.map((response) => String(response.question_id)))];

  if (responses.length !== attempt.total || questionIds.length !== responses.length) {
    return (
      <ResultError message="Les réponses enregistrées ne correspondent pas au total de cette tentative." />
    );
  }

  const questions: QuestionResultRow[] = [];
  const options: OptionResultRow[] = [];

  for (let offset = 0; offset < questionIds.length; offset += READ_BATCH_SIZE) {
    const batch = questionIds.slice(offset, offset + READ_BATCH_SIZE);
    const { data, error } = await supabase
      .from("questions")
      .select("id, source_id, numero_source, enonce, explication")
      .eq("owner_id", userId)
      .in("id", batch);

    if (error) {
      console.error("Impossible de charger les questions du résultat.", error);
      return <ResultError message={getErrorMessage(error.code)} />;
    }

    questions.push(...((data ?? []) as QuestionResultRow[]));

    for (let optionOffset = 0; ; optionOffset += READ_BATCH_SIZE) {
      const { data: optionData, error: optionError } = await supabase
        .from("options")
        .select("id, question_id, lettre, texte, est_correcte")
        .in("question_id", batch)
        .order("question_id", { ascending: true })
        .order("lettre", { ascending: true })
        .range(optionOffset, optionOffset + READ_BATCH_SIZE - 1);

      if (optionError) {
        console.error("Impossible de charger les options du résultat.", optionError);
        return <ResultError message={getErrorMessage(optionError.code)} />;
      }

      const optionPage = (optionData ?? []) as OptionResultRow[];
      options.push(...optionPage);

      if (optionPage.length < READ_BATCH_SIZE) {
        break;
      }
    }
  }

  if (questions.length !== questionIds.length) {
    return (
      <ResultError message="Certaines questions du résultat ne sont plus disponibles dans votre bibliothèque." />
    );
  }

  const questionById = new Map(
    questions.map((question) => [String(question.id), question])
  );
  const optionsByQuestionId = new Map<string, OptionResultRow[]>();

  for (const option of options) {
    const questionId = String(option.question_id);
    const questionOptions = optionsByQuestionId.get(questionId) ?? [];
    questionOptions.push(option);
    optionsByQuestionId.set(questionId, questionOptions);
  }

  const results = responses
    .map((response) => {
      const questionId = String(response.question_id);
      const question = questionById.get(questionId);

      if (!question) return null;

      return {
        response,
        question,
        options: (optionsByQuestionId.get(questionId) ?? []).sort((left, right) =>
          left.lettre.localeCompare(right.lettre, "fr")
        ),
        selectedIds: getSelectedIds(response.options_choisies),
      };
    })
    .filter((result): result is NonNullable<typeof result> => result !== null)
    .sort((left, right) => {
      const sourceCompare = String(left.question.source_id ?? "").localeCompare(
        String(right.question.source_id ?? ""),
        "fr"
      );

      return sourceCompare || left.question.numero_source - right.question.numero_source;
    });

  const score = attempt.score ?? 0;
  const total = attempt.total;
  const percentage = total > 0 ? Math.round((score / total) * 100) : 0;

  return (
    <div className="page-container training-result">
      <header className="training-result-header">
        <div>
          <p className="question-detail-kicker">{modeLabel(attempt.mode)}</p>
          <h1 className="page-heading">Résultat de la tentative</h1>
          <p className="page-description">
            Correction disponible après la fin de la tentative.
          </p>
        </div>
        <div className="training-score-card" aria-label={`Score : ${score} sur ${total}`}>
          <strong>{score} / {total}</strong>
          <span>{percentage} %</span>
        </div>
      </header>

      <ol className="training-result-list">
        {results.map(({ response, question, options: questionOptions, selectedIds }, index) => {
          const answered =
            response.est_correcte !== null && selectedIds.length > 0;

          return (
            <li className="training-result-item" key={String(question.id)}>
              <div className="training-result-question-heading">
                <span className="question-count">Question {index + 1}</span>
                <span
                  className={
                            answered && response.est_correcte === true
                      ? "training-result-status training-result-status-correct"
                      : "training-result-status training-result-status-wrong"
                  }
                >
                  {!answered
                    ? "Sans réponse"
                    : response.est_correcte === true
                      ? "Correcte"
                      : "Incorrecte"}
                </span>
              </div>
              <h2>{question.enonce}</h2>
              <ul className="question-option-list">
                {questionOptions.map((option) => {
                  const wasSelected = selectedIds.includes(String(option.id));

                  return (
                    <li
                      className={[
                        "question-option",
                        option.est_correcte ? "question-option-correct" : "",
                        wasSelected && !option.est_correcte
                          ? "training-result-option-wrong"
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      key={String(option.id)}
                    >
                      <strong>{option.lettre}.</strong> {option.texte}
                      {wasSelected && (
                        <span className="question-correct-label">
                          Votre réponse
                        </span>
                      )}
                      {option.est_correcte && (
                        <span className="question-correct-label">
                          Bonne réponse
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
              {!answered && (
                <p className="training-result-no-answer">Aucune réponse enregistrée.</p>
              )}
              {question.explication && (
                <div className="training-result-explanation">
                  <strong>Explication</strong>
                  <p>{question.explication}</p>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <Link className="primary-link" href="/entrainements">
        Retour aux entraînements
      </Link>
    </div>
  );
}

function ResultError({ message }: { message: string }) {
  return (
    <div className="page-container">
      <h1 className="page-heading">Résultat indisponible</h1>
      <p className="pdf-feedback pdf-feedback-error" role="alert">
        {message}
      </p>
      <Link className="primary-link" href="/entrainements">
        Retour aux entraînements
      </Link>
    </div>
  );
}
