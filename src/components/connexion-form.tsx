"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type ConnexionFormProps = {
  isConfigured: boolean;
};

export default function ConnexionForm({
  isConfigured,
}: ConnexionFormProps) {
  const router = useRouter();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setIsSubmitting(true);

    const formData = new FormData(event.currentTarget);
    const email = String(formData.get("email"));
    const password = String(formData.get("password"));

    try {
      const { error } = await createClient().auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        setErrorMessage(
          "Connexion impossible. Vérifiez votre adresse e-mail et votre mot de passe."
        );
        return;
      }

      router.replace("/dashboard");
      router.refresh();
    } catch (error) {
      console.error("Échec de la connexion Supabase.", error);
      setErrorMessage(
        "Le service d’authentification est indisponible. Réessayez plus tard."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form className="login-form" onSubmit={handleSubmit}>
      {!isConfigured && (
        <p className="form-notice" role="status">
          Renseignez l’URL Supabase et la clé publishable dans .env.local avant
          de vous connecter.
        </p>
      )}
      {errorMessage && (
        <p className="form-error" role="alert">
          {errorMessage}
        </p>
      )}
      <label className="form-field">
        <span>Adresse e-mail</span>
        <input
          autoComplete="email"
          name="email"
          type="email"
          required
          disabled={!isConfigured || isSubmitting}
        />
      </label>
      <label className="form-field">
        <span>Mot de passe</span>
        <input
          autoComplete="current-password"
          name="password"
          type="password"
          required
          disabled={!isConfigured || isSubmitting}
        />
      </label>
      <button
        className="primary-link login-submit"
        type="submit"
        disabled={!isConfigured || isSubmitting}
      >
        {isSubmitting ? "Connexion…" : "Se connecter"}
      </button>
    </form>
  );
}
