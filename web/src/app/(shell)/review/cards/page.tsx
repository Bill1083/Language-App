"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Clock, RotateCcw, Search, Trash } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { toast } from "sonner";

import { RubyText } from "@/components/ruby-text";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, Input, Segmented, Skeleton } from "@/components/ui/primitives";
import { useActiveLang } from "@/hooks/use-language";
import { errorMessage, get, post } from "@/lib/api";
import type { Lang } from "@/lib/types";
import { cn } from "@/lib/utils";

type Show = "saved" | "course" | "removed";
type Item = {
  key: string; word: string; meaning: string | null; type: string; source: string; cards: number;
  state: "new" | "learning" | "snoozed" | "removed"; next: string | null;
};

function when(iso: string | null): string {
  if (!iso) return "";
  const days = Math.round((new Date(iso).getTime() - Date.now()) / 86_400_000);
  if (days <= 0) return "due now";
  if (days === 1) return "tomorrow";
  if (days < 7) return `in ${days} days`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function status(i: Item): string {
  if (i.state === "removed") return "removed";
  if (i.state === "snoozed") return `snoozed · back ${when(i.next)}`;
  if (i.state === "new") return "waiting to start";
  return `learning · next ${when(i.next)}`;
}

export default function ManageCardsPage() {
  const lang = useActiveLang() as Lang;
  const qc = useQueryClient();
  const [show, setShow] = React.useState<Show>("saved");
  const [q, setQ] = React.useState("");
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const { data, isLoading } = useQuery({
    queryKey: ["cards", lang, show],
    queryFn: () => get<{ items: Item[]; total: number }>(`/srs/${lang}/cards?show=${show}`),
    enabled: !!lang,
  });
  React.useEffect(() => setPicked(new Set()), [show]);

  const items = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.items ?? []).filter((i) => !needle || `${i.word} ${i.meaning ?? ""}`.toLowerCase().includes(needle));
  }, [data, q]);

  const act = useMutation({
    mutationFn: (action: "snooze" | "remove" | "restore") =>
      post<{ cards: number }>(`/srs/${lang}/cards/manage`, { keys: [...picked], action, days: 7 }).then((r) => ({ ...r, action })),
    onSuccess: ({ action }) => {
      const n = picked.size;
      toast.success(action === "snooze" ? `${n} snoozed for a week` : action === "remove" ? `${n} removed from your reviews` : `${n} back in your reviews`);
      setPicked(new Set());
      void qc.invalidateQueries({ queryKey: ["cards", lang] });
      void qc.invalidateQueries({ queryKey: ["deck", lang] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const toggle = (key: string) => setPicked((s) => {
    const n = new Set(s);
    if (n.has(key)) n.delete(key); else n.add(key);
    return n;
  });
  const allPicked = items.length > 0 && items.every((i) => picked.has(i.key));

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-24">
      <div className="flex items-center gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to Review"><Link href="/review"><ArrowLeft /></Link></Button>
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight">Your cards</h1>
          <p className="text-sm text-muted-foreground">Snooze words for a week, or take them out of your reviews.</p>
        </div>
      </div>

      <Segmented ariaLabel="Which cards" className="w-full" value={show} onChange={setShow}
        options={[{ value: "saved", label: "Saved words" }, { value: "course", label: "From lessons" }, { value: "removed", label: "Removed" }]} />

      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search words or meanings" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        </div>
        <Button variant="outline" size="sm" className="h-11 shrink-0" disabled={!items.length}
          onClick={() => setPicked(allPicked ? new Set() : new Set(items.map((i) => i.key)))}>
          {allPicked ? "None" : "Select all"}
        </Button>
      </div>

      {show === "saved" && (
        <p className="text-xs text-muted-foreground">
          Words you save from videos, reels and chats wait here and join your reviews a few a day (change how many in Settings).
        </p>
      )}

      {isLoading || !data ? (
        <div className="space-y-2"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
      ) : !items.length ? (
        <EmptyState title={show === "removed" ? "Nothing removed" : q ? "No matches" : "No cards here yet"} />
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y">
            {items.map((i) => {
              const on = picked.has(i.key);
              return (
                <li key={i.key}>
                  <button type="button" aria-pressed={on} onClick={() => toggle(i.key)}
                    className={cn("flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-muted/50", on && "bg-primary-soft/60")}>
                    <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-lg border-2",
                      on ? "border-primary bg-primary text-primary-foreground" : "border-border")}>
                      {on && <Check className="size-4" strokeWidth={3} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold" lang={lang}>
                        <RubyText text={i.word} lang={lang} showRomaji={false} />
                      </span>
                      {i.meaning && <span className="block truncate text-sm text-muted-foreground">{i.meaning}</span>}
                      <span className="block text-xs text-muted-foreground">{i.source} · {status(i)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {data.total > data.items.length && (
            <p className="border-t px-4 py-2 text-xs text-muted-foreground">Showing the newest {data.items.length} of {data.total}.</p>
          )}
        </Card>
      )}

      {picked.size > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 px-3 sm:bottom-6">
          <Card className="mx-auto flex max-w-2xl items-center gap-2 p-2 shadow-lg">
            <span className="whitespace-nowrap px-2 text-sm font-semibold tabular-nums">{picked.size}<span className="hidden sm:inline"> selected</span></span>
            <span className="flex-1" />
            {show === "removed" ? (
              <Button size="sm" loading={act.isPending} onClick={() => act.mutate("restore")}><RotateCcw /> Put back</Button>
            ) : (
              <>
                <Button size="sm" variant="outline" loading={act.isPending} onClick={() => act.mutate("snooze")}><Clock /> Snooze a week</Button>
                <Button size="sm" variant="outline" className="text-danger" loading={act.isPending} onClick={() => act.mutate("remove")}><Trash /> Remove</Button>
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
