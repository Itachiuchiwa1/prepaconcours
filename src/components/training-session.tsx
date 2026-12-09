"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

type TrainingMode = "entrainement" | "examen_blanc";

type SessionOption = {
  id: string;
  lettre: string;
  texte: string;
  estCorrecte?: boolean;
};

type SessionQuestion = {
  id: string;
  numero: number;
  enonce: string;
  type: "single" | "multiple";
  options: SessionOption[];
  selectedOptionIds: string[];
  answered: boolean;
  isCorrect?: boolean;
  explication?: string | null;
  correctOptionIds?: string[];
};

type SessionResponse = {
  completed: boolean;
  attempt?: {
    id: string;
    mode: TrainingMode;
    total: number;
  };
  questionIds?: string[];
  answeredQuestionIds?: string[];
  question?: SessionQuestion;
  error?: string;
};

type TrainingCorrection = {
  isCorrect: boolean;
  correctOptionIds: string[];
  explanation: string | null;
};

type TrainingSessionProps = { attemptId: string };

function isSessionResponse(value: unknown): value is SessionResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "completed" in value &&
    typeof value.completed === "boolean"
  );
}

function sameIds(left: string[], right: string[]) {
  return (
    left.length === right.length &&
    new Set(left).size === left.length &&
    left.every((id) => right.includes(id))
  );
}

function getApiError(value: unknown, fallback: string) {
  if (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
  ) {
    return value.error;
  }

  return fallback;
}

function getTrainingCorrection(value: unknown): TrainingCorrection | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("correction" in value) ||
    typeof value.correction !== "object" ||
    value.correction === null ||
    !("isCorrect" in value.correction) ||
    typeof value.correction.isCorrect !== "boolean" ||
    !("correctOptionIds" in value.correction) ||
    !Array.isArray(value.correction.correctOptionIds) ||
    !value.correction.correctOptionIds.every((id) => typeof id === "string") ||
    !("explanation" in value.correction) ||
    (typeof value.correction.explanation !== "string" &&
      value.correction.explanation !== null)
  ) {
    return null;
  }

  return {
    isCorrect: value.correction.isCorrect,
    correctOptionIds: value.correction.correctOptionIds,
    explanation: value.correction.explanation,
  };
}

