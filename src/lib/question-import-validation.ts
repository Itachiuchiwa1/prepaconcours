export const MAX_QUESTION_IMPORT_BYTES = 1024 * 1024;
export const MAX_QUESTION_IMPORT_COUNT = 500;

export type ImportedOption = {
  lettre: string;
  texte: string;
};

export type ImportedQuestion = {
  numero: number;
  categorie: string;
  type: "single" | "multiple";
  enonce: string;
  options: ImportedOption[];
  correctes: string[];
  explication: string | null;
};

export type QuestionImportDocument = {
  format_version: 1;
  source: {
    titre: string;
    nom_fichier: string;
  };
  questions: ImportedQuestion[];
};

export type QuestionImportValidation =
  | { success: true; data: QuestionImportDocument }
  | { success: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkKeys(
  value: Record<string, unknown>,
  expectedKeys: string[],
  label: string
) {
  const missingKey = expectedKeys.find(
    (key) => !Object.prototype.hasOwnProperty.call(value, key)
  );

  if (missingKey) {
    return `${label} : le champ « ${missingKey} » est obligatoire.`;
  }

  const unexpectedKey = Object.keys(value).find(
    (key) => !expectedKeys.includes(key)
  );

  if (unexpectedKey) {
    return `${label} : le champ « ${unexpectedKey} » n’est pas reconnu.`;
  }

  return null;
}

function isLetter(value: string) {
  return /^[A-Za-z]$/.test(value);
}

export function validateQuestionImport(
  jsonText: string
): QuestionImportValidation {
  if (new TextEncoder().encode(jsonText).byteLength > MAX_QUESTION_IMPORT_BYTES) {
    return {
      success: false,
      error: "Le fichier JSON dépasse la taille maximale de 1 Mo.",
    };
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      success: false,
      error: "Le JSON est invalide. Vérifiez sa syntaxe et les guillemets.",
    };
  }

  if (!isRecord(parsed)) {
    return {
      success: false,
      error: "Le document JSON doit être un objet.",
    };
  }

  const documentKeysError = checkKeys(
    parsed,
    ["format_version", "source", "questions"],
    "Document"
  );

  if (documentKeysError) {
    return { success: false, error: documentKeysError };
  }

  if (parsed.format_version !== 1) {
    return {
      success: false,
      error: "Le champ « format_version » doit être égal à 1.",
    };
  }

  if (!isRecord(parsed.source)) {
    return {
      success: false,
      error: "Le champ « source » doit être un objet.",
    };
  }

  const sourceKeysError = checkKeys(
    parsed.source,
    ["titre", "nom_fichier"],
    "Source"
  );

  if (sourceKeysError) {
    return { success: false, error: sourceKeysError };
  }

  if (
    typeof parsed.source.titre !== "string" ||
    parsed.source.titre.trim().length === 0
  ) {
    return {
      success: false,
      error: "Le titre de la source est obligatoire.",
    };
  }

  if (
    typeof parsed.source.nom_fichier !== "string" ||
    parsed.source.nom_fichier.trim().length === 0
  ) {
    return {
      success: false,
      error: "Le nom du fichier source est obligatoire.",
    };
  }

  if (!Array.isArray(parsed.questions)) {
    return {
      success: false,
      error: "Le champ « questions » doit être un tableau.",
    };
  }

  if (parsed.questions.length === 0) {
    return {
      success: false,
      error: "Le document doit contenir au moins une question.",
    };
  }

  if (parsed.questions.length > MAX_QUESTION_IMPORT_COUNT) {
    return {
      success: false,
      error: "Le document ne peut pas contenir plus de 500 questions.",
    };
  }

  const questionNumbers = new Set<number>();
  const questions: ImportedQuestion[] = [];

  for (const [index, rawQuestion] of parsed.questions.entries()) {
    const rawNumber =
      isRecord(rawQuestion) && typeof rawQuestion.numero === "number"
        ? rawQuestion.numero
        : null;
    const questionLabel =
      rawNumber !== null && Number.isSafeInteger(rawNumber)
        ? `Question ${rawNumber}`
        : `Question à la position ${index + 1}`;

    if (!isRecord(rawQuestion)) {
      return {
        success: false,
        error: `${questionLabel} doit être un objet.`,
      };
    }

    const questionKeysError = checkKeys(
      rawQuestion,
      [
        "numero",
        "categorie",
        "type",
        "enonce",
        "options",
        "correctes",
        "explication",
      ],
      questionLabel
    );

    if (questionKeysError) {
      return { success: false, error: questionKeysError };
    }

    if (
      typeof rawQuestion.numero !== "number" ||
      !Number.isSafeInteger(rawQuestion.numero) ||
      rawQuestion.numero < 1
    ) {
      return {
        success: false,
        error: `${questionLabel} : le numéro doit être un entier positif.`,
      };
    }

    if (questionNumbers.has(rawQuestion.numero)) {
      return {
        success: false,
        error: `Le numéro ${rawQuestion.numero} apparaît plusieurs fois.`,
      };
    }

    questionNumbers.add(rawQuestion.numero);

    if (
      typeof rawQuestion.categorie !== "string" ||
      rawQuestion.categorie.trim().length === 0
    ) {
      return {
        success: false,
        error: `${questionLabel} : la catégorie est obligatoire.`,
      };
    }

    if (rawQuestion.type !== "single" && rawQuestion.type !== "multiple") {
      return {
        success: false,
        error: `${questionLabel} : le type doit être « single » ou « multiple ».`,
      };
    }

    if (
      typeof rawQuestion.enonce !== "string" ||
      rawQuestion.enonce.trim().length === 0
    ) {
      return {
        success: false,
        error: `${questionLabel} : l’énoncé ne peut pas être vide.`,
      };
    }

    if (!Array.isArray(rawQuestion.options)) {
      return {
        success: false,
        error: `${questionLabel} : « options » doit être un tableau.`,
      };
    }

    if (rawQuestion.options.length < 2) {
      return {
        success: false,
        error: `${questionLabel} : il faut au moins deux options.`,
      };
    }

    const optionLetters = new Set<string>();
    const options: ImportedOption[] = [];

    for (const [optionIndex, rawOption] of rawQuestion.options.entries()) {
      const optionLabel = `${questionLabel}, option ${optionIndex + 1}`;

      if (!isRecord(rawOption)) {
        return {
          success: false,
          error: `${optionLabel} doit être un objet.`,
        };
      }

      const optionKeysError = checkKeys(
        rawOption,
        ["lettre", "texte"],
        optionLabel
      );

      if (optionKeysError) {
        return { success: false, error: optionKeysError };
      }

      if (
        typeof rawOption.lettre !== "string" ||
        !isLetter(rawOption.lettre.trim())
      ) {
        return {
          success: false,
          error: `${optionLabel} : la lettre doit être une seule lettre A à Z.`,
        };
      }

      const letter = rawOption.lettre.trim().toUpperCase();

      if (optionLetters.has(letter)) {
        return {
          success: false,
          error: `${questionLabel} : la lettre d’option « ${letter} » apparaît plusieurs fois.`,
        };
      }

      optionLetters.add(letter);

      if (
        typeof rawOption.texte !== "string" ||
        rawOption.texte.trim().length === 0
      ) {
        return {
          success: false,
          error: `${optionLabel} : le texte ne peut pas être vide.`,
        };
      }

      options.push({ lettre: letter, texte: rawOption.texte.trim() });
    }

    if (!Array.isArray(rawQuestion.correctes)) {
      return {
        success: false,
        error: `${questionLabel} : « correctes » doit être un tableau.`,
      };
    }

    const correctLetters = new Set<string>();

    for (const correctLetter of rawQuestion.correctes) {
      if (typeof correctLetter !== "string" || !isLetter(correctLetter.trim())) {
        return {
          success: false,
          error: `${questionLabel} : chaque bonne réponse doit être une lettre A à Z.`,
        };
      }

      const letter = correctLetter.trim().toUpperCase();

      if (correctLetters.has(letter)) {
        return {
          success: false,
          error: `${questionLabel} : la bonne réponse « ${letter} » est répétée.`,
        };
      }

      if (!optionLetters.has(letter)) {
        return {
          success: false,
          error: `${questionLabel} : la bonne réponse « ${letter} » n’existe pas dans les options.`,
        };
      }

      correctLetters.add(letter);
    }

    if (rawQuestion.type === "single" && correctLetters.size !== 1) {
      return {
        success: false,
        error: `${questionLabel} : le type « single » exige exactement une bonne réponse.`,
      };
    }

    if (rawQuestion.type === "multiple" && correctLetters.size < 2) {
      return {
        success: false,
        error: `${questionLabel} : le type « multiple » exige au moins deux bonnes réponses.`,
      };
    }

    if (
      rawQuestion.explication !== null &&
      typeof rawQuestion.explication !== "string"
    ) {
      return {
        success: false,
        error: `${questionLabel} : « explication » doit être une chaîne ou null.`,
      };
    }

    questions.push({
      numero: rawQuestion.numero,
      categorie: rawQuestion.categorie.trim(),
      type: rawQuestion.type,
      enonce: rawQuestion.enonce.trim(),
      options,
      correctes: [...correctLetters],
      explication: rawQuestion.explication,
    });
  }

  return {
    success: true,
    data: {
      format_version: 1,
      source: {
        titre: parsed.source.titre.trim(),
        nom_fichier: parsed.source.nom_fichier.trim(),
      },
      questions,
    },
  };
}
