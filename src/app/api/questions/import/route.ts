import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import {
  validateQuestionImport,
  MAX_QUESTION_IMPORT_BYTES,
} from "@/lib/question-import-validation";
import { getAuthenticatedSupabase } from "@/lib/supabase/authenticated-client";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
const MAX_QUESTION_IMPORT_BODY_BYTES = MAX_QUESTION_IMPORT_BYTES + 1024;
const CATEGORY_PAGE_SIZE = 1000;
const QUESTION_BATCH_SIZE = 100;
const OPTION_BATCH_SIZE = 200;

type DatabaseId = string | number;
type AuthenticatedSupabase = NonNullable<
  Awaited<ReturnType<typeof getAuthenticatedSupabase>>
>["supabase"];

class ImportFailure extends Error {
  constructor(
    message: string,
    readonly status: number = 500
  ) {
    super(message);
    this.name = "ImportFailure";
  }
}

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: PRIVATE_HEADERS }
  );
}

function isDatabaseId(value: unknown): value is DatabaseId {
  return typeof value === "string" || typeof value === "number";
}

function chunk<T>(values: T[], size: number) {
  const chunks: T[][] = [];

  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }

  return chunks;
}

async function readLimitedBody(request: NextRequest) {
  const contentLength = Number(request.headers.get("content-length"));

  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_QUESTION_IMPORT_BODY_BYTES
  ) {
    throw new ImportFailure("Le document JSON dépasse la taille maximale de 1 Mo.", 413);
  }

  const reader = request.body?.getReader();

  if (!reader) {
    throw new ImportFailure("Le corps de la requête est vide.", 400);
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      totalBytes += value.byteLength;

      if (totalBytes > MAX_QUESTION_IMPORT_BODY_BYTES) {
        await reader.cancel();
        throw new ImportFailure(
          "Le document JSON dépasse la taille maximale de 1 Mo.",
          413
        );
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;

  for (const bodyChunk of chunks) {
    body.set(bodyChunk, offset);
    offset += bodyChunk.byteLength;
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    throw new ImportFailure("Le corps de la requête doit être encodé en UTF-8.", 400);
  }
}

async function rollbackImport(
  supabase: AuthenticatedSupabase,
  userId: string,
  questionIds: DatabaseId[],
  categoryIds: DatabaseId[],
  sourceId: DatabaseId | null
) {
  const failures: string[] = [];

  if (questionIds.length > 0) {
    try {
      const { error } = await supabase
        .from("questions")
        .delete()
        .eq("owner_id", userId)
        .in("id", questionIds);

      if (error) {
        console.error("Échec du nettoyage des questions importées.", error);
        failures.push("les questions");
      }
    } catch (error) {
      console.error("Échec du nettoyage des questions importées.", error);
      failures.push("les questions");
    }
  }

  if (categoryIds.length > 0) {
    try {
      const { error } = await supabase
        .from("categories")
        .delete()
        .eq("owner_id", userId)
        .in("id", categoryIds);

      if (error) {
        console.error("Échec du nettoyage des catégories créées.", error);
        failures.push("les catégories");
      }
    } catch (error) {
      console.error("Échec du nettoyage des catégories créées.", error);
      failures.push("les catégories");
    }
  }

  if (sourceId !== null) {
    try {
      const { error } = await supabase
        .from("sources")
        .delete()
        .eq("owner_id", userId)
        .eq("id", sourceId);

      if (error) {
        console.error("Échec du nettoyage de la source créée.", error);
        failures.push("la source");
      }
    } catch (error) {
      console.error("Échec du nettoyage de la source créée.", error);
      failures.push("la source");
    }
  }

  return failures;
}

export async function POST(request: NextRequest) {
  const authenticated = await getAuthenticatedSupabase();

  if (!authenticated) {
    return jsonError("Connectez-vous pour importer des questions.", 401);
  }

  const contentType = request.headers.get("content-type")?.split(";")[0].trim();

  if (contentType !== "application/json") {
    return jsonError("Le contenu doit être envoyé au format JSON.", 415);
  }

  let jsonText: string;

  try {
    jsonText = await readLimitedBody(request);
  } catch (error) {
    if (error instanceof ImportFailure) {
      return jsonError(error.message, error.status);
    }

    console.error("Impossible de lire le document JSON envoyé.", error);
    return jsonError("Impossible de lire le document JSON envoyé.", 400);
  }

  const validation = validateQuestionImport(jsonText);

  if (!validation.success) {
    return jsonError(validation.error, 400);
  }

  const sourceMode = request.headers.get("x-import-source-mode");
  const requestedSourceId = request.headers.get("x-import-source-id");

  if (sourceMode !== "existing" && sourceMode !== "new") {
    return jsonError("Choisissez une source existante ou créez-en une nouvelle.", 400);
  }

  if (sourceMode === "existing" && !requestedSourceId) {
    return jsonError("Sélectionnez une source existante.", 400);
  }

  const { supabase, userId } = authenticated;
  const createdQuestionIds: DatabaseId[] = [];
  const createdCategoryIds: DatabaseId[] = [];
  let createdSourceId: DatabaseId | null = null;

  try {
    let sourceId: DatabaseId;

    if (sourceMode === "existing") {
      if (!requestedSourceId) {
        throw new ImportFailure("Sélectionnez une source existante.", 400);
      }

      const { data: source, error: sourceError } = await supabase
        .from("sources")
        .select("id")
        .eq("id", requestedSourceId)
        .eq("owner_id", userId)
        .maybeSingle();

      if (sourceError) {
        console.error("Impossible de vérifier la source sélectionnée.", sourceError);
        throw new ImportFailure(
          sourceError.code === "42501"
            ? "Supabase refuse la lecture de public.sources. Vérifiez le privilège SELECT et la politique RLS du propriétaire."
            : "Impossible de vérifier la source sélectionnée.",
          500
        );
      }

      if (!source || !isDatabaseId(source.id)) {
        throw new ImportFailure(
          "La source sélectionnée n’existe pas ou vous n’y avez pas accès.",
          404
        );
      }

      sourceId = source.id;
    } else {
      const { data: source, error: sourceError } = await supabase
        .from("sources")
        .insert({
          owner_id: userId,
          titre: validation.data.source.titre,
          nom_fichier: validation.data.source.nom_fichier,
          chemin_stockage: null,
        })
        .select("id")
        .single();

      if (sourceError) {
        console.error("Impossible de créer la source de l’import.", sourceError);

        if (sourceError.code === "23502") {
          throw new ImportFailure(
            "La source ne peut pas être créée : la colonne chemin_stockage de public.sources semble obligatoire. Aucune valeur fictive n’a été enregistrée.",
            400
          );
        }

        throw new ImportFailure(
          sourceError.code === "42501"
            ? "Supabase refuse la création dans public.sources. Vérifiez les privilèges INSERT et SELECT ainsi que la politique RLS du propriétaire."
            : "Impossible de créer la source à partir des informations du JSON.",
          500
        );
      }

      if (!source || !isDatabaseId(source.id)) {
        throw new ImportFailure(
          "La source a été créée sans identifiant exploitable; l’import a été interrompu.",
          500
        );
      }

      sourceId = source.id;
      createdSourceId = source.id;
    }

    const { data: existingQuestions, error: duplicateCheckError } =
      await supabase
        .from("questions")
        .select("numero_source")
        .eq("source_id", sourceId)
        .eq("owner_id", userId)
        .in(
          "numero_source",
          validation.data.questions.map((question) => question.numero)
        );

    if (duplicateCheckError) {
      console.error("Impossible de vérifier les doublons de questions.", duplicateCheckError);
      throw new ImportFailure(
        duplicateCheckError.code === "42501"
          ? "Supabase refuse la lecture de public.questions. Vérifiez le privilège SELECT et la politique RLS du propriétaire."
          : "Impossible de vérifier les doublons de questions.",
        500
      );
    }

    const duplicateNumbers = new Set(
      (existingQuestions ?? []).map((question) => Number(question.numero_source))
    );
    const questionsToImport = validation.data.questions.filter(
      (question) => !duplicateNumbers.has(question.numero)
    );

    if (questionsToImport.length === 0) {
      revalidatePath("/questions");
      return NextResponse.json(
        {
          summary: {
            importedCount: 0,
            ignoredCount: duplicateNumbers.size,
            categoriesCreated: [],
          },
        },
        { headers: PRIVATE_HEADERS }
      );
    }

    const categoryNames = [
      ...new Set(questionsToImport.map((question) => question.categorie)),
    ];
    const { data: newlyCreatedCategories, error: categoryInsertError } =
      await supabase
        .from("categories")
        .upsert(
          categoryNames.map((nom) => ({ owner_id: userId, nom })),
          { onConflict: "owner_id,nom", ignoreDuplicates: true }
        )
        .select("id, nom");

    if (categoryInsertError) {
      console.error("Impossible de créer les catégories de l’import.", categoryInsertError);
      throw new ImportFailure(
        categoryInsertError.code === "42501"
          ? "Supabase refuse l’accès à public.categories. Vérifiez les privilèges et la politique RLS du propriétaire."
          : "Impossible de créer les catégories nécessaires à l’import.",
        500
      );
    }

    for (const category of newlyCreatedCategories ?? []) {
      if (isDatabaseId(category.id)) {
        createdCategoryIds.push(category.id);
      }
    }

    const categoriesByName = new Map<string, DatabaseId>();

    for (let offset = 0; ; offset += CATEGORY_PAGE_SIZE) {
      const { data: categories, error: categoryReadError } = await supabase
        .from("categories")
        .select("id, nom")
        .eq("owner_id", userId)
        .range(offset, offset + CATEGORY_PAGE_SIZE - 1);

      if (categoryReadError) {
        console.error("Impossible de retrouver les catégories de l’import.", categoryReadError);
        throw new ImportFailure(
          categoryReadError.code === "42501"
            ? "Supabase refuse la lecture de public.categories. Vérifiez le privilège SELECT et la politique RLS du propriétaire."
            : "Impossible de retrouver les catégories de l’import.",
          500
        );
      }

      for (const category of categories ?? []) {
        if (typeof category.nom === "string" && isDatabaseId(category.id)) {
          categoriesByName.set(category.nom, category.id);
        }
      }

      if ((categories ?? []).length < CATEGORY_PAGE_SIZE) {
        break;
      }
    }

    const missingCategory = categoryNames.find(
      (categoryName) => !categoriesByName.has(categoryName)
    );

    if (missingCategory) {
      throw new ImportFailure(
        `La catégorie « ${missingCategory} » n’a pas pu être retrouvée après sa création.`,
        500
      );
    }

    const createdCategoryNames = (newlyCreatedCategories ?? [])
      .filter(
        (category): category is typeof category & { nom: string } =>
          typeof category.nom === "string"
      )
      .map((category) => category.nom);
    const questionIdsByNumber = new Map<number, DatabaseId>();

    for (const questionsBatch of chunk(questionsToImport, QUESTION_BATCH_SIZE)) {
      const questionRows = questionsBatch.map((question) => ({
        owner_id: userId,
        source_id: sourceId,
        categorie_id: categoriesByName.get(question.categorie),
        numero_source: question.numero,
        enonce: question.enonce,
        type: question.type,
        explication: question.explication,
        statut: "a_verifier",
      }));
      const { data: insertedQuestions, error: questionInsertError } =
        await supabase
          .from("questions")
          .insert(questionRows)
          .select("id, numero_source");

      if (questionInsertError) {
        console.error("Impossible d’enregistrer les questions importées.", questionInsertError);
        throw new ImportFailure(
          questionInsertError.code === "42501"
            ? "Supabase refuse l’insertion dans public.questions. Vérifiez les privilèges INSERT et la politique RLS du propriétaire."
            : "Impossible d’enregistrer les questions. Les changements de cet import vont être annulés.",
          500
        );
      }

      for (const question of insertedQuestions ?? []) {
        if (!isDatabaseId(question.id)) {
          throw new ImportFailure(
            "Une question importée n’a pas retourné d’identifiant; l’import va être annulé.",
            500
          );
        }

        createdQuestionIds.push(question.id);
        questionIdsByNumber.set(Number(question.numero_source), question.id);
      }

      if ((insertedQuestions ?? []).length !== questionsBatch.length) {
        throw new ImportFailure(
          "Certaines questions n’ont pas pu être confirmées après leur insertion; l’import va être annulé.",
          500
        );
      }
    }

    const optionRows = questionsToImport.flatMap((question) => {
      const questionId = questionIdsByNumber.get(question.numero);

      if (!questionId) {
        throw new ImportFailure(
          `L’identifiant de la question ${question.numero} est introuvable; l’import va être annulé.`,
          500
        );
      }

      const correctLetters = new Set(question.correctes);

      return question.options.map((option) => ({
        question_id: questionId,
        lettre: option.lettre,
        texte: option.texte,
        est_correcte: correctLetters.has(option.lettre),
      }));
    });

    for (const optionsBatch of chunk(optionRows, OPTION_BATCH_SIZE)) {
      const { error: optionInsertError } = await supabase
        .from("options")
        .insert(optionsBatch);

      if (optionInsertError) {
        console.error("Impossible d’enregistrer les options importées.", optionInsertError);
        throw new ImportFailure(
          optionInsertError.code === "42501"
            ? "Supabase refuse l’insertion dans public.options. Vérifiez les privilèges INSERT et la politique RLS des questions propriétaires."
            : "Impossible d’enregistrer les options. Les changements de cet import vont être annulés.",
          500
        );
      }
    }

    revalidatePath("/questions");

    if (createdSourceId !== null) {
      revalidatePath("/pdf");
    }

    return NextResponse.json(
      {
        summary: {
          importedCount: questionsToImport.length,
          ignoredCount: duplicateNumbers.size,
          categoriesCreated: createdCategoryNames,
        },
      },
      { headers: PRIVATE_HEADERS }
    );
  } catch (error) {
    const failure =
      error instanceof ImportFailure
        ? error
        : new ImportFailure("Une erreur inattendue a interrompu l’import.", 500);

    if (!(error instanceof ImportFailure)) {
      console.error("Erreur inattendue pendant l’import des questions.", error);
    }

    const cleanupFailures = await rollbackImport(
      supabase,
      userId,
      createdQuestionIds,
      createdCategoryIds,
      createdSourceId
    );
    const cleanupMessage =
      cleanupFailures.length > 0
        ? ` Le nettoyage a échoué pour ${cleanupFailures.join(", ")}; vérifiez ces données dans Supabase.`
        : "";

    return jsonError(`${failure.message}${cleanupMessage}`, failure.status);
  }
}
