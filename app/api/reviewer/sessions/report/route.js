import { exportFilteredStudentReports } from "@/lib/services/sessions.js";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const filters = {
    status: searchParams.get("status") ?? "all",
    flag: searchParams.get("flag") ?? "all",
    score: searchParams.get("score") ?? "all",
    question: searchParams.get("question") ?? "all",
    q: searchParams.get("q") ?? "",
  };
  const format = searchParams.get("format") === "json" ? "json" : "csv";

  const { fileName, contentType, body } = exportFilteredStudentReports({
    now: Date.now(),
    filters,
    format,
  });

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
