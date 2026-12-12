import ReviewerRoster from "@/components/ReviewerRoster.jsx";
import {
  listRecruiterQuestionBank,
  listReviewerSessions,
} from "@/lib/services/sessions.js";

export const dynamic = "force-dynamic";

export default function ReviewerPage() {
  const sessions = listReviewerSessions();
  const questionBank = listRecruiterQuestionBank();
  return (
    <ReviewerRoster
      sessions={sessions}
      initialQuestionBank={questionBank}
    />
  );
}
