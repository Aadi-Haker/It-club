import type { Metadata } from "next";
import { headers } from "next/headers";
import { CodeLabWorkspace } from "@/components/code-lab-workspace";

export const metadata: Metadata = {
  title: "Code Lab",
  description: "Edit and run browser languages locally or compile server languages in an isolated Code Lab sandbox.",
};

export default async function CodeLabPage() {
  const nonce = (await headers()).get("x-nonce") ?? "";
  return <CodeLabWorkspace nonce={nonce} />;
}
