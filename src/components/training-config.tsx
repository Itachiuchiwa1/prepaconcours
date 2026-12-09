"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

export type TrainingCategoryChoice = {
  id: string | number;
  nom: string;
};

export type TrainingSourceChoice = {
  id: string | number;
  titre: string;
  nom_fichier: string | null;
};

export type TrainingResumeChoice = {
  id: string;
  mode: string;
  debut: string;
  total: number;
};

type TrainingConfigProps = {
  categories: TrainingCategoryChoice[];
  sources: TrainingSourceChoice[];
  activeAttempts: TrainingResumeChoice[];
  initialAvailableCount: number;
  initialError: string | null;
};

type StartResponse = {
  attemptId: string;
  questionIds: string[];
};

function getApiError(payload: unknown, fallback: string) {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof payload.error === "string"
  ) {
    return payload.error;
  }

  return fallback;
}

function getStartResponse(payload: unknown): StartResponse | null {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("attemptId" in payload) ||
    typeof payload.attemptId !== "string" ||
    !("questionIds" in payload) ||
    !Array.isArray(payload.questionIds) ||
    !payload.questionIds.every((id) => typeof id === "string")
  ) {
    return null;
  }

  return { attemptId: payload.attemptId, questionIds: payload.questionIds };
}

function modeLabel(mode: string) {
  if (mode === "entrainement") return "Entraînement";
  if (mode === "examen_blanc") return "Examen blanc";
  return "Mode inconnu";
}

