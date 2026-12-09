import Link from "next/link";

export default function Home() {
  return (
    <div className="page-container">
      <section className="landing-card" aria-labelledby="landing-title">
        <p className="eyebrow">Votre espace de préparation</p>
        <h1 className="landing-title" id="landing-title">
          Préparez vos concours avec méthode.
        </h1>
        <p className="landing-description">
          Prépa Concours rassemble votre espace d’entraînement aux QCM pour les
          concours CNSS, CARFO, informatique, réseaux et culture générale.
        </p>
        <Link className="primary-link" href="/dashboard">
          Accéder au tableau de bord
        </Link>
      </section>
    </div>
  );
}
