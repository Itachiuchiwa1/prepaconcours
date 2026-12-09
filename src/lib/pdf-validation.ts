export const MAX_PDF_SIZE_BYTES = 20 * 1024 * 1024;

export function validatePdfUpload(title: string, file: File | null) {
  if (!title.trim()) {
    return "Le titre est obligatoire.";
  }

  if (!file) {
    return "Sélectionnez un fichier PDF.";
  }

  if (file.type !== "application/pdf") {
    return "Le fichier doit être au format PDF.";
  }

  if (file.size === 0) {
    return "Le fichier sélectionné est vide.";
  }

  if (file.size > MAX_PDF_SIZE_BYTES) {
    return "Le fichier dépasse la taille maximale autorisée de 20 Mo.";
  }

  return null;
}
