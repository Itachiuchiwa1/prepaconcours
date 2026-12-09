import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseConfig } from "@/lib/supabase/config";

function redirectToConnexion(
  request: NextRequest,
  supabaseResponse?: NextResponse
) {
  const response = NextResponse.redirect(new URL("/connexion", request.url));

  supabaseResponse?.cookies.getAll().forEach((cookie) => {
    response.cookies.set(cookie);
  });

  for (const header of ["cache-control", "expires", "pragma"]) {
    const value = supabaseResponse?.headers.get(header);

    if (value) {
      response.headers.set(header, value);
    }
  }

  return response;
}

export async function proxy(request: NextRequest) {
  const config = getSupabaseConfig();

  if (!config) {
    return redirectToConnexion(request);
  }

  let supabaseResponse = NextResponse.next({ request });
  const supabase = createServerClient(config.url, config.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        supabaseResponse = NextResponse.next({ request });

        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });

        Object.entries(headers).forEach(([name, value]) => {
          supabaseResponse.headers.set(name, value);
        });
      },
    },
  });

  const { data, error } = await supabase.auth.getClaims();

  if (error) {
    console.error("Impossible de vérifier la session Supabase.", error);
    return redirectToConnexion(request, supabaseResponse);
  }

  if (!data?.claims) {
    return redirectToConnexion(request, supabaseResponse);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/pdf/:path*",
    "/questions/:path*",
    "/entrainements/:path*",
    "/resultats/:path*",
    "/parametres/:path*",
  ],
};
