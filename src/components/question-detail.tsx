"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  QUESTION_STATUS_LABELS,
  type QuestionStatus,
  type ReviewDatabaseId,
} from "@/lib/question-review";

export type DetailOption = {
  id: ReviewDatabaseId;
  lettre: string;
  texte: string;
  est_correcte: boolean;
};

export type DetailCategory = {
  id: ReviewDatabaseId;
  nom: string;
};

export type QuestionDetailRecord = {
  id: ReviewDatabaseId;
  numero_source: number;
  enonce: string;
  type: "single" | "multiple";
  explication: string | null;
  statut: QuestionStatus;
  categorie_id: ReviewDatabaseId | null;
  categorie: string;
  source_id: ReviewDatabaseId | null;
  source: string;
  options: DetailOption[];
  categories: DetailCategory[];
  nextId: ReviewDatabaseId | null;
  navigationError: string | null;
  loadError: string | null;
};

type EditableOption = DetailOption;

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

function getNextId(payload: unknown): ReviewDatabaseId | null | undefined {
  if (typeof payload !== "object" || payload === null || !("nextId" in payload)) {
    return undefined;
  }

  const nextId = payload.nextId;

  return nextId === null ||
    typeof nextId === "string" ||
    typeof nextId === "number"
    ? nextId
    : undefined;
}

