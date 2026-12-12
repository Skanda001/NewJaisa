import { notFound } from "next/navigation";
import SessionAuditView from "@/components/SessionAuditView.jsx";
import { getReviewerSessionDetail } from "@/lib/services/sessions.js";

export const dynamic = "force-dynamic";

export default async function ReviewerSessionDetailPage({ params }) {
  const { id } = await params;
  const result = getReviewerSessionDetail(id);

  if (!result.ok) {
    notFound();
  }

  return <SessionAuditView data={result.data} />;
}
