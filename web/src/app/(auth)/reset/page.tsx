"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Card, Input, Label } from "@/components/ui/primitives";
import { errorMessage, post } from "@/lib/api";
import type { Me } from "@/lib/types";

function ResetForm() {
  const router = useRouter();
  const token = useSearchParams().get("token");
  const qc = useQueryClient();
  const [password, setPassword] = React.useState("");
  const [repeat, setRepeat] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== repeat) {
      setError("The two passwords don't match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const me = await post<Me>("/auth/reset", { token, password });
      qc.clear();
      qc.setQueryData(["me"], me);
      router.replace("/");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <Card className="p-6 text-center">
        <h1 className="text-xl font-bold">Reset link needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">This link is incomplete. Ask the admin for a new one.</p>
        <Button asChild variant="outline" className="mt-5 w-full">
          <Link href="/login">Back to sign in</Link>
        </Button>
      </Card>
    );
  }

  return (
    <Card className="p-6 shadow-xl shadow-black/5">
      <h1 className="text-xl font-bold tracking-tight">Choose a new password</h1>
      <p className="mt-1 text-sm text-muted-foreground">You&apos;ll be signed in here and signed out everywhere else.</p>
      <form onSubmit={submit} className="mt-6 space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="password">New password</Label>
          <Input id="password" type="password" required minLength={8} maxLength={200} autoComplete="new-password"
            value={password} onChange={(e) => setPassword(e.target.value)} />
          <p className="text-xs text-muted-foreground">At least 8 characters.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="repeat">Repeat it</Label>
          <Input id="repeat" type="password" required autoComplete="new-password"
            value={repeat} onChange={(e) => setRepeat(e.target.value)} />
        </div>
        {error && (
          <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Save password
        </Button>
      </form>
    </Card>
  );
}

export default function ResetPage() {
  return (
    <React.Suspense>
      <ResetForm />
    </React.Suspense>
  );
}