export default function QuestionDetail({
  question,
}: {
  question: QuestionDetailRecord;
}) {
  const router = useRouter();
  const [isEditing, setIsEditing] = useState(false);
  const [enonce, setEnonce] = useState(question.enonce);
  const [categoryId, setCategoryId] = useState(
    question.categorie_id === null ? "" : String(question.categorie_id)
  );
  const [explication, setExplication] = useState(question.explication ?? "");
  const [options, setOptions] = useState<EditableOption[]>(question.options);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const correctCount = options.filter((option) => option.est_correcte).length;
  const hasValidAnswerCount =
    question.type === "single" ? correctCount === 1 : correctCount >= 2;
  const canSave =
    enonce.trim().length > 0 &&
    categoryId.length > 0 &&
    options.every((option) => option.texte.trim().length > 0) &&
    hasValidAnswerCount;

  function navigateToNext(nextId: ReviewDatabaseId | null) {
    if (nextId !== null) {
      router.push(`/questions/${encodeURIComponent(String(nextId))}`);
      return;
    }

    router.push("/questions?statut=a_verifier#verification");
  }

  async function submitAction(
    action: "validate" | "reject" | "reopen" | "correct",
    correction?: {
      enonce: string;
      categoryId: string;
      explication: string | null;
      options: Array<{
        id: ReviewDatabaseId;
        texte: string;
        est_correcte: boolean;
      }>;
    }
  ) {
    setError(null);
    setIsSaving(true);

    try {
      const response = await fetch(
        `/api/questions/${encodeURIComponent(String(question.id))}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ...correction }),
        }
      );
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setError(
          getApiError(payload, "L’action a échoué. Vérifiez vos modifications et réessayez.")
        );
        return;
      }

      const nextId = getNextId(payload);

      if (nextId === undefined) {
        setError("L’action a réussi, mais la question suivante n’a pas été indiquée.");
        return;
      }

      if (
        typeof payload === "object" &&
        payload !== null &&
        "navigationError" in payload &&
        typeof payload.navigationError === "string"
      ) {
        setError(payload.navigationError);
        router.refresh();
        return;
      }

      navigateToNext(nextId);
    } catch (requestError) {
      console.error("Erreur lors de la mise à jour de la question.", requestError);
      setError("Impossible de joindre le serveur. Réessayez.");
    } finally {
      setIsSaving(false);
    }
  }

  function handleReject() {
    if (
      window.confirm(
        `Rejeter la question ${question.numero_source} ? Vous pourrez la remettre à vérifier plus tard.`
      )
    ) {
      void submitAction("reject");
    }
  }

  function handleCorrect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canSave) {
      setError(
        question.type === "single"
          ? "Saisissez un énoncé, des options non vides et exactement une bonne réponse."
          : "Saisissez un énoncé, des options non vides et au moins deux bonnes réponses."
      );
      return;
    }

    void submitAction("correct", {
      enonce: enonce.trim(),
      categoryId,
      explication: explication.trim() || null,
      options: options.map((option) => ({
        id: option.id,
        texte: option.texte.trim(),
        est_correcte: option.est_correcte,
      })),
    });
  }

  function updateOption(
    id: ReviewDatabaseId,
    update: Partial<Pick<EditableOption, "texte" | "est_correcte">>
  ) {
    setOptions((current) =>
      current.map((option) => {
        if (String(option.id) === String(id)) {
          return { ...option, ...update };
        }

        if (
          update.est_correcte === true &&
          question.type === "single"
        ) {
          return { ...option, est_correcte: false };
        }

        return option;
      })
    );
  }

  function cancelEdit() {
    setEnonce(question.enonce);
    setCategoryId(
      question.categorie_id === null ? "" : String(question.categorie_id)
    );
    setExplication(question.explication ?? "");
    setOptions(question.options);
    setError(null);
    setIsEditing(false);
  }

  return (
    <div className="page-container question-detail-page">
      <header className="question-detail-header">
        <div>
          <Link className="question-back-link" href="/questions#verification">
            ← Retour à la bibliothèque
          </Link>
          <p className="question-detail-kicker">
            {question.source} · Question {question.numero_source}
          </p>
          <h1 className="page-heading">Vérification de la question</h1>
        </div>
        <span className={`question-status-badge status-${question.statut}`}>
          {QUESTION_STATUS_LABELS[question.statut]}
        </span>
      </header>

      {question.loadError && (
        <p className="pdf-feedback pdf-feedback-error" role="alert">
          {question.loadError}
        </p>
      )}
      {question.navigationError && (
        <p className="pdf-feedback pdf-feedback-error" role="status">
          {question.navigationError}
        </p>
      )}
      {error && (
        <p className="pdf-feedback pdf-feedback-error" role="alert">
          {error}
        </p>
      )}

      <section className="question-detail-card">
        <div className="question-detail-meta">
          <p>
            <strong>Catégorie :</strong> {question.categorie}
          </p>
          <p>
            <strong>Source :</strong> {question.source}
          </p>
          <p>
            <strong>Type :</strong>{" "}
            {question.type === "single"
              ? "Une seule bonne réponse"
              : "Plusieurs bonnes réponses"}
          </p>
        </div>

        {question.explication?.trim() && (
          <aside className="question-review-flag" aria-label="Signalement à vérifier">
            <strong>Signalement à vérifier</strong>
            <p>{question.explication}</p>
          </aside>
        )}

        {!isEditing ? (
          <>
            <h2 className="question-detail-enonce">{question.enonce}</h2>
            <ul className="question-option-list question-detail-options">
              {question.options.map((option) => (
                <li
                  className={
                    option.est_correcte
                      ? "question-option question-option-correct"
                      : "question-option"
                  }
                  key={option.id}
                >
                  <strong>{option.lettre}.</strong> {option.texte}
                  {option.est_correcte && (
                    <span className="question-correct-label">
                      Bonne réponse
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <form className="question-edit-form" onSubmit={handleCorrect}>
            <label className="form-field">
              <span>Énoncé</span>
              <textarea
                className="question-edit-textarea"
                value={enonce}
                onChange={(event) => setEnonce(event.target.value)}
                rows={4}
                disabled={isSaving}
                required
              />
            </label>

            <label className="form-field">
              <span>Catégorie</span>
              <select
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
                disabled={isSaving}
                required
              >
                <option value="">Choisir une catégorie</option>
                {question.categories.map((category) => (
                  <option key={category.id} value={String(category.id)}>
                    {category.nom}
                  </option>
                ))}
              </select>
            </label>

            <fieldset className="question-edit-options">
              <legend>
                Options existantes — {question.type === "single"
                  ? "choisissez une bonne réponse"
                  : "choisissez au moins deux bonnes réponses"}
              </legend>
              {options.map((option) => (
                <div className="question-edit-option" key={option.id}>
                  <label className="form-field">
                    <span>Option {option.lettre}</span>
                    <input
                      type="text"
                      value={option.texte}
                      onChange={(event) =>
                        updateOption(option.id, { texte: event.target.value })
                      }
                      disabled={isSaving}
                      required
                    />
                  </label>
                  <label className="question-correct-toggle">
                    <input
                      type="checkbox"
                      checked={option.est_correcte}
                      onChange={(event) =>
                        updateOption(option.id, {
                          est_correcte: event.target.checked,
                        })
                      }
                      disabled={isSaving}
                    />
                    Bonne réponse
                  </label>
                </div>
              ))}
            </fieldset>

            <label className="form-field">
              <span>Explication / signalement</span>
              <textarea
                className="question-edit-textarea"
                value={explication}
                onChange={(event) => setExplication(event.target.value)}
                rows={4}
                disabled={isSaving}
              />
            </label>

            <div className="question-edit-actions">
              <button
                className="primary-link question-action-button"
                type="submit"
                disabled={isSaving || !canSave}
              >
                {isSaving ? "Enregistrement…" : "Enregistrer la correction"}
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={cancelEdit}
                disabled={isSaving}
              >
                Annuler
              </button>
            </div>
          </form>
        )}
      </section>

      <div className="question-review-actions">
        {!isEditing && (
          <button
            className="secondary-button"
            type="button"
            onClick={() => {
              setError(null);
              setIsEditing(true);
            }}
            disabled={isSaving || Boolean(question.loadError)}
          >
            Corriger
          </button>
        )}
        <button
          className="primary-link question-action-button"
          type="button"
          onClick={() => void submitAction("validate")}
          disabled={
            isSaving ||
            isEditing ||
            Boolean(question.loadError) ||
            question.statut === "verifie"
          }
        >
          Valider
        </button>
        <button
          className="danger-button"
          type="button"
          onClick={handleReject}
          disabled={
            isSaving ||
            isEditing ||
            Boolean(question.loadError) ||
            question.statut === "rejete"
          }
        >
          Rejeter
        </button>
        <button
          className="secondary-button"
          type="button"
          onClick={() => void submitAction("reopen")}
          disabled={
            isSaving ||
            isEditing ||
            Boolean(question.loadError) ||
            question.statut === "a_verifier"
          }
        >
          Remettre à vérifier
        </button>
        <button
          className="secondary-button"
          type="button"
          onClick={() => navigateToNext(question.nextId)}
          disabled={isSaving || isEditing}
        >
          Suivante
        </button>
      </div>

      <p className="sr-only" aria-live="polite">
        {isSaving ? "Mise à jour de la question en cours." : ""}
      </p>
    </div>
  );
}
