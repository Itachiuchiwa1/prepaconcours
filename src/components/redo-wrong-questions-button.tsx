"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Props = { availableCount: number };

function getErrorMessage(value: unknown) {
  if (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
  ) {
    return value.error;
  }

  return "Impossible de démarrer la reprise des questions ratées.";
}

export default function RedoWrongQuestionsButton({ availableCount }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRedo() {
    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/entrainements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "entrainement",
          questionCount: "all",
          randomOrder: true,
          sourceIds: [],
          categoryIds: [],
          wrongOnly: true,
        }),
      });
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setError(getErrorMessage(payload));
        return;
      }

      if (
        typeof payload !== "object" ||
        payload === null ||
        !("attemptId" in payload) ||
        typeof payload.attemptId !== "string" ||
        !("questionIds" in payload) ||
        !Array.isArray(payload.questionIds) ||
        !payload.questionIds.every((id) => typeof id === "string") ||
        payload.questionIds.length === 0
      ) {
        setError("Le serveur n’a pas retourné une tentative valide.");
        return;
      }

      try {
        localStorage.setItem(
          `prepaconcours:attempt-order:${payload.attemptId}`,
          JSON.stringify(payload.questionIds)
        );
        localStorage.setItem(
          `prepaconcours:attempt-current:${payload.attemptId}`,
          payload.questionIds[0]
        );
      } catch (storageError) {
        console.error(
          "Impossible de mémoriser l’ordre des questions à revoir.",
          storageError
        );
      }

      router.push(`/entrainements/${encodeURIComponent(payload.attemptId)}`);
    } catch (requestError) {
      console.error("Erreur lors du lancement des questions à revoir.", requestError);
      setError("Impossible de joindre le serveur. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="results-redo-control">
      <button
        className="primary-link results-redo-button"
        type="button"
        onClick={() => void handleRedo()}
        disabled={busy || availableCount === 0}
      >
        {busy
          ? "Préparation…"
          : `Refaire les questions ratées (${availableCount})`}
      </button>
      {availableCount === 0 && (
        <p className="results-muted">
          Aucune question ratée récente n’est encore disponible au statut vérifié ou corrigé.
        </p>
      )}
      {error && (
        <p className="pdf-feedback pdf-feedback-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
