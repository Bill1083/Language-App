"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Copy, Flag, KeyRound, Play, RefreshCw, Server, Settings2, Trash, Users, Wand } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { toast } from "sonner";

import { ChartCard, SimpleBars } from "@/components/charts";
import { Flag as LangFlag } from "@/components/flag";
import { KanjiStage } from "@/components/kanji-stage";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, Input, Label, Select, Skeleton, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from "@/components/ui/primitives";
import { useMe } from "@/hooks/use-me";
import { del, errorMessage, get, patch, post, put } from "@/lib/api";
import { player } from "@/lib/audio";
import { LANG_CODES, LANGS } from "@/lib/languages";
import { cn, timeAgo } from "@/lib/utils";

type Config = {
  effective: Record<string, string | number | boolean>;
  voices: Record<string, Record<string, { female: string; male: string }>>;
  overrides: Record<string, unknown>;
  keys: Record<string, { set: boolean; masked: string; source: string }>;
  options: {
    llm_providers: string[]; tts_providers: string[]; stt_providers: string[];
    default_models: Record<string, Record<string, string>>; default_stt_models: Record<string, string>;
    default_fallback_models: Record<string, string>;
    google_voices: Record<string, string[]>;
  };
  registration_mode: string;
};
type TestResult = {
  ok: boolean; latency_ms?: number; error?: string; sample?: string; url?: string; transcript?: string; expected?: string; model?: string;
  backup?: boolean; failures?: string[];
};

const money = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;

function TestBadge({ r }: { r?: TestResult | null }) {
  if (!r) return null;
  return (
    <p className={cn("mt-2 rounded-xl px-3 py-2 text-sm", r.ok ? "bg-success-soft text-success" : "bg-danger-soft text-danger")}>
      {r.ok ? "✓ OK" : "✗ Failed"}
      {r.latency_ms != null && <span className="opacity-80"> · {r.latency_ms} ms</span>}
      {r.model && <span className="opacity-80"> · {r.model}</span>}
      {r.backup && <span className="opacity-80"> (backup model)</span>}
      {r.sample && <span className="block text-foreground/80">{r.sample}</span>}
      {r.transcript != null && <span className="block text-foreground/80">Heard: “{r.transcript}” (expected “{r.expected}”)</span>}
      {r.failures?.length
        ? r.failures.map((f, i) => (
            <span key={i} className={cn("block", r.ok && "text-xs text-muted-foreground")}>
              {f}
            </span>
          ))
        : r.error && <span className="block">{r.error}</span>}
    </p>
  );
}

// ------------------------------------------------------------------ usage

