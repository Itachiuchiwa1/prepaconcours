import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";
import {
  MAX_PDF_SIZE_BYTES,
  validatePdfUpload,
} from "@/lib/pdf-validation";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: PRIVATE_HEADERS }
  );
}

export async function POST(request: NextRequest) {
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    return jsonError("Connectez-vous pour ajouter un PDF.", 401);
  }

  if (
    Number(request.headers.get("content-length")) >
    MAX_PDF_SIZE_BYTES + 64 * 1024
  ) {
    return jsonError("Le fichier dépasse la taille maximale autorisée de 20 Mo.", 413);
  }

  let formData: FormData;

  try {
    formData = await request.formData();
  } catch (error) {
    console.error("Impossible de lire le formulaire d’envoi PDF.", error);
    return jsonError("Le formulaire d’envoi est invalide.", 400);
  }

  const title = formData.get("titre");
  const fileEntry = formData.get("fichier");
  const file = fileEntry instanceof File ? fileEntry : null;

  if (typeof title !== "string") {
    return jsonError("Le titre est obligatoire.", 400);
  }

  const validationError = validatePdfUpload(title, file);

  if (validationError) {
    return jsonError(validationError, 400);
  }

  if (!file) {
    return jsonError("Sélectionnez un fichier PDF.", 400);
  }

  const { supabase, userId } = authenticated;
  const storagePath = `${userId}/${randomUUID()}.pdf`;
  const { error: uploadError } = await supabase.storage
    .from("pdfs")
    .upload(storagePath, file, {
      contentType: "application/pdf",
      upsert: false,
    });

  if (uploadError) {
    console.error("Échec du téléversement du PDF.", uploadError);
    return jsonError(
      "Le téléversement a échoué. Vérifiez les règles du bucket privé « pdfs ».",
      502
    );
  }

  const { error: insertError } = await supabase.from("sources").insert({
    titre: title.trim(),
    nom_fichier: file.name,
    chemin_stockage: storagePath,
  });

  if (insertError) {
    console.error("Échec de l’enregistrement du PDF dans sources.", insertError);
    const { error: cleanupError } = await supabase.storage
      .from("pdfs")
      .remove([storagePath]);

    if (cleanupError) {
      console.error("Échec du nettoyage du PDF téléversé.", cleanupError);
      return jsonError(
        insertError.code === "42501"
          ? "Supabase refuse l’insertion dans public.sources et le fichier téléversé n’a pas pu être supprimé. Contactez l’administrateur."
          : "L’enregistrement a échoué et le fichier téléversé n’a pas pu être supprimé. Contactez l’administrateur.",
        500
      );
    }

    return jsonError(
      insertError.code === "42501"
        ? "Le rôle authenticated n’a pas le privilège INSERT sur public.sources. Le fichier téléversé a été supprimé."
        : "L’enregistrement a échoué. Le fichier téléversé a été supprimé.",
      500
    );
  }

  revalidatePath("/pdf");
  return NextResponse.json(
    { success: true },
    { status: 201, headers: PRIVATE_HEADERS }
  );
}