export default function TrainingSession({ attemptId }: TrainingSessionProps) {
  const router = useRouter();
  const requestSequence = useRef(0);
  const draftSelections = useRef(new Map<string, string[]>());
  const [mode, setMode] = useState<TrainingMode | null>(null);
  const [questionIds, setQuestionIds] = useState<string[]>([]);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [question, setQuestion] = useState<SessionQuestion | null>(null);
  const [answeredIds, setAnsweredIds] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  const loadQuestion = useCallback(
    async (questionId: string, ids: string[]) => {
      const requestId = ++requestSequence.current;
      setLoading(true);
      setError(null);
      setQuestion(null);

      try {
        const response = await fetch(
          `/api/entrainements/${encodeURIComponent(attemptId)}?questionId=${encodeURIComponent(questionId)}`
        );
        const payload: unknown = await response.json().catch(() => null);

        if (!response.ok) {
          setError(getApiError(payload, "Impossible de charger cette question."));
          return;
        }

        if (!isSessionResponse(payload)) {
          setError("Le serveur a répondu avec des données de tentative invalides.");
          return;
        }

        if (payload.completed) {
          router.replace(`/resultats/${encodeURIComponent(attemptId)}`);
          return;
        }

        if (
          !payload.attempt ||
          !payload.question ||
          !payload.questionIds ||
          !payload.answeredQuestionIds
        ) {
          setError("Les données de la question sont incomplètes.");
          return;
        }

        if (requestId !== requestSequence.current) return;

        const resolvedIds = ids.length > 0 ? ids : payload.questionIds;
        const index = resolvedIds.indexOf(payload.question.id);

        if (index < 0) {
          setError("Cette question ne fait pas partie de l’ordre de la tentative.");
          return;
        }

        setMode(payload.attempt.mode);
        setQuestionIds(resolvedIds);
        setQuestionIndex(index);
        setQuestion(payload.question);
        const draft = draftSelections.current.get(payload.question.id);
        const resolvedSelection =
          payload.attempt.mode === "examen_blanc" && draft
            ? draft
            : payload.question.selectedOptionIds;
        setSelectedIds(resolvedSelection);
        setAnsweredIds(payload.answeredQuestionIds);

        try {
          localStorage.setItem(
            `prepaconcours:attempt-current:${attemptId}`,
            payload.question.id
          );
        } catch (storageError) {
          console.error("Impossible de mémoriser la question en cours.", storageError);
          setStorageWarning(
            "La position de reprise ne pourra pas être mémorisée sur cet appareil."
          );
        }
      } catch (requestError) {
        if (requestId !== requestSequence.current) return;
        console.error("Erreur lors du chargement d’une question d’entraînement.", requestError);
        setError("Impossible de joindre le serveur. Vérifiez votre connexion.");
      } finally {
        if (requestId === requestSequence.current) {
          setLoading(false);
        }
      }
    },
    [attemptId, router]
  );

  useEffect(() => {
    let active = true;

    async function initialize() {
      setLoading(true);

      try {
        const response = await fetch(
          `/api/entrainements/${encodeURIComponent(attemptId)}`
        );
        const payload: unknown = await response.json().catch(() => null);

        if (!active) return;

        if (!response.ok) {
          setError(getApiError(payload, "Impossible de charger cette tentative."));
          return;
        }

        if (!isSessionResponse(payload)) {
          setError("Le serveur a répondu avec des données de tentative invalides.");
          return;
        }

        if (payload.completed) {
          router.replace(`/resultats/${encodeURIComponent(attemptId)}`);
          return;
        }

        if (
          !payload.attempt ||
          !payload.question ||
          !payload.questionIds ||
          !payload.answeredQuestionIds
        ) {
          setError("Les données de la tentative sont incomplètes.");
          return;
        }

        let orderedIds = payload.questionIds;
        let currentId: string | undefined;

        try {
          const storedOrder = localStorage.getItem(
            `prepaconcours:attempt-order:${attemptId}`
          );
          const storedCurrent = localStorage.getItem(
            `prepaconcours:attempt-current:${attemptId}`
          );
          const parsedOrder: unknown = storedOrder
            ? JSON.parse(storedOrder)
            : null;

          if (
            Array.isArray(parsedOrder) &&
            parsedOrder.every((id) => typeof id === "string") &&
            sameIds(parsedOrder, payload.questionIds)
          ) {
            orderedIds = parsedOrder;
          }

          currentId =
            storedCurrent && orderedIds.includes(storedCurrent)
              ? storedCurrent
              : orderedIds[0];
        } catch (storageError) {
          console.error("Impossible de restaurer la position de la tentative.", storageError);
          setStorageWarning(
            "La position de reprise n’a pas pu être restaurée. La tentative reste enregistrée."
          );
        }

        if (!active) return;
        setMode(payload.attempt.mode);
        setQuestionIds(orderedIds);
        setAnsweredIds(payload.answeredQuestionIds);

        if (currentId && currentId !== payload.question.id) {
          await loadQuestion(currentId, orderedIds);
        } else {
          setQuestion(payload.question);
          setSelectedIds(payload.question.selectedOptionIds);
          draftSelections.current.set(
            payload.question.id,
            payload.question.selectedOptionIds
          );
          setQuestionIndex(orderedIds.indexOf(payload.question.id));
          setLoading(false);
        }
      } catch (requestError) {
        if (!active) return;
        console.error("Erreur lors du chargement de la tentative.", requestError);
        setError("Impossible de joindre le serveur. Vérifiez votre connexion.");
        setLoading(false);
      }
    }

    void initialize();

    return () => {
      active = false;
      requestSequence.current += 1;
    };
  }, [attemptId, loadQuestion, router]);

  function toggleOption(optionId: string) {
    if (question?.answered && mode === "entrainement") return;

    if (question?.type === "single") {
      draftSelections.current.set(question.id, [optionId]);
      setSelectedIds([optionId]);
      return;
    }

    setSelectedIds((current) => {
      const next = current.includes(optionId)
        ? current.filter((id) => id !== optionId)
        : [...current, optionId];

      if (question) {
        draftSelections.current.set(question.id, next);
      }

      return next;
    });
  }

  async function saveAnswer() {
    if (
      !question ||
      saving ||
      (selectedIds.length === 0 &&
        !(mode === "examen_blanc" && question.answered))
    ) {
      setError(
        mode === "examen_blanc"
          ? "Choisissez une réponse ou effacez une réponse déjà enregistrée."
          : "Choisissez au moins une réponse avant de valider."
      );
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/entrainements/${encodeURIComponent(attemptId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "answer",
            questionId: question.id,
            optionIds: selectedIds,
          }),
        }
      );
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setError(getApiError(payload, "Impossible d’enregistrer votre réponse."));
        return;
      }

      if (mode === "entrainement") {
        const correction = getTrainingCorrection(payload);

        if (!correction) {
          setError("La réponse a été enregistrée, mais la correction est indisponible.");
          return;
        }

        const correctIds = correction.correctOptionIds;

        setQuestion((current) =>
          current
            ? {
                ...current,
                answered: true,
                selectedOptionIds: selectedIds,
                isCorrect: correction.isCorrect,
                correctOptionIds: correctIds,
                explication: correction.explanation,
                options: current.options.map((option) => ({
                  ...option,
                  estCorrecte: correctIds.includes(option.id),
                })),
              }
            : current
        );
        setAnsweredIds((current) =>
          current.includes(question.id) ? current : [...current, question.id]
        );
      } else {
        const answered = selectedIds.length > 0;
        setQuestion((current) =>
          current
            ? {
                ...current,
                answered,
                selectedOptionIds: selectedIds,
              }
            : current
        );
        draftSelections.current.set(question.id, selectedIds);
        setAnsweredIds((current) =>
          answered
            ? current.includes(question.id)
              ? current
              : [...current, question.id]
            : current.filter((id) => id !== question.id)
        );
      }
    } catch (requestError) {
      console.error("Erreur lors de l’enregistrement de la réponse.", requestError);
      setError("Impossible de joindre le serveur. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  async function finishAttempt() {
    if (!window.confirm("Terminer cette tentative et afficher le résultat ?")) {
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/entrainements/${encodeURIComponent(attemptId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "finish" }),
        }
      );
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setError(getApiError(payload, "Impossible de terminer cette tentative."));
        return;
      }

      try {
        localStorage.removeItem(`prepaconcours:attempt-order:${attemptId}`);
        localStorage.removeItem(`prepaconcours:attempt-current:${attemptId}`);
      } catch (storageError) {
        console.error("Impossible d’effacer la progression locale.", storageError);
      }

      router.push(`/resultats/${encodeURIComponent(attemptId)}`);
    } catch (requestError) {
      console.error("Erreur lors de la finalisation de la tentative.", requestError);
      setError("Impossible de joindre le serveur. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  function goToIndex(index: number) {
    const nextId = questionIds[index];

    if (nextId) {
      if (question && mode === "examen_blanc") {
        draftSelections.current.set(question.id, selectedIds);
      }

      setQuestionIndex(index);
      void loadQuestion(nextId, questionIds);
    }
  }

  const isExam = mode === "examen_blanc";
  const hasSavedChanges =
    question !== null &&
    selectedIds.length === question.selectedOptionIds.length &&
    selectedIds.every((id) => question.selectedOptionIds.includes(id));
  const canNavigateForward =
    isExam || (question?.answered ?? false);

  return (
    <div className="page-container training-session">
      <header className="training-session-header">
        <div>
          <Link className="question-back-link" href="/entrainements">
            ← Retour aux entraînements
          </Link>
          <h1 className="page-heading">
            {mode === "examen_blanc" ? "Examen blanc" : "Entraînement"}
          </h1>
        </div>
        {questionIds.length > 0 && (
          <p className="training-progress">
            Question {questionIndex + 1} / {questionIds.length}
          </p>
        )}
      </header>

      {storageWarning && (
        <p className="pdf-feedback pdf-feedback-error" role="status">
          {storageWarning}
        </p>
      )}
      {error && (
        <div className="pdf-feedback pdf-feedback-error" role="alert">
          <p>{error}</p>
          <Link className="question-back-link" href="/entrainements">
            Revenir aux entraînements pour reprendre ou abandonner
          </Link>
        </div>
      )}

      {loading ? (
        <p className="module-message" role="status">
          Chargement de la question…
        </p>
      ) : (
        question && (
          <section className="training-question-card" aria-labelledby="training-question-title">
            <div className="training-question-meta">
              <span>
                Question {questionIndex + 1} sur {questionIds.length}
              </span>
              <span>
                {answeredIds.length} réponse(s) enregistrée(s)
              </span>
            </div>
            <h2 className="training-question-title" id="training-question-title">
              {question.enonce}
            </h2>
            {question.type === "multiple" && (
              <p className="training-multiple-hint">Plusieurs réponses possibles.</p>
            )}

            <fieldset
              className="training-option-list"
              disabled={
                saving ||
                (question.answered && mode === "entrainement")
              }
            >
              <legend className="visually-hidden">Choisissez votre réponse</legend>
              {question.options.map((option) => {
                const checked = selectedIds.includes(option.id);
                const isCorrectOption = option.estCorrecte === true;
                const isWrongSelection =
                  question.answered &&
                  mode === "entrainement" &&
                  checked &&
                  !isCorrectOption;

                return (
                  <label
                    className={[
                      "training-option",
                      isCorrectOption ? "training-option-correct" : "",
                      isWrongSelection ? "training-option-wrong" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    key={option.id}
                  >
                    <input
                      type={question.type === "multiple" ? "checkbox" : "radio"}
                      name={`question-${question.id}`}
                      value={option.id}
                      checked={checked}
                      onChange={() => toggleOption(option.id)}
                    />
                    <span className="training-option-letter">{option.lettre}</span>
                    <span>{option.texte}</span>
                    {isCorrectOption && question.answered && mode === "entrainement" && (
                      <strong className="training-option-result">Bonne réponse</strong>
                    )}
                  </label>
                );
              })}
            </fieldset>

            {question.answered && mode === "entrainement" && (
              <div
                className={
                  question.isCorrect
                    ? "training-correction training-correction-correct"
                    : "training-correction training-correction-wrong"
                }
                role="status"
              >
                <strong>
                  {question.isCorrect ? "Réponse correcte" : "Réponse incorrecte"}
                </strong>
                {question.explication && (
                  <p>
                    <b>Explication :</b> {question.explication}
                  </p>
                )}
              </div>
            )}

            {isExam && (
              <>
                <p className="training-exam-notice">
                  La correction sera affichée uniquement après la fin de l’examen.
                </p>
                {question.answered && (
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => {
                      setSelectedIds([]);
                      draftSelections.current.set(question.id, []);
                    }}
                    disabled={saving || selectedIds.length === 0}
                  >
                    Effacer ma réponse
                  </button>
                )}
              </>
            )}

            <div className="training-session-actions">
              {isExam && questionIndex > 0 && (
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => goToIndex(questionIndex - 1)}
                  disabled={saving}
                >
                  Précédente
                </button>
              )}

              {(!question.answered || (isExam && !hasSavedChanges)) && (
                <button
                  className="primary-link training-action-primary"
                  type="button"
                  onClick={() => void saveAnswer()}
                  disabled={
                    saving ||
                    (selectedIds.length === 0 &&
                      !(isExam && question.answered))
                  }
                >
                  {saving
                    ? "Enregistrement…"
                    : question.answered
                      ? "Mettre à jour la réponse"
                      : "Valider la réponse"}
                </button>
              )}

              {isExam && questionIndex < questionIds.length - 1 && (
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => goToIndex(questionIndex + 1)}
                  disabled={saving}
                >
                  Question suivante
                </button>
              )}

              {isExam && questionIndex === questionIds.length - 1 && (
                <button
                  className="primary-link training-action-primary"
                  type="button"
                  onClick={() => void finishAttempt()}
                  disabled={saving || !hasSavedChanges}
                >
                  {saving ? "Finalisation…" : "Terminer l’examen blanc"}
                </button>
              )}

              {!isExam && question.answered && questionIndex < questionIds.length - 1 && (
                <button
                  className="primary-link training-action-primary"
                  type="button"
                  onClick={() => goToIndex(questionIndex + 1)}
                  disabled={saving || !canNavigateForward}
                >
                  Question suivante
                </button>
              )}

              {!isExam && question.answered && questionIndex === questionIds.length - 1 && (
                <button
                  className="primary-link training-action-primary"
                  type="button"
                  onClick={() => void finishAttempt()}
                  disabled={saving}
                >
                  {saving ? "Finalisation…" : "Terminer et voir le résultat"}
                </button>
              )}
            </div>
          </section>
        )
      )}
    </div>
  );
}