function UsageTab() {
  const { data } = useQuery({
    queryKey: ["admin", "usage"],
    queryFn: () => get<{
      today: number; month: number; daily_budget_per_user: number;
      by_day: { day: string; cost: number; calls: number }[];
      by_model: { provider: string; model: string; calls: number; input_tokens: number; output_tokens: number; chars: number; audio_seconds: number; cost: number; avg_latency_ms: number; failures: number }[];
      by_task: { task: string; calls: number; cost: number }[];
      by_user: { email: string; calls: number; cost: number }[];
    }>("/admin/usage?days=30"),
  });
  if (!data) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Card className="p-4"><p className="text-xs font-semibold text-muted-foreground">Today</p><p className="mt-1 text-2xl font-black tabular-nums">{money(data.today)}</p></Card>
        <Card className="p-4"><p className="text-xs font-semibold text-muted-foreground">This month</p><p className="mt-1 text-2xl font-black tabular-nums">{money(data.month)}</p></Card>
        <Card className="col-span-2 p-4 sm:col-span-1"><p className="text-xs font-semibold text-muted-foreground">Daily budget / user</p><p className="mt-1 text-2xl font-black tabular-nums">{money(data.daily_budget_per_user)}</p></Card>
      </div>
      <ChartCard title="Estimated cost per day" subtitle="Last 30 days, all users" columns={["Day", "Cost", "Calls"]}
        rows={data.by_day.map((d) => [d.day, money(d.cost), d.calls])}>
        <SimpleBars data={data.by_day} x="day" y="cost" unit=" $" labelFormat={(d) => new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short" })} />
      </ChartCard>
      <div className="space-y-2.5 md:hidden">
        {data.by_model.map((m) => (
          <Card key={`${m.provider}${m.model}`} className="p-4">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 break-words"><span className="font-semibold">{m.provider}</span> <span className="text-sm text-muted-foreground">{m.model}</span></p>
              <p className="shrink-0 font-bold tabular-nums">{money(m.cost)}</p>
            </div>
            <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
              {[
                ["Calls", m.calls],
                ["Latency", `${m.avg_latency_ms} ms`],
                ["Tokens in / out", `${m.input_tokens.toLocaleString()} / ${m.output_tokens.toLocaleString()}`],
                ["Failures", m.failures],
                ...(m.chars ? [["Characters", m.chars.toLocaleString()]] : []),
                ...(m.audio_seconds ? [["Audio", `${m.audio_seconds}s`]] : []),
              ].map(([k, v]) => (
                <div key={k as string} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className={cn("tabular-nums", k === "Failures" && !!v && "font-semibold text-danger")}>{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
        ))}
      </div>
      <Card className="hidden overflow-x-auto p-0 md:block">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>{["Provider / model", "Calls", "Tokens in/out", "Chars", "Audio", "Latency", "Fails", "Cost"].map((h) => <th key={h} className="px-3 py-2 text-left font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody>
            {data.by_model.map((m) => (
              <tr key={`${m.provider}${m.model}`} className="border-t">
                <td className="px-3 py-2"><span className="font-semibold">{m.provider}</span> <span className="text-muted-foreground">{m.model}</span></td>
                <td className="px-3 py-2 tabular-nums">{m.calls}</td>
                <td className="px-3 py-2 tabular-nums">{m.input_tokens.toLocaleString()} / {m.output_tokens.toLocaleString()}</td>
                <td className="px-3 py-2 tabular-nums">{m.chars.toLocaleString()}</td>
                <td className="px-3 py-2 tabular-nums">{m.audio_seconds}s</td>
                <td className="px-3 py-2 tabular-nums">{m.avg_latency_ms} ms</td>
                <td className={cn("px-3 py-2 tabular-nums", m.failures && "text-danger")}>{m.failures}</td>
                <td className="px-3 py-2 font-semibold tabular-nums">{money(m.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="p-4">
          <h3 className="mb-2 font-bold">By task</h3>
          {data.by_task.map((t) => <p key={t.task} className="flex justify-between border-t py-1.5 text-sm first-of-type:border-0"><span>{t.task}</span><span className="tabular-nums text-muted-foreground">{t.calls} · {money(t.cost)}</span></p>)}
        </Card>
        <Card className="p-4">
          <h3 className="mb-2 font-bold">By user</h3>
          {data.by_user.map((u) => <p key={u.email} className="flex justify-between border-t py-1.5 text-sm first-of-type:border-0"><span className="min-w-0 truncate">{u.email}</span><span className="shrink-0 pl-3 tabular-nums text-muted-foreground">{u.calls} · {money(u.cost)}</span></p>)}
        </Card>
      </div>
      <p className="text-xs text-muted-foreground">Costs are estimates from the pricing table — also set a hard spend limit in each provider&apos;s billing console.</p>
    </div>
  );
}

// ------------------------------------------------------------------ providers

function ProvidersTab() {
  const qc = useQueryClient();
  const { data: cfg } = useQuery({ queryKey: ["admin", "config"], queryFn: () => get<Config>("/admin/config") });
  const [form, setForm] = React.useState<Record<string, string | number | boolean>>({});
  const [keys, setKeys] = React.useState<Record<string, string>>({});
  const [tests, setTests] = React.useState<Record<string, TestResult | null>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  React.useEffect(() => { if (cfg) setForm(cfg.effective); }, [cfg]);

  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(form)) if (cfg && v !== cfg.effective[k]) body[k] = v;
      const keyBody = Object.fromEntries(Object.entries(keys).filter(([, v]) => v.trim()));
      if (Object.keys(keyBody).length) body.keys = keyBody;
      return put("/admin/config", body);
    },
    onSuccess: () => { toast.success("Provider settings saved — live within a few seconds."); setKeys({}); void qc.invalidateQueries({ queryKey: ["admin", "config"] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const reset = useMutation({
    mutationFn: (k: string) => put("/admin/config", { [k]: null }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin", "config"] }),
  });

  const runTest = async (key: string, path: string, body: unknown, play = false) => {
    setBusy(key);
    try {
      const r = await post<TestResult>(path, body);
      setTests((t) => ({ ...t, [key]: r }));
      if (play && r.url) void player.play(r.url);
    } catch (e) {
      setTests((t) => ({ ...t, [key]: { ok: false, error: errorMessage(e) } }));
    } finally {
      setBusy(null);
    }
  };

  if (!cfg) return <Skeleton className="h-96" />;
  const field = (k: string, label: string, placeholder?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={k}>{label}</Label>
      <div className="flex gap-1.5">
        <Input id={k} value={String(form[k] ?? "")} placeholder={placeholder} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
        {k in cfg.overrides && <Button variant="ghost" size="sm" onClick={() => reset.mutate(k)} title="Reset to .env">Reset</Button>}
      </div>
    </div>
  );
  const select = (k: string, label: string, options: string[]) => (
    <div className="space-y-1.5">
      <Label htmlFor={k}>{label}</Label>
      <Select id={k} value={String(form[k] ?? "")} onChange={(e) => setForm({ ...form, [k]: e.target.value })}>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </Select>
    </div>
  );
  const llmDefaults = cfg.options.default_models[String(form.llm_provider)] ?? {};
  const dirty = Object.entries(form).some(([k, v]) => v !== cfg.effective[k]) || Object.values(keys).some((v) => v.trim());
  return (
    <div className={cn("space-y-4", dirty && "pb-20")}>
      <Card className="space-y-4 p-5">
        <h3 className="font-bold">Language model</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          {select("llm_provider", "Provider", cfg.options.llm_providers)}
          {field("llm_base_url", "Base URL (OpenAI-compatible only)", "http://ollama:11434/v1")}
          {field("llm_model_conversation", "Conversation model (fast)", llmDefaults.conversation)}
          {field("llm_model_feedback", "Feedback model", llmDefaults.feedback)}
          {field("llm_model_content", "Lesson content model (strongest)", llmDefaults.content)}
          {field("llm_model_fallback", "Backup model when busy (“off” = none)",
            cfg.options.default_fallback_models[String(form.llm_provider)] ?? "off")}
          {field("daily_ai_budget_usd", "Daily budget per user (USD)")}
        </div>
        <div className="flex flex-wrap gap-2">
          {(["conversation", "feedback", "content"] as const).map((t) => (
            <Button key={t} variant="outline" size="sm" loading={busy === `llm-${t}`} onClick={() => runTest(`llm-${t}`, "/admin/test/llm", { task: t })}>
              <Play /> Test {t}
            </Button>
          ))}
        </div>
        {(["conversation", "feedback", "content"] as const).map((t) => <TestBadge key={t} r={tests[`llm-${t}`]} />)}
      </Card>

      <Card className="space-y-4 p-5">
        <h3 className="font-bold">Speech</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          {select("tts_provider_lesson", "TTS for lessons", cfg.options.tts_providers)}
          {select("tts_provider_conversation", "TTS for conversations", cfg.options.tts_providers)}
          {field("tts_base_url", "TTS base URL (local / OpenAI-compatible)", "http://tts:8880/v1")}
          {field("tts_azure_region", "Azure region", "westeurope")}
          {select("stt_provider", "Speech-to-text provider", cfg.options.stt_providers)}
          {field("stt_model", "STT model", cfg.options.default_stt_models[String(form.stt_provider)])}
          {field("stt_base_url", "STT base URL (local / OpenAI-compatible)", "http://stt:8000/v1")}
          <div className="flex items-center justify-between gap-4 rounded-xl border p-3">
            <div>
              <Label htmlFor="combined">Combined Gemini call</Label>
              <p className="text-xs text-muted-foreground">Transcript + feedback in one request.</p>
            </div>
            <Switch id="combined" checked={!!form.stt_combined_feedback} onCheckedChange={(c) => setForm({ ...form, stt_combined_feedback: c })} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {LANG_CODES.map((l) => (
            <Button key={l} variant="outline" size="sm" loading={busy === `stt-${l}`} onClick={() => runTest(`stt-${l}`, "/admin/test/stt", { lang: l })}>
              <Play /> STT round-trip · {LANGS[l].name}
            </Button>
          ))}
        </div>
        {LANG_CODES.map((l) => <TestBadge key={l} r={tests[`stt-${l}`]} />)}
      </Card>

      <Card className="space-y-4 p-5">
        <div>
          <h3 className="font-bold">Compare voices</h3>
          <p className="text-sm text-muted-foreground">Play two voices side by side, then make one the default for that language.</p>
        </div>
        {LANG_CODES.map((l) => <VoiceCompare key={l} lang={l} cfg={cfg} provider={String(form.tts_provider_lesson)} />)}
      </Card>

      <Card className="space-y-4 p-5">
        <div>
          <h3 className="font-bold">API keys</h3>
          <p className="text-sm text-muted-foreground">Keys from .env are used by default. Keys entered here override them and are stored in the database. Leave blank to keep.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {Object.entries(cfg.keys).filter(([p]) => p !== "local" && p !== "openai_compatible").map(([p, k]) => (
            <div key={p} className="space-y-1.5">
              <Label htmlFor={`key-${p}`} className="flex items-center gap-2">
                {p} {k.set ? <Badge tone="success">{k.masked || "set"} · {k.source}</Badge> : <Badge>not set</Badge>}
              </Label>
              <Input id={`key-${p}`} type="password" autoComplete="off" placeholder="Paste a new key" value={keys[p] ?? ""} onChange={(e) => setKeys({ ...keys, [p]: e.target.value })} />
            </div>
          ))}
        </div>
      </Card>

      {dirty && (
        // above the mobile tab bar (h-16), beside the desktop sidebar (w-60)
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t bg-background/95 backdrop-blur lg:bottom-0 lg:left-60">
          <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3 sm:px-6">
            <p className="min-w-0 flex-1 text-sm font-medium text-muted-foreground"><span className="sm:hidden">Unsaved</span><span className="hidden sm:inline">Unsaved changes</span></p>
            <Button variant="ghost" onClick={() => { setForm(cfg.effective); setKeys({}); }}>Discard</Button>
            <Button size="lg" loading={save.isPending} onClick={() => save.mutate()}>
              <Settings2 /> Save
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function VoiceCompare({ lang, cfg, provider }: { lang: (typeof LANG_CODES)[number]; cfg: Config; provider: string }) {
  const qc = useQueryClient();
  const current = cfg.voices[provider]?.[lang] ?? { female: "", male: "" };
  const options = provider === "google" ? cfg.options.google_voices[lang] : [current.female, current.male].filter(Boolean);
  const [a, setA] = React.useState(current.female);
  const [b, setB] = React.useState(current.male);
  React.useEffect(() => {
    setA(current.female);
    setB(current.male);
  }, [current.female, current.male]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const play = async (voice: string) => {
    setBusy(voice);
    try {
      const r = await post<TestResult>("/admin/test/tts", { lang, voice });
      if (r.ok && r.url) await player.play(r.url);
      else toast.error(r.error ?? "TTS failed");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const use = async (voice: string, gender: "female" | "male") => {
    const voices = { ...((cfg.overrides.voices as Record<string, unknown>) ?? {}) } as Record<string, Record<string, Record<string, string>>>;
    voices[provider] = { ...(voices[provider] ?? {}), [lang]: { ...(voices[provider]?.[lang] ?? {}), [gender]: voice } };
    try {
      await put("/admin/config", { voices });
      toast.success(`${LANGS[lang].name} ${gender} voice set to ${voice}`);
      void qc.invalidateQueries({ queryKey: ["admin", "config"] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const column = (value: string, set: (v: string) => void) => (
    <div className="flex flex-1 flex-col gap-2">
      {provider === "google" ? (
        <Select value={value} onChange={(e) => set(e.target.value)} aria-label="Voice">
          {[...new Set([value, ...options])].map((v) => <option key={v} value={v}>{v.split("-").slice(-1)[0] || v}</option>)}
        </Select>
      ) : (
        <Input value={value} onChange={(e) => set(e.target.value)} aria-label="Voice" />
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="soft" loading={busy === value} onClick={() => play(value)}><Play /> Play</Button>
        <Button size="sm" variant="ghost" onClick={() => use(value, "female")}>Female default</Button>
        <Button size="sm" variant="ghost" onClick={() => use(value, "male")}>Male default</Button>
      </div>
    </div>
  );
  return (
    <div className="rounded-xl border p-3">
      <p className="mb-2 text-sm font-semibold"><LangFlag lang={lang} /> {LANGS[lang].name} <span className="font-normal text-muted-foreground">· now {current.female} / {current.male}</span></p>
      <div className="flex flex-col gap-3 sm:flex-row">{column(a, setA)}{column(b, setB)}</div>
    </div>
  );
}

// ------------------------------------------------------------------ content

type ContentLesson = { id: number; slug: string; title: string; kind: string; status: string; version: number; edited: boolean; model_used: string | null; error: string | null; flags: number };

function LessonEditor({ id, onClose }: { id: number; onClose: () => void }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin", "lesson", id], queryFn: () => get<{ title: string; status: string; content: unknown; skeleton: unknown; error: string | null }>(`/admin/lessons/${id}`) });
  const [json, setJson] = React.useState("");
  React.useEffect(() => { if (data) setJson(JSON.stringify(data.content, null, 2)); }, [data]);
  const save = useMutation({
    mutationFn: () => put(`/admin/lessons/${id}`, { content: JSON.parse(json) }),
    onSuccess: () => { toast.success("Lesson saved"); void qc.invalidateQueries({ queryKey: ["admin"] }); onClose(); },
    onError: (e) => toast.error(e instanceof SyntaxError ? `Invalid JSON: ${e.message}` : errorMessage(e)),
  });
  const regen = useMutation({
    mutationFn: () => post(`/admin/lessons/${id}/regenerate`),
    onSuccess: () => { toast.success("Regeneration queued"); void qc.invalidateQueries({ queryKey: ["admin"] }); onClose(); },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={data?.title ?? "Lesson"} description="Edit the generated JSON directly, or regenerate it from the skeleton." className="sm:max-w-3xl">
        {!data ? <Skeleton className="h-96" /> : (
          <>
            {data.error && <p className="mb-3 rounded-xl bg-danger-soft p-3 text-sm text-danger">{data.error}</p>}
            <details className="mb-3 text-sm"><summary className="cursor-pointer font-semibold">Skeleton</summary><pre className="mt-2 overflow-auto rounded-xl bg-muted p-3 text-xs">{JSON.stringify(data.skeleton, null, 2)}</pre></details>
            <Textarea className="h-[50vh] font-mono text-xs" value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} />
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <Button variant="outline" loading={regen.isPending} onClick={() => regen.mutate()}><Wand /> Regenerate</Button>
              <Button loading={save.isPending} onClick={() => save.mutate()} disabled={!data.content}>Save edits</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "neutral" | "primary"> = { ready: "success", queued: "primary", generating: "warning", failed: "danger", pending: "neutral" };

type CheckIssue = { where: string; kind: string; detail: string; severity: "error" | "warning" };
type CheckResult = {
  checked: number;
  lessons: { id: number; title: string; cefr: string; kind: string; errors: number; warnings: number; issues: CheckIssue[] }[];
};

/** Furigana, readings and tiles across every generated Japanese lesson, with a one-click repair. */
function JapaneseCheck({ onOpen }: { onOpen: (id: number) => void }) {
  const [repairing, setRepairing] = React.useState(false);
  const { data, refetch, isFetching } = useQuery({
    queryKey: ["admin", "japanese-check"],
    queryFn: () => get<CheckResult>("/admin/japanese-check"),
    refetchInterval: repairing ? 6000 : false,
  });
  const repair = useMutation({
    mutationFn: () => post<{ queued: number }>("/admin/japanese-check/repair", {}),
    onSuccess: (r) => {
      toast.success(r.queued ? `Repairing ${r.queued} lessons in the background` : "Nothing to repair");
      setRepairing(r.queued > 0);
      setTimeout(() => setRepairing(false), 5 * 60_000);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const errors = data?.lessons.reduce((n, l) => n + l.errors, 0) ?? 0;
  const warnings = data?.lessons.reduce((n, l) => n + l.warnings, 0) ?? 0;
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-bold">Japanese check</p>
          <p className="text-sm text-muted-foreground">
            {data ? `${data.checked} lessons checked · ${errors} errors · ${warnings} warnings` : "Checking…"}
            {repairing && " · repairing…"}
          </p>
        </div>
        <Button size="sm" variant="ghost" loading={isFetching} onClick={() => void refetch()}><RefreshCw /> Check</Button>
        <Button size="sm" disabled={!errors} loading={repair.isPending} onClick={() => repair.mutate()}><Wand /> Repair</Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Errors are things a learner would see: kanji without furigana, a reading that doesn&apos;t fit the kanji, broken
        markup, tiles that don&apos;t spell the answer. Repair asks the AI to fix only those sentences and keeps a fix only
        if the visible text stays the same.
      </p>
      {!!data?.lessons.length && (
        <div className="max-h-96 divide-y overflow-y-auto rounded-xl border">
          {data.lessons.map((l) => (
            <details key={l.id} className="px-3 py-2 text-sm">
              <summary className="flex cursor-pointer items-center gap-2">
                <Badge>{l.cefr}</Badge>
                <span className="min-w-0 flex-1 truncate">{l.title}</span>
                {l.errors > 0 && <Badge tone="danger">{l.errors}</Badge>}
                {l.warnings > 0 && <Badge tone="warning">{l.warnings}</Badge>}
              </summary>
              <ul className="mt-2 space-y-1">
                {l.issues.map((i, n) => (
                  <li key={n} className={cn("break-words", i.severity === "error" ? "text-danger" : "text-muted-foreground")} lang="ja">
                    {i.detail}
                  </li>
                ))}
              </ul>
              <Button size="sm" variant="outline" className="mt-2" onClick={() => onOpen(l.id)}><Settings2 /> Open lesson</Button>
            </details>
          ))}
        </div>
      )}
    </Card>
  );
}

type ArtItem = { char: string; cefr: string; reached: boolean; meaning: string; status: string; hook: string | null; has_strokes: boolean; scene: string | null; score: number | null; note: string | null };
type ArtOverview = { auto: boolean; counts: Record<string, number>; items: ArtItem[]; total: number; spent: number; per_kanji: number | null; todo: number; todo_reached: number };

const ART_TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = { ready: "success", drawing: "warning", failed: "danger", none: "neutral" };

function KanjiArtPanel() {
  const qc = useQueryClient();
  const [open, setOpen] = React.useState<ArtItem | null>(null);
  const [search, setSearch] = React.useState("");
  const [feedback, setFeedback] = React.useState("");
  const { data } = useQuery({
    queryKey: ["admin", "kanji-art"],
    queryFn: () => get<ArtOverview>("/admin/kanji-art"),
    refetchInterval: (q) => (q.state.data?.counts.drawing ? 6000 : false),
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["admin", "kanji-art"] }); void qc.invalidateQueries({ queryKey: ["kanji-art"] }); };
  const auto = useMutation({ mutationFn: (on: boolean) => post("/admin/kanji-art/auto", { on }), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  const draw = useMutation({
    mutationFn: (body: { chars?: string[]; force?: boolean; feedback?: string }) => post<{ queued: number }>("/admin/kanji-art/draw", body),
    onSuccess: (r) => { toast.success(r.queued ? `Drawing ${r.queued} kanji in the background` : "Nothing to draw"); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const per = data?.per_kanji;
  const levels = data ? [...new Set(data.items.map((i) => i.cefr))] : [];
  const q = search.trim().toLowerCase();
  const wordMatch = (meaning: string) => meaning.toLowerCase().split(/[^a-z']+/).some((w) => w === q || (q.length > 3 && w.startsWith(q)));
  const found = q && data ? data.items.filter((i) => search.includes(i.char) || wordMatch(i.meaning)) : null;
  const openItem = (i: ArtItem) => { setFeedback(""); setOpen(i); };
  const tile = (i: ArtItem) => (
    <button key={i.char} type="button" onClick={() => openItem(i)} title={i.meaning}
      className="relative aspect-square overflow-hidden rounded-xl border bg-[#F6EFE1] text-[#2E2B33]">
      {i.scene
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={`${i.scene}&still=1`} alt={i.char} className="absolute inset-0 size-full" loading="lazy" />
        : <span className="font-jp text-3xl" lang="ja">{i.char}</span>}
      <span className={cn("absolute right-1 top-1 size-2 rounded-full",
        i.status === "ready" && i.score != null && i.score < 4 ? "bg-warning"
          : { ready: "bg-success", drawing: "bg-warning animate-pulse", failed: "bg-danger", none: "bg-muted-foreground/40" }[i.status])} />
    </button>
  );
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
          <p className="font-bold">Kanji pictures</p>
          <p className="text-sm text-muted-foreground">
            {data ? `${data.counts.ready ?? 0} of ${data.total} drawn` : "Loading…"}
            {!!data?.counts.drawing && ` · ${data.counts.drawing} drawing…`}
            {!!data?.counts.failed && ` · ${data.counts.failed} failed`}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold" htmlFor="art-auto">
          Draw automatically
          <Switch id="art-auto" checked={!!data?.auto} onCheckedChange={(c) => auto.mutate(c)} />
        </label>
        <Button size="sm" disabled={!data?.todo_reached} loading={draw.isPending} onClick={() => draw.mutate({})}><Wand /> Draw missing</Button>
      </div>
      {data && (
        <p className="text-xs text-muted-foreground">
          Spent ${data.spent.toFixed(2)} so far{per ? ` · about $${per.toFixed(3)} a kanji` : ""}.
          {per ? ` Drawing the ${data.todo_reached} reached kanji still missing ≈ $${(per * data.todo_reached).toFixed(2)}; all ${data.todo} remaining course kanji ≈ $${(per * data.todo).toFixed(2)}.` : ""}
          {" "}With automatic drawing on, pictures are drawn for the next few lessons on each learner&apos;s path (the same
          lessons that are prepared ahead), plus any kanji someone reviews without one. Each picture is checked for
          how clearly it reads and how well it lines up with the kanji, and redrawn if either is weak; an amber dot means it&apos;s still below 4/5. Tap a kanji to watch it or redraw it.
        </p>
      )}
      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a kanji: 月 or moon" aria-label="Find a kanji" />
      {found ? (
        found.length ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">{found.slice(0, 60).map(tile)}</div>
        ) : <p className="text-sm text-muted-foreground">No kanji in the course matches “{search}”.</p>
      ) : levels.map((cefr) => {
        const items = data!.items.filter((i) => i.cefr === cefr);
        return (
          <details key={cefr} className="rounded-xl border">
            <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-semibold">
              <Badge>{cefr}</Badge> {items.filter((i) => i.status === "ready").length} / {items.length} drawn
            </summary>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2 p-3">{items.map(tile)}</div>
          </details>
        );
      })}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-w-sm" title={open ? `${open.char} · ${open.cefr}` : "Kanji"}>
          {open && (
            <div className="flex flex-col items-center gap-3 text-center">
              <KanjiStage key={`${open.char}-${open.scene}`} char={open.char} className="w-64" />
              <p className="text-xl font-black">{open.meaning}</p>
              {open.hook && <p className="text-sm text-muted-foreground">{open.hook}</p>}
              {open.note && (
                <p className="text-xs text-muted-foreground">
                  {open.score != null && <span className={cn("font-semibold", open.score < 4 ? "text-warning" : "text-success")}>Score {open.score}/5 · </span>}
                  {open.note}
                </p>
              )}
              <Textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                maxLength={500}
                rows={3}
                className="text-left"
                aria-label="What should change?"
                placeholder={open.scene ? "What should change? e.g. make the right side a fisherman holding a net" : "Optional: what should the picture show?"}
              />
              <div className="flex items-center gap-2">
                <Badge tone={ART_TONE[open.status] ?? "neutral"}>{open.status}</Badge>
                <Button size="sm" variant={feedback.trim() ? "default" : "outline"} loading={draw.isPending}
                  onClick={() => { draw.mutate({ chars: [open.char], force: true, feedback: feedback.trim() || undefined }); setOpen(null); }}>
                  <RefreshCw /> {feedback.trim() ? "Redraw with this" : open.scene ? "Redraw" : "Draw"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function ContentTab() {
  const qc = useQueryClient();
  const [lang, setLang] = React.useState<string>("fr");
  const [editing, setEditing] = React.useState<number | null>(null);
  const { data } = useQuery({
    queryKey: ["admin", "content", lang],
    queryFn: () => get<{ levels: { cefr: string; units: { id: number; title: string; lessons: ContentLesson[] }[] }[]; counts: Record<string, number> }>(`/admin/content?lang=${lang}`),
    refetchInterval: 8000,
  });
  const pregen = useMutation({
    mutationFn: (body: { cefr?: string; unit_id?: number }) => post<{ queued: number }>("/admin/pregenerate", { lang, ...body }),
    onSuccess: (r) => { toast.success(`${r.queued} lessons queued`); void qc.invalidateQueries({ queryKey: ["admin", "content"] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const placement = useMutation({
    mutationFn: () => post<{ items: number }>(`/admin/placement/${lang}/regenerate`),
    onSuccess: (r) => toast.success(`Placement bank regenerated (${r.items} items)`),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select className="w-40" value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language">
          {LANG_CODES.map((l) => <option key={l} value={l}>{LANGS[l].name}</option>)}
        </Select>
        {data && Object.entries(data.counts).map(([s, n]) => <Badge key={s} tone={STATUS_TONE[s] ?? "neutral"}>{s}: {n}</Badge>)}
        <Button variant="outline" size="sm" className="ml-auto" loading={placement.isPending} onClick={() => placement.mutate()}><RefreshCw /> Placement bank</Button>
      </div>
      {lang === "ja" && <JapaneseCheck onOpen={setEditing} />}
      {lang === "ja" && <KanjiArtPanel />}
      {!data ? <Skeleton className="h-96" /> : data.levels.map((lv) => (
        <details key={lv.cefr} className="rounded-2xl border bg-card" open={lv.cefr === "A1"}>
          <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 font-bold">
            {lv.cefr === "PRE" ? "Writing systems" : lv.cefr}
            <Button size="sm" variant="ghost" className="h-10 sm:h-9" onClick={(e) => { e.preventDefault(); pregen.mutate({ cefr: lv.cefr }); }}><Wand /> Pre-generate</Button>
          </summary>
          <div className="divide-y border-t">
            {lv.units.map((u) => (
              <div key={u.id} className="px-4 py-3">
                <p className="mb-2 text-sm font-semibold text-muted-foreground">{u.title}</p>
                <div className="space-y-1">
                  {u.lessons.map((le) => (
                    <div key={le.id} className="flex items-center gap-2 text-sm">
                      <Badge tone={STATUS_TONE[le.status] ?? "neutral"}>{le.status}</Badge>
                      <span className="min-w-0 flex-1 truncate">{le.title}</span>
                      {le.edited && <Badge tone="primary">edited</Badge>}
                      {le.flags > 0 && <Badge tone="danger"><Flag className="size-3" /> {le.flags}</Badge>}
                      {le.version > 0 && <span className="hidden text-xs text-muted-foreground sm:inline">v{le.version}</span>}
                      <Button size="icon-sm" variant="ghost" className="size-10 sm:size-8" onClick={() => setEditing(le.id)} aria-label={`Open ${le.title}`}><Settings2 /></Button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </details>
      ))}
      {editing && <LessonEditor id={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

// ------------------------------------------------------------------ flags

function FlagsTab() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin", "flags"], queryFn: () => get<{ id: number; target_type: string; target_id: number; reason: string; created_at: string; user: string | null; lesson_id: number | null; context: Record<string, unknown> | null }[]>("/admin/flags") });
  const [editing, setEditing] = React.useState<number | null>(null);
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) => patch(`/admin/flags/${id}`, { status }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin", "flags"] }),
  });
  if (!data) return <Skeleton className="h-64" />;
  if (!data.length) return <EmptyState icon={<Flag />} title="No open reports">When someone taps “Report a problem”, it shows up here.</EmptyState>;
  return (
    <div className="space-y-3">
      {data.map((f) => (
        <Card key={f.id} className="p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone="danger">{f.target_type}</Badge>
            <span className="text-muted-foreground">{f.user ?? "someone"} · {timeAgo(f.created_at)}</span>
          </div>
          <p className="mt-2 font-medium">{f.reason}</p>
          {f.context && <pre className="mt-2 max-h-40 overflow-auto rounded-xl bg-muted p-3 text-xs">{JSON.stringify(f.context, null, 2)}</pre>}
          <div className="mt-3 flex flex-wrap gap-2">
            {f.lesson_id && <Button size="sm" variant="outline" onClick={() => setEditing(f.lesson_id)}><Settings2 /> Open lesson</Button>}
            <Button size="sm" variant="soft" onClick={() => setStatus.mutate({ id: f.id, status: "resolved" })}>Resolved</Button>
            <Button size="sm" variant="ghost" onClick={() => setStatus.mutate({ id: f.id, status: "dismissed" })}>Dismiss</Button>
          </div>
        </Card>
      ))}
      {editing && <LessonEditor id={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

// ------------------------------------------------------------------ users

function UsersTab() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { data: users } = useQuery({ queryKey: ["admin", "users"], queryFn: () => get<{ id: number; email: string; display_name: string; role: string; is_active: boolean; created_at: string; last_seen_at: string | null; cost_30d: number }[]>("/admin/users") });
  const { data: invites } = useQuery({ queryKey: ["admin", "invites"], queryFn: () => get<{ id: number; url: string; note: string | null; expires_at: string; used_by: string | null; status: string }[]>("/admin/invites") });
  const [note, setNote] = React.useState("");
  const invalidate = () => { void qc.invalidateQueries({ queryKey: ["admin", "users"] }); void qc.invalidateQueries({ queryKey: ["admin", "invites"] }); };
  const createInvite = useMutation({
    mutationFn: () => post<{ url: string }>("/admin/invites", { note: note || null }),
    onSuccess: (r) => { const url = `${window.location.origin}${r.url}`; void navigator.clipboard?.writeText(url).catch(() => {}); toast.success("Invite link created and copied", { description: url }); setNote(""); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const patchUser = useMutation({ mutationFn: ({ id, body }: { id: number; body: object }) => patch(`/admin/users/${id}`, body), onSuccess: invalidate, onError: (e) => toast.error(errorMessage(e)) });
  const removeUser = useMutation({ mutationFn: (id: number) => del(`/admin/users/${id}`), onSuccess: invalidate, onError: (e) => toast.error(errorMessage(e)) });
  const revoke = useMutation({ mutationFn: (id: number) => del(`/admin/invites/${id}`), onSuccess: invalidate });
  const [reset, setReset] = React.useState<{ email: string; url: string } | null>(null);
  const resetLink = useMutation({
    mutationFn: (u: { id: number; email: string }) => post<{ url: string }>(`/admin/users/${u.id}/reset-link`),
    onSuccess: (r, u) => setReset({ email: u.email, url: `${window.location.origin}${r.url}` }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const copyReset = async () => {
    try {
      await navigator.clipboard.writeText(reset!.url);
      toast.success("Copied");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it yourself.");
    }
  };
  return (
    <div className="space-y-4">
      <Card className="p-5">
        <h3 className="font-bold">Invite someone</h3>
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); createInvite.mutate(); }}>
          <Input placeholder="Note, e.g. “Mum”" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="submit" loading={createInvite.isPending}>Create link</Button>
        </form>
        <div className="mt-4 space-y-1.5">
          {invites?.map((i) => (
            <div key={i.id} className="flex items-center gap-2 text-sm">
              <Badge tone={i.status === "active" ? "success" : "neutral"}>{i.status}</Badge>
              <span className="min-w-0 flex-1 truncate">{i.note ?? "Invite"}{i.used_by && ` → ${i.used_by}`}</span>
              {i.status === "active" && (
                <>
                  <Button size="icon-sm" variant="ghost" className="size-10 sm:size-8" aria-label="Copy link" onClick={() => { void navigator.clipboard?.writeText(`${window.location.origin}${i.url}`); toast.success("Copied"); }}><Copy /></Button>
                  <Button size="icon-sm" variant="ghost" className="size-10 sm:size-8" aria-label="Revoke" onClick={() => revoke.mutate(i.id)}><Trash /></Button>
                </>
              )}
            </div>
          ))}
        </div>
      </Card>
      <div className="space-y-2.5 md:hidden">
        {users?.map((u) => (
          <Card key={u.id} className={cn("p-4", !u.is_active && "opacity-60")}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{u.display_name}</p>
                <p className="truncate text-sm text-muted-foreground">{u.email}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!u.is_active && <Badge tone="danger">disabled</Badge>}
                <Badge tone={u.role === "admin" ? "primary" : "neutral"}>{u.role}</Badge>
              </div>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Seen {u.last_seen_at ? timeAgo(u.last_seen_at) : "never"} · AI cost (30d) <span className="tabular-nums">{money(u.cost_30d)}</span>
            </p>
            {u.id !== me?.id && (
              <div className="mt-3 grid grid-cols-[1fr_1fr_auto] gap-2">
                <Button size="sm" variant="outline" className="h-10" onClick={() => patchUser.mutate({ id: u.id, body: { role: u.role === "admin" ? "user" : "admin" } })}>{u.role === "admin" ? "Make user" : "Make admin"}</Button>
                <Button size="sm" variant="outline" className="h-10" onClick={() => patchUser.mutate({ id: u.id, body: { is_active: !u.is_active } })}>{u.is_active ? "Disable" : "Enable"}</Button>
                <Button size="icon-sm" variant="outline" className="size-10 text-danger" aria-label={`Delete ${u.email}`} onClick={() => confirm(`Delete ${u.email} and all their data?`) && removeUser.mutate(u.id)}><Trash /></Button>
                {u.is_active && <Button size="sm" variant="outline" className="col-span-3 h-10" disabled={resetLink.isPending} onClick={() => resetLink.mutate(u)}><KeyRound /> Reset password</Button>}
              </div>
            )}
          </Card>
        ))}
      </div>
      <Card className="hidden overflow-x-auto p-0 md:block">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-muted text-xs text-muted-foreground"><tr>{["User", "Role", "Last seen", "AI cost (30d)", ""].map((h) => <th key={h} className="px-3 py-2 text-left font-semibold">{h}</th>)}</tr></thead>
          <tbody>
            {users?.map((u) => (
              <tr key={u.id} className={cn("border-t", !u.is_active && "opacity-50")}>
                <td className="px-3 py-2"><span className="font-semibold">{u.display_name}</span><span className="block text-xs text-muted-foreground">{u.email}</span></td>
                <td className="px-3 py-2"><Badge tone={u.role === "admin" ? "primary" : "neutral"}>{u.role}</Badge></td>
                <td className="px-3 py-2 text-muted-foreground">{u.last_seen_at ? timeAgo(u.last_seen_at) : "—"}</td>
                <td className="px-3 py-2 tabular-nums">{money(u.cost_30d)}</td>
                <td className="px-3 py-2 text-right">
                  {u.id !== me?.id && (
                    <div className="flex justify-end gap-1">
                      {u.is_active && <Button size="sm" variant="ghost" disabled={resetLink.isPending} onClick={() => resetLink.mutate(u)}>Reset password</Button>}
                      <Button size="sm" variant="ghost" onClick={() => patchUser.mutate({ id: u.id, body: { role: u.role === "admin" ? "user" : "admin" } })}>{u.role === "admin" ? "Make user" : "Make admin"}</Button>
                      <Button size="sm" variant="ghost" onClick={() => patchUser.mutate({ id: u.id, body: { is_active: !u.is_active } })}>{u.is_active ? "Disable" : "Enable"}</Button>
                      <Button size="icon-sm" variant="ghost" aria-label="Delete user" onClick={() => confirm(`Delete ${u.email} and all their data?`) && removeUser.mutate(u.id)}><Trash /></Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Dialog open={!!reset} onOpenChange={(o) => !o && setReset(null)}>
        <DialogContent title="Password reset link" description={`Send this to ${reset?.email ?? ""}. It works once, for 24 hours. Making a new link cancels this one.`}>
          <p className="select-all break-all rounded-xl bg-muted p-3 font-mono text-sm">{reset?.url}</p>
          <Button className="mt-4 w-full" onClick={() => void copyReset()}><Copy /> Copy link</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ------------------------------------------------------------------ jobs

function JobsTab() {
  const { data } = useQuery({
    queryKey: ["admin", "jobs"],
    queryFn: () => get<{ queued: number; in_progress: number; recent: { at: string; event: string; [k: string]: unknown }[]; lessons: Record<string, number> }>("/admin/jobs"),
    refetchInterval: 4000,
  });
  if (!data) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-4"><p className="text-xs font-semibold text-muted-foreground">Queued</p><p className="mt-1 text-2xl font-black">{data.queued}</p></Card>
        <Card className="p-4"><p className="text-xs font-semibold text-muted-foreground">Running</p><p className="mt-1 text-2xl font-black">{data.in_progress}</p></Card>
        <Card className="p-4 sm:col-span-2"><p className="text-xs font-semibold text-muted-foreground">Lessons</p>
          <div className="mt-2 flex flex-wrap gap-1.5">{Object.entries(data.lessons).map(([s, n]) => <Badge key={s} tone={STATUS_TONE[s] ?? "neutral"}>{s}: {n}</Badge>)}</div></Card>
      </div>
      <Card className="p-0">
        <h3 className="border-b px-4 py-3 font-bold">Recent worker events</h3>
        {data.recent.length ? (
          <ul className="divide-y text-sm">
            {data.recent.map((e, i) => {
              const { at, event, ...rest } = e;
              return (
                <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5">
                  <span className="w-20 shrink-0 text-xs text-muted-foreground">{timeAgo(at)}</span>
                  <span className={cn("min-w-0 font-semibold", event.includes("failed") && "text-danger")}>{event}</span>
                  <span className="w-full break-all text-xs text-muted-foreground sm:min-w-0 sm:flex-1 sm:truncate sm:text-sm">{Object.entries(rest).map(([k, v]) => `${k}=${String(v)}`).join(" ")}</span>
                </li>
              );
            })}
          </ul>
        ) : <p className="p-4 text-sm text-muted-foreground">No events yet.</p>}
      </Card>
    </div>
  );
}

export default function AdminPage() {
  const { data: me } = useMe();
  if (me && me.role !== "admin") {
    return <EmptyState icon={<Server />} title="Admins only"><Link href="/" className="font-semibold text-primary-strong">Back home</Link></EmptyState>;
  }
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Admin</h1>
        <p className="mt-1 text-muted-foreground">Providers, costs, content and people on this server.</p>
      </div>
      <Tabs defaultValue="usage">
        <div className="overflow-x-auto scrollbar-none">
          <TabsList className="grid w-full grid-cols-3 sm:inline-flex sm:w-auto">
            <TabsTrigger value="usage"><Activity className="size-4" /> Usage</TabsTrigger>
            <TabsTrigger value="providers"><Settings2 className="size-4" /> Providers</TabsTrigger>
            <TabsTrigger value="content"><Wand className="size-4" /> Content</TabsTrigger>
            <TabsTrigger value="flags"><Flag className="size-4" /> Reports</TabsTrigger>
            <TabsTrigger value="users"><Users className="size-4" /> Users</TabsTrigger>
            <TabsTrigger value="jobs"><Server className="size-4" /> Jobs</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="usage" className="mt-5"><UsageTab /></TabsContent>
        <TabsContent value="providers" className="mt-5"><ProvidersTab /></TabsContent>
        <TabsContent value="content" className="mt-5"><ContentTab /></TabsContent>
        <TabsContent value="flags" className="mt-5"><FlagsTab /></TabsContent>
        <TabsContent value="users" className="mt-5"><UsersTab /></TabsContent>
        <TabsContent value="jobs" className="mt-5"><JobsTab /></TabsContent>
      </Tabs>
    </div>
  );
}
