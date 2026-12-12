import { readJsonBodyWithLimit, serviceErrorResponse } from "@/lib/services/http.js";
import { SAMPLE_QUESTIONS_CSV } from "@/lib/services/questionImport.js";
import {
  importRecruiterQuestions,
  listRecruiterQuestionBank,
} from "@/lib/services/sessions.js";

export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

export async function GET(request) {
  const url = new URL(request.url);
  if (url.searchParams.get("sample") === "1") {
    return new Response(SAMPLE_QUESTIONS_CSV, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="testx-sample-questions.csv"',
        "Cache-Control": "no-store",
      },
    });
  }
  return Response.json(listRecruiterQuestionBank(), { status: 200 });
}

export async function POST(request) {
  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.includes("multipart/form-data")) {
    let formData;
    try {
      formData = await request.formData();
    } catch {
      return serviceErrorResponse({
        status: 400,
        code: "INVALID_UPLOAD",
        message: "Unable to read uploaded form data.",
      });
    }

    const file = formData.get("file");
    if (!file || typeof file.arrayBuffer !== "function") {
      return serviceErrorResponse({
        status: 400,
        code: "MISSING_FILE",
        message: "Please choose a .csv or .pdf file to upload.",
      });
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      return serviceErrorResponse({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: "Question upload file must be 2 MB or smaller.",
      });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const result = importRecruiterQuestions({
      fileName: file.name || "",
      mimeType: file.type || "",
      buffer,
    });

    if (!result.ok) {
      return serviceErrorResponse(result);
    }
    return Response.json(result.data, { status: result.status });
  }

  const parsed = await readJsonBodyWithLimit(request, MAX_UPLOAD_BYTES);
  if (!parsed.ok) {
    return serviceErrorResponse(parsed);
  }

  const result = importRecruiterQuestions({
    format: typeof parsed.data?.format === "string" ? parsed.data.format : "csv",
    content: typeof parsed.data?.content === "string" ? parsed.data.content : "",
    fileName: typeof parsed.data?.fileName === "string" ? parsed.data.fileName : "",
  });

  if (!result.ok) {
    return serviceErrorResponse(result);
  }
  return Response.json(result.data, { status: result.status });
}
