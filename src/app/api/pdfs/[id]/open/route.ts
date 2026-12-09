import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: PRIVATE_HEADERS }
  );
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    return jsonError("Connectez-vous pour ouvrir ce PDF.", 401);
  }

  const { id } = await params;
  const { supabase, userId } = authenticated;
  const { data: source, error: sourceError } = await supabase
    .from("sources")
    .select("chemin_stockage")
    .eq("id", id)
    .eq("owner_id", userId)
    .maybeSingle();

  if (sourceError) {
    console.error("Impossible de retrouver le PDF à ouvrir.", sourceError);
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

  const { data, error: signedUrlError } = await supabase.storage
    .from("pdfs")
    .createSignedUrl(source.chemin_stockage, 60);

  if (signedUrlError) {
    console.error("Impossible de créer une URL signée pour le PDF.", signedUrlError);
    return jsonError("Impossible d’ouvrir ce PDF pour le moment.", 502);
  }

  const response = NextResponse.redirect(data.signedUrl);

  for (const [name, value] of Object.entries(PRIVATE_HEADERS)) {
    response.headers.set(name, value);
  }

  return response;
}
