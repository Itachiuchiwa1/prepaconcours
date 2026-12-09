import { createClient } from "@/lib/supabase/server";

export async function getAuthenticatedSupabase() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();

  if (error) {
    console.error("Impossible de vérifier la session Supabase.", error);
    return null;
  }

  const userId = data?.claims?.sub;

  if (typeof userId !== "string" || userId.length === 0) {
    return null;
  }

  return { supabase, userId };
}