function formatDate(value: string) {
  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "date inconnue"
    : new Intl.DateTimeFormat("fr-FR", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

function toggleId(current: string[], id: string) {
  return current.includes(id)
    ? current.filter((value) => value !== id)
    : [...current, id];
}

export default function TrainingConfig({
  categories,
  sources,
  activeAttempts,
  initialAvailableCount,
  initialError,
}: TrainingConfigProps) {
  const router = useRouter();
  const [mode, setMode] = useState<"entrainement" | "examen_blanc">(
    "entrainement"
  );
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [questionCount, setQuestionCount] = useState("10");
  const [randomOrder, setRandomOrder] = useState(true);
  const [availableCount, setAvailableCount] = useState(initialAvailableCount);
  const [countError, setCountError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [isCounting, setIsCounting] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [busyAttemptId, setBusyAttemptId] = useState<string | null>(null);

  const hasFilters = sourceIds.length > 0 || categoryIds.length > 0;
  const displayedCount = hasFilters ? availableCount : initialAvailableCount;
  const displayedCountError = hasFilters ? countError : null;
  const displayedIsCounting = hasFilters && isCounting;
  const tooFewQuestions =
    questionCount !== "all" && displayedCount < Number(questionCount);
  const canStart =
    !initialError &&
    !displayedCountError &&
    !displayedIsCounting &&
    !isStarting &&
    displayedCount > 0 &&
    !tooFewQuestions;

  function toggleSource(id: string) {
    setIsCounting(true);
    setCountError(null);
    setActionError(null);
    setSourceIds((current) => toggleId(current, id));
  }

  function toggleCategory(id: string) {
    setIsCounting(true);
    setCountError(null);
    setActionError(null);
    setCategoryIds((current) => toggleId(current, id));
  }

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();

    for (const id of sourceIds) params.append("source", id);
    for (const id of categoryIds) params.append("categorie", id);

    const query = params.toString();

    if (!query) {
      return () => controller.abort();
    }

    const timer = window.setTimeout(async () => {
      setIsCounting(true);
      setCountError(null);

      try {
        const response = await fetch(
          `/api/entrainements${query ? `?${query}` : ""}`,
          { signal: controller.signal }
        );
        const payload: unknown = await response.json().catch(() => null);

        if (!response.ok) {
          setCountError(
            getApiError(payload, "Impossible de compter les questions disponibles.")
          );
          return;
        }

        if (
          typeof payload !== "object" ||
          payload === null ||
          !("count" in payload) ||
          typeof payload.count !== "number"
        ) {
          setCountError("Le serveur a répondu avec un nombre de questions invalide.");
          return;
        }

        setAvailableCount(payload.count);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }

        console.error("Impossible de compter les questions filtrées.", error);
        setCountError("Impossible de joindre le serveur pour compter les questions.");
      } finally {
        if (!controller.signal.aborted) {
          setIsCounting(false);
        }
      }
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sourceIds, categoryIds]);

  async function handleStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setActionError(null);
    setStorageWarning(null);

    if (displayedCount === 0) {
      setActionError(
        "Aucune question vérifiée disponible : validez d'abord des questions dans la Bibliothèque."
      );
      return;
    }

    if (tooFewQuestions) {
      setActionError(
        `Vous avez choisi ${questionCount} questions, mais seules ${displayedCount} sont disponibles avec ces filtres.`
      );
      return;
    }

    setIsStarting(true);

    try {
      const response = await fetch("/api/entrainements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          sourceIds,
          categoryIds,
          questionCount,
          randomOrder,
        }),
      });
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setActionError(
          getApiError(payload, "Impossible de démarrer cet entraînement.")
        );
        return;
      }

      const result = getStartResponse(payload);

      if (!result) {
        setActionError("Le serveur n’a pas retourné la tentative créée.");
        return;
      }

      try {
        localStorage.setItem(
          `prepaconcours:attempt-order:${result.attemptId}`,
          JSON.stringify(result.questionIds)
        );

        if (result.questionIds[0]) {
          localStorage.setItem(
            `prepaconcours:attempt-current:${result.attemptId}`,
            result.questionIds[0]
          );
        }
      } catch (error) {
        console.error("Impossible de mémoriser l’ordre des questions.", error);
        setStorageWarning(
          "L’ordre de présentation ne pourra pas être mémorisé sur cet appareil."
        );
      }

      router.push(`/entrainements/${encodeURIComponent(result.attemptId)}`);
    } catch (error) {
      console.error("Erreur lors du démarrage de l’entraînement.", error);
      setActionError("Impossible de joindre le serveur. Réessayez.");
    } finally {
      setIsStarting(false);
    }
  }

  async function handleAbandon(attempt: TrainingResumeChoice) {
    if (
      !window.confirm(
        `Abandonner la tentative « ${modeLabel(attempt.mode)} » du ${formatDate(attempt.debut)} ? Ses réponses seront supprimées.`
      )
    ) {
      return;
    }

    setBusyAttemptId(attempt.id);
    setActionError(null);

    try {
      const response = await fetch(
        `/api/entrainements/${encodeURIComponent(attempt.id)}`,
        { method: "DELETE" }
      );
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setActionError(
          getApiError(payload, "Impossible d’abandonner cette tentative.")
        );
        return;
      }

      try {
        localStorage.removeItem(`prepaconcours:attempt-order:${attempt.id}`);
        localStorage.removeItem(`prepaconcours:attempt-current:${attempt.id}`);
      } catch (error) {
        console.error("Impossible d’effacer l’ordre mémorisé de la tentative.", error);
      }

      router.refresh();
    } catch (error) {
      console.error("Erreur lors de l’abandon de la tentative.", error);
      setActionError("Impossible de joindre le serveur. Réessayez.");
    } finally {
      setBusyAttemptId(null);
    }
  }

  return (
    <div className="page-container training-config">
      <header className="question-page-header">
        <h1 className="page-heading">Entraînements</h1>
        <p className="page-description">
          Configurez une séance à partir des questions vérifiées de votre bibliothèque.
        </p>
      </header>

      {initialError && (
        <p className="pdf-feedback pdf-feedback-error" role="alert">
          {initialError}
        </p>
      )}

      {activeAttempts.length > 0 && (
        <section className="training-resume-card" aria-labelledby="training-resume-title">
          <h2 className="pdf-section-title" id="training-resume-title">
            Tentatives en cours
          </h2>
          <ul className="training-resume-list">
            {activeAttempts.map((attempt) => (
              <li key={attempt.id}>
                <div>
                  <strong>{modeLabel(attempt.mode)}</strong>
                  <span>
                    Démarrée le {formatDate(attempt.debut)} · {attempt.total} question(s)
                  </span>
                </div>
                <div className="training-resume-actions">
                  <Link
                    className="primary-link"
                    href={`/entrainements/${encodeURIComponent(attempt.id)}`}
                  >
                    Reprendre
                  </Link>
                  <button
                    className="danger-button"
                    type="button"
                    onClick={() => void handleAbandon(attempt)}
                    disabled={busyAttemptId !== null}
                  >
                    {busyAttemptId === attempt.id
                      ? "Abandon…"
                      : "Abandonner"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="training-setup-card" aria-labelledby="training-setup-title">
        <h2 className="pdf-section-title" id="training-setup-title">
          Configurer une séance
        </h2>

        <form className="training-setup-form" onSubmit={handleStart}>
          <fieldset className="training-mode-choice">
            <legend>Mode</legend>
            <label>
              <input
                type="radio"
                name="mode"
                value="entrainement"
                checked={mode === "entrainement"}
                onChange={() => setMode("entrainement")}
                disabled={isStarting}
              />
              <span>
                <strong>Entraînement</strong>
                <small>Correction immédiate après chaque question.</small>
              </span>
            </label>
            <label>
              <input
                type="radio"
                name="mode"
                value="examen_blanc"
                checked={mode === "examen_blanc"}
                onChange={() => setMode("examen_blanc")}
                disabled={isStarting}
              />
              <span>
                <strong>Examen blanc</strong>
                <small>Aucune correction avant la fin de la tentative.</small>
              </span>
            </label>
          </fieldset>

          <div className="training-filter-grid">
            <fieldset className="training-filter-group">
              <legend>Sources — toutes si rien n’est sélectionné</legend>
              {sources.length === 0 ? (
                <p className="training-filter-empty">Aucune source disponible.</p>
              ) : (
                <div className="training-checkbox-list">
                  {sources.map((source) => {
                    const id = String(source.id);

                    return (
                      <label key={id}>
                        <input
                          type="checkbox"
                          checked={sourceIds.includes(id)}
                          onChange={() => toggleSource(id)}
                          disabled={isStarting}
                        />
                        <span>
                          {source.titre}
                          {source.nom_fichier ? ` — ${source.nom_fichier}` : ""}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>

            <fieldset className="training-filter-group">
              <legend>Catégories — toutes si rien n’est sélectionné</legend>
              {categories.length === 0 ? (
                <p className="training-filter-empty">Aucune catégorie disponible.</p>
              ) : (
                <div className="training-checkbox-list">
                  {categories.map((category) => {
                    const id = String(category.id);

                    return (
                      <label key={id}>
                        <input
                          type="checkbox"
                          checked={categoryIds.includes(id)}
                          onChange={() => toggleCategory(id)}
                          disabled={isStarting}
                        />
                        <span>{category.nom}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>
          </div>

          <div className="training-quantity-row">
            <label className="form-field">
              <span>Nombre de questions</span>
              <select
                value={questionCount}
                onChange={(event) => setQuestionCount(event.target.value)}
                disabled={isStarting}
              >
                {["10", "20", "30", "45"].map((count) => (
                  <option
                    key={count}
                    value={count}
                    disabled={displayedCount < Number(count)}
                  >
                    {count} questions
                  </option>
                ))}
                <option value="all">Toutes ({displayedCount})</option>
              </select>
            </label>
            <label className="training-random-toggle">
              <input
                type="checkbox"
                checked={randomOrder}
                onChange={(event) => setRandomOrder(event.target.checked)}
                disabled={isStarting}
              />
              Ordre aléatoire
            </label>
          </div>

          <p className="training-available-count" aria-live="polite">
            {displayedIsCounting
              ? "Comptage des questions disponibles…"
              : `${displayedCount} question(s) disponible(s) selon vos filtres.`}
          </p>

          {displayedCount === 0 && !displayedIsCounting && (
            <p className="pdf-feedback pdf-feedback-error" role="status">
              Aucune question vérifiée disponible : validez d&apos;abord des questions dans la Bibliothèque.
            </p>
          )}

          {tooFewQuestions && (
            <p className="pdf-feedback pdf-feedback-error" role="status">
              Le nombre choisi dépasse le nombre de questions disponibles. Choisissez un nombre inférieur ou « Toutes ».
            </p>
          )}

          {displayedCountError && (
            <p className="pdf-feedback pdf-feedback-error" role="alert">
              {displayedCountError}
            </p>
          )}

          {actionError && (
            <p className="pdf-feedback pdf-feedback-error" role="alert">
              {actionError}
            </p>
          )}

          {storageWarning && (
            <p className="pdf-feedback pdf-feedback-error" role="status">
              {storageWarning}
            </p>
          )}

          <button
            className="primary-link training-start-button"
            type="submit"
            disabled={!canStart}
          >
            {isStarting ? "Préparation…" : "Lancer la séance"}
          </button>
        </form>
      </section>
    </div>
  );
}
