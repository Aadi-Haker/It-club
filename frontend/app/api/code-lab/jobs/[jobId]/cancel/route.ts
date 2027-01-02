import { forwardCodeLabExecutionRequest } from "@/lib/code-lab-execution-api";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  if (!/^[0-9a-f-]{32,36}$/i.test(jobId)) {
    return Response.json({ error: "invalid_job_id" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  return forwardCodeLabExecutionRequest(request, `/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
}
