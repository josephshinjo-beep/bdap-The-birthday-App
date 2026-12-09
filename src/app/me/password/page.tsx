import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { PasswordChangeView } from "./password-view";

export const metadata: Metadata = {
  title: "Change password",
  alternates: { canonical: "/me/password" },
  robots: { index: false, follow: false },
};

export default function MePasswordPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <PasswordChangeView />
    </Suspense>
  );
}
