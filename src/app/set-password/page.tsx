import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { SetPasswordView } from "./set-password-view";

export const metadata: Metadata = { title: "Set password", robots: { index: false, follow: false } };

export default function SetPasswordPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SetPasswordView />
    </Suspense>
  );
}
