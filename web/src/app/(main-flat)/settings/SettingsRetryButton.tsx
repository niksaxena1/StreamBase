"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";

export function SettingsRetryButton() {
  const router = useRouter();
  return <Button type="button" size="sm" className="ml-2" onClick={() => router.refresh()}>Retry</Button>;
}
