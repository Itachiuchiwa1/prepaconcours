import ConnexionForm from "@/components/connexion-form";
import { getSupabaseConfig } from "@/lib/supabase/config";

export default function ConnexionPage() {
  return (
    <div className="page-container">
      <section className="login-card" aria-labelledby="login-title">
        <h1 className="page-heading" id="login-title">
          Connexion
        </h1>
        <p className="page-description">
          Connectez-vous à votre espace Prépa Concours.
        </p>
        <ConnexionForm isConfigured={Boolean(getSupabaseConfig())} />
      </section>
    </div>
  );
}
