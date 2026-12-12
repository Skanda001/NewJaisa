import ReviewerRoster from "@/components/ReviewerRoster.jsx";
import { listReviewerSessions } from "@/lib/services/sessions.js";

export const dynamic = "force-dynamic";

export default function ReviewerPage() {
  const sessions = listReviewerSessions();
  return <ReviewerRoster sessions={sessions} />;
}
