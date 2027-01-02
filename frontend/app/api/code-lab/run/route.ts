import { forwardCodeLabRunRequest } from "@/lib/code-lab-execution-api";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return forwardCodeLabRunRequest(request);
}
