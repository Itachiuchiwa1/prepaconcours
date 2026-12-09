"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import {
  MAX_PDF_SIZE_BYTES,
  validatePdfUpload,
} from "@/lib/pdf-validation";

export type PdfRecord = {
  id: string | number;
  titre: string;
  nom_fichier: string;
  created_at: string;
};

type PdfManagerProps = {
  initialPdfs: PdfRecord[];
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

function formatDate(date: string) {
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(date));
}

export default function PdfManager({
  initialPdfs,
  initialError,
}: PdfManagerProps) {
  const router = useRouter();
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | number | null>(null);
  const [isRefreshing, startRefresh] = useTransition();

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUploadError(null);
    setUploadSuccess(null);

    const form = event.currentTarget;
    const formData = new FormData(form);
    const title = String(formData.get("titre") ?? "");
    const fileEntry = formData.get("fichier");
    const file = fileEntry instanceof File ? fileEntry : null;
    const validationError = validatePdfUpload(title, file);

    if (validationError) {
      setUploadError(validationError);
      return;
    }

    setIsUploading(true);

    try {
      const response = await fetch("/api/pdfs", {
        method: "POST",
        body: formData,
      });
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setUploadError(
          getApiError(payload, "L’envoi du PDF a échoué. Réessayez.")
        );
        return;
      }

      form.reset();
      setUploadSuccess("PDF ajouté avec succès.");
      router.refresh();
    } catch (error) {
      console.error("Erreur lors de l’envoi du PDF.", error);
      setUploadError("Impossible de joindre le serveur. Réessayez.");
    } finally {
      setIsUploading(false);
    }
  }

  async function handleDelete(pdf: PdfRecord) {
    if (!window.confirm(`Supprimer « ${pdf.titre} » et son fichier PDF ?`)) {
      return;
    }

    setDeletingId(pdf.id);
    setActionError(null);

    try {
      const response = await fetch(
        `/api/pdfs/${encodeURIComponent(pdf.id)}`,
        { method: "DELETE" }
      );
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setActionError(
          getApiError(payload, "La suppression du PDF a échoué. Réessayez.")
        );
        return;
      }

      router.refresh();
    } catch (error) {
      console.error("Erreur lors de la suppression du PDF.", error);
      setActionError("Impossible de joindre le serveur. Réessayez.");
    } finally {
      setDeletingId(null);
    }
  }

  function refreshList() {
    startRefresh(() => {
      setActionError(null);
      router.refresh();
    });
  }

  const isBusy = isUploading || deletingId !== null;

  return (
    <div className="page-container pdf-manager">
      <header className="pdf-page-header">
        <h1 className="page-heading">Mes PDF</h1>
        <p className="page-description">
          Ajoutez et gérez les documents PDF de votre espace.
        </p>
      </header>

      <section className="pdf-upload-card" aria-labelledby="pdf-upload-title">
        <h2 className="pdf-section-title" id="pdf-upload-title">
          Ajouter un PDF
        </h2>
        <form className="pdf-upload-form" onSubmit={handleUpload}>
          <label className="form-field">
            <span>Titre</span>
            <input
              autoComplete="off"
              name="titre"
              type="text"
              required
              disabled={isBusy}
            />
          </label>
          <label className="form-field">
            <span>Fichier PDF</span>
            <input
              accept="application/pdf"
              name="fichier"
              type="file"
              required
              disabled={isBusy}
            />
            <span className="pdf-form-hint">
              Format PDF uniquement, {MAX_PDF_SIZE_BYTES / 1024 / 1024} Mo
              maximum.
            </span>
          </label>
          {uploadError && (
            <p className="pdf-feedback pdf-feedback-error" role="alert">
              {uploadError}
            </p>
          )}
          {uploadSuccess && (
            <p className="pdf-feedback pdf-feedback-success" role="status">
              {uploadSuccess}
            </p>
          )}
          <button
            className="primary-link pdf-submit"
            type="submit"
            disabled={isBusy}
          >
            {isUploading ? "Envoi en cours…" : "Envoyer le PDF"}
          </button>
        </form>
      </section>

      <section className="pdf-list-section" aria-labelledby="pdf-list-title">
        <div className="pdf-list-heading">
          <h2 className="pdf-section-title" id="pdf-list-title">
            Documents enregistrés
          </h2>
          {initialError && (
            <button
              className="secondary-button"
              type="button"
              onClick={refreshList}
              disabled={isRefreshing || isBusy}
            >
              {isRefreshing ? "Actualisation…" : "Réessayer"}
            </button>
          )}
        </div>

        {actionError && (
          <p className="pdf-feedback pdf-feedback-error" role="alert">
            {actionError}
          </p>
        )}

        {initialError ? (
          <p className="pdf-feedback pdf-feedback-error" role="alert">
            {initialError}
          </p>
        ) : initialPdfs.length === 0 ? (
          <p className="pdf-empty-state">Aucun PDF pour le moment</p>
        ) : (
          <ul className="pdf-list">
            {initialPdfs.map((pdf) => (
              <li className="pdf-list-item" key={pdf.id}>
                <div className="pdf-details">
                  <h3 className="pdf-title">{pdf.titre}</h3>
                  <p className="pdf-filename">{pdf.nom_fichier}</p>
                  <time className="pdf-date" dateTime={pdf.created_at}>
                    Ajouté le {formatDate(pdf.created_at)}
                  </time>
                </div>
                <div className="pdf-actions">
                  <a
                    className="secondary-button"
                    href={`/api/pdfs/${encodeURIComponent(pdf.id)}/open`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Ouvrir
                  </a>
                  <button
                    className="danger-button"
                    type="button"
                    onClick={() => handleDelete(pdf)}
                    disabled={isBusy}
                  >
                    {deletingId === pdf.id ? "Suppression…" : "Supprimer"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="sr-only" aria-live="polite">
        {isUploading
          ? "Envoi du PDF en cours."
          : deletingId
            ? "Suppression du PDF en cours."
            : isRefreshing
              ? "Actualisation de la liste des PDF."
              : ""}
      </p>
    </div>
  );
}
