"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import {
  MAX_QUESTION_IMPORT_BYTES,
  validateQuestionImport,
} from "@/lib/question-import-validation";

export type SourceChoice = {
  id: string | number;
  titre: string;
  nom_fichier: string | null;
};

type ImportSummary = {
  importedCount: number;
  ignoredCount: number;
  categoriesCreated: string[];
};

type QuestionImporterProps = {
  sources: SourceChoice[];
  initialError: string | null;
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

function getImportSummary(payload: unknown): ImportSummary | null {
  if (typeof payload !== "object" || payload === null || !("summary" in payload)) {
    return null;
  }

  const summary = payload.summary;

  if (
    typeof summary !== "object" ||
    summary === null ||
    !("importedCount" in summary) ||
    typeof summary.importedCount !== "number" ||
    !("ignoredCount" in summary) ||
    typeof summary.ignoredCount !== "number" ||
    !("categoriesCreated" in summary) ||
    !Array.isArray(summary.categoriesCreated) ||
    !summary.categoriesCreated.every((category) => typeof category === "string")
  ) {
    return null;
  }

  return {
    importedCount: summary.importedCount,
    ignoredCount: summary.ignoredCount,
    categoriesCreated: summary.categoriesCreated,
  };
}

export default function QuestionImporter({
  sources,
  initialError,
}: QuestionImporterProps) {
  const router = useRouter();
  const [jsonText, setJsonText] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [sourceMode, setSourceMode] = useState<"existing" | "new">(
    sources.length > 0 ? "existing" : "new"
  );
  const [selectedSourceId, setSelectedSourceId] = useState(
    sources[0] ? String(sources[0].id) : ""
  );
  const [importError, setImportError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  const validation = useMemo(
    () => (jsonText.trim() ? validateQuestionImport(jsonText) : null),
    [jsonText]
  );
  const importedDocument =
    validation?.success === true ? validation.data : null;

  const categoryCounts = useMemo(() => {
    if (!importedDocument) {
      return [];
    }

    const counts = new Map<string, number>();

    for (const question of importedDocument.questions) {
      counts.set(question.categorie, (counts.get(question.categorie) ?? 0) + 1);
    }

    return [...counts.entries()].sort(([first], [second]) =>
      first.localeCompare(second, "fr")
    );
  }, [importedDocument]);

  function handleJsonChange(event: ChangeEvent<HTMLTextAreaElement>) {
    setJsonText(event.target.value);
    setFileError(null);
    setImportError(null);
    setSummary(null);
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setFileError(null);
    setImportError(null);
    setSummary(null);

    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    if (!file.name.toLowerCase().endsWith(".json")) {
      setFileError("Sélectionnez un fichier avec l’extension .json.");
      event.target.value = "";
      return;
    }

    if (file.size > MAX_QUESTION_IMPORT_BYTES) {
      setFileError("Le fichier JSON dépasse la taille maximale de 1 Mo.");
      event.target.value = "";
      return;
    }

    try {
      setJsonText(await file.text());
    } catch (error) {
      console.error("Impossible de lire le fichier JSON sélectionné.", error);
      setFileError("Impossible de lire ce fichier. Essayez de le sélectionner à nouveau.");
    }
  }

  async function handleImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setImportError(null);
    setSummary(null);

    if (!importedDocument) {
      setImportError(
        validation && !validation.success
          ? validation.error
          : "Ajoutez un document JSON valide avant de lancer l’import."
      );
      return;
    }

    if (sourceMode === "existing" && !selectedSourceId) {
      setImportError("Sélectionnez une source existante ou créez-en une nouvelle.");
      return;
    }

    setIsImporting(true);

    try {
      const response = await fetch("/api/questions/import", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Import-Source-Mode": sourceMode,
          ...(sourceMode === "existing"
            ? { "X-Import-Source-Id": selectedSourceId }
            : {}),
        },
        body: jsonText,
      });
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setImportError(
          getApiError(payload, "L’import a échoué. Vérifiez le document et réessayez.")
        );
        return;
      }

      const importSummary = getImportSummary(payload);

      if (!importSummary) {
        setImportError("Le serveur a répondu avec un compte rendu invalide.");
        return;
      }

      setSummary(importSummary);
      router.refresh();
    } catch (error) {
      console.error("Erreur lors de l’import des questions.", error);
      setImportError("Impossible de joindre le serveur. Réessayez.");
    } finally {
      setIsImporting(false);
    }
  }

  const isValid = importedDocument !== null;

  return (
    <div className="page-container question-importer">
      <header className="question-page-header">
        <h1 className="page-heading">Bibliothèque de questions</h1>
        <p className="page-description">
          Importez des questions depuis un fichier JSON ou en collant son contenu.
          Vérifiez l’aperçu avant tout enregistrement.
        </p>
      </header>

      <section className="question-import-card" aria-labelledby="question-import-title">
        <h2 className="pdf-section-title" id="question-import-title">
          Importer des questions JSON
        </h2>

        <form className="question-import-form" onSubmit={handleImport}>
          <label className="form-field">
            <span>Fichier JSON</span>
            <input
              accept=".json,application/json"
              type="file"
              onChange={handleFileChange}
              disabled={isImporting}
            />
            <span className="pdf-form-hint">
              Fichier .json uniquement, {MAX_QUESTION_IMPORT_BYTES / 1024 / 1024} Mo
              maximum.
            </span>
          </label>

          <label className="form-field">
            <span>Ou collez le contenu JSON</span>
            <textarea
              className="question-json-input"
              value={jsonText}
              onChange={handleJsonChange}
              rows={12}
              spellCheck={false}
              disabled={isImporting}
              aria-invalid={Boolean(validation && !validation.success)}
            />
          </label>

          {fileError && (
            <p className="pdf-feedback pdf-feedback-error" role="alert">
              {fileError}
            </p>
          )}

          {validation && !validation.success && (
            <p className="pdf-feedback pdf-feedback-error" role="alert">
              {validation.error}
            </p>
          )}

          <fieldset className="question-source-choice">
            <legend>Source des questions</legend>
            <label className="question-radio-option">
              <input
                type="radio"
                name="source-mode"
                value="existing"
                checked={sourceMode === "existing"}
                onChange={() => setSourceMode("existing")}
                disabled={isImporting || sources.length === 0}
              />
              Utiliser une source existante
            </label>
            {sourceMode === "existing" && (
              <label className="form-field">
                <span>Source</span>
                <select
                  value={selectedSourceId}
                  onChange={(event) => setSelectedSourceId(event.target.value)}
                  disabled={isImporting || sources.length === 0}
                  required
                >
                  <option value="">Choisir une source</option>
                  {sources.map((source) => (
                    <option key={source.id} value={String(source.id)}>
                      {source.titre} — {source.nom_fichier ?? "sans nom de fichier"}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="question-radio-option">
              <input
                type="radio"
                name="source-mode"
                value="new"
                checked={sourceMode === "new"}
                onChange={() => setSourceMode("new")}
                disabled={isImporting}
              />
              Créer une source avec le titre et le fichier du JSON
            </label>
          </fieldset>

          {initialError && (
            <p className="pdf-feedback pdf-feedback-error" role="status">
              {initialError} Vous pouvez tout de même créer une nouvelle source.
            </p>
          )}

          {importError && (
            <p className="pdf-feedback pdf-feedback-error" role="alert">
              {importError}
            </p>
          )}

          {summary && (
            <div className="pdf-feedback pdf-feedback-success" role="status">
              <p>
                Import terminé : {summary.importedCount} question(s) importée(s),{" "}
                {summary.ignoredCount} question(s) ignorée(s) (doublons),{" "}
                {summary.categoriesCreated.length} catégorie(s) créée(s).
              </p>
              {summary.categoriesCreated.length > 0 && (
                <p>
                  Catégories créées : {summary.categoriesCreated.join(", ")}.
                </p>
              )}
            </div>
          )}

          <button
            className="primary-link question-import-submit"
            type="submit"
            disabled={isImporting || !isValid}
          >
            {isImporting ? "Import en cours…" : "Importer"}
          </button>
        </form>
      </section>

      {importedDocument && (
        <section
          className="question-preview-card"
          aria-labelledby="question-preview-title"
        >
          <div className="question-preview-header">
            <div>
              <h2 className="pdf-section-title" id="question-preview-title">
                Aperçu avant enregistrement
              </h2>
              <p className="pdf-form-hint">
                Source JSON : {importedDocument.source.titre} (
                {importedDocument.source.nom_fichier})
              </p>
            </div>
            <p className="question-count">
              {importedDocument.questions.length} question(s)
            </p>
          </div>

          <div className="question-category-summary">
            <h3>Répartition par catégorie</h3>
            <ul>
              {categoryCounts.map(([category, count]) => (
                <li key={category}>
                  <span>{category}</span>
                  <span>{count}</span>
                </li>
              ))}
            </ul>
          </div>

          <ol className="question-preview-list">
            {importedDocument.questions.map((question) => (
              <li className="question-preview-item" key={question.numero}>
                <div className="question-preview-meta">
                  <span>{question.categorie}</span>
                  <span>
                    {question.type === "single"
                      ? "Une seule réponse"
                      : "Plusieurs réponses"}
                  </span>
                </div>
                <h3>
                  {question.numero}. {question.enonce}
                </h3>
                <ul className="question-option-list">
                  {question.options.map((option) => {
                    const isCorrect = question.correctes.includes(option.lettre);

                    return (
                      <li
                        className={
                          isCorrect
                            ? "question-option question-option-correct"
                            : "question-option"
                        }
                        key={`${question.numero}-${option.lettre}`}
                      >
                        <strong>{option.lettre}.</strong> {option.texte}
                        {isCorrect && (
                          <span className="question-correct-label">
                            Bonne réponse
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {question.explication && (
                  <p className="question-explanation">
                    Explication : {question.explication}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      <p className="sr-only" aria-live="polite">
        {isImporting ? "Import des questions en cours." : ""}
      </p>
    </div>
  );
}
