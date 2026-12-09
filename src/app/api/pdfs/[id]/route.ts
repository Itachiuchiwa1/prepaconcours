import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: PRIVATE_HEADERS }
  );
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    return jsonError("Connectez-vous pour supprimer un PDF.", 401);
  }

  const { id } = await params;
  const { supabase, userId } = authenticated;
  const { data: source, error: sourceError } = await supabase
    .from("sources")
    .select("id, chemin_stockage")
    .eq("id", id)
    .eq("owner_id", userId)
    .maybeSingle();

  if (sourceError) {
    console.error("Impossible de retrouver le PDF à supprimer.", sourceError);
    return jsonError(
      sourceError.code === "42501"
        ? "Le rôle authenticated n’a pas le privilège SELECT sur public.sources."
        : "Impossible de retrouver ce PDF.",
      500
    );
  }

  if (!source) {
    return jsonError("Ce PDF n’existe pas ou vous n’y avez pas accès.", 404);
  }

  if (
    typeof source.chemin_stockage !== "string" ||
    source.chemin_stockage.length === 0
  ) {
    return jsonError("Cette source ne possède pas de fichier PDF stocké.", 404);
  }

  const { error: storageError } = await supabase.storage
    .from("pdfs")
    .remove([source.chemin_stockage]);

  if (storageError) {
    console.error("Échec de la suppression du fichier PDF.", storageError);
    return jsonError(
      "Le fichier n’a pas pu être supprimé du stockage. L’entrée est conservée.",
      502
    );
  }

  const { error: deleteError } = await supabase
    .from("sources")
    .delete()
    .eq("id", id)
    .eq("owner_id", userId);

  if (deleteError) {
    console.error("Échec de la suppression de l’entrée PDF.", deleteError);
    return jsonError(
      deleteError.code === "42501"
        ? "Le fichier a été supprimé, mais le rôle authenticated n’a pas le privilège DELETE sur public.sources."
        : "Le fichier a été supprimé, mais son entrée n’a pas pu être supprimée. Réessayez.",
      500
    );
  }

  revalidatePath("/pdf");
  return NextResponse.json(
    { success: true },
    { headers: PRIVATE_HEADERS }
  );
}
