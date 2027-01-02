import { forwardCodeLabExecutionRequest } from "@/lib/code-lab-execution-api";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return forwardCodeLabExecutionRequest(request, "/api/languages", { method: "GET" });
}
