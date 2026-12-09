import { Suspense } from "react";
import { io } from "next/cache";
import TrainingSession from "@/components/training-session";

type TrainingSessionPageProps = {
  params: Promise<{ id: string }>;
};

export default function TrainingSessionPage({
  params,
}: TrainingSessionPageProps) {
  return (
    <Suspense
      fallback={
        <div className="page-container">
          <p className="module-message">Chargement de la tentative…</p>
        </div>
      }
    >
      <TrainingSessionPageContent params={params} />
    </Suspense>
  );
}

async function TrainingSessionPageContent({
  params,
}: TrainingSessionPageProps) {
  await io();
  const { id } = await params;

  return <TrainingSession attemptId={id} />;
}
