import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { toast } from "sonner";
import { Download, AlertTriangle, CheckCircle2 } from "lucide-react";

import { parseReferences } from "@/lib/parse-references";
import { verifyReference, type VerifyResult } from "@/lib/verify-references.functions";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Scholar Verify — Check Report References Against Google Scholar" },
      {
        name: "description",
        content:
          "Paste a bibliography or upload a report PDF and instantly verify every reference against Google Scholar.",
      },
      { property: "og:title", content: "Scholar Verify" },
      {
        property: "og:description",
        content: "Verify academic references against Google Scholar in one click.",
      },
    ],
  }),
  component: Index,
});

type Row = VerifyResult & { id: string; pending?: boolean };

function Index() {
  const verify = useServerFn(verifyReference);
  const [text, setText] = useState("");
  
  // Single paper inputs
  const [singleTitle, setSingleTitle] = useState("");
  const [singleAuthor, setSingleAuthor] = useState("");

  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => parseReferences(text), [text]);

  async function handlePdf(file: File) {
    try {
      toast.info("Extracting text from PDF…");
      const { extractPdfText, extractReferencesSection } = await import(
        "@/lib/extract-pdf-text"
      );
      const raw = await extractPdfText(file);
      const refs = extractReferencesSection(raw);
      setText(refs);
      toast.success("PDF parsed. Review the references below.");
    } catch (e) {
      toast.error("Couldn't read this PDF.");
      console.error(e);
    }
  }

  async function runSingleVerification() {
    if (!singleTitle.trim()) {
      toast.error("Please enter a paper title.");
      return;
    }
    setRunning(true);
    setProgress(0);
    
    const id = `single-${Date.now()}`;
    const initialRow: Row = {
      id,
      reference: `Title: ${singleTitle} | Author: ${singleAuthor || "Unknown"}`,
      status: "not_found",
      pending: true,
    };
    
    setRows([initialRow]);
    
    try {
      const res = await verify({ data: { title: singleTitle, author: singleAuthor } });
      setRows([{ ...initialRow, ...res, pending: false }]);
      setProgress(100);
      toast.success("Verification complete.");
    } catch (e) {
      setRows([{
        ...initialRow,
        status: "error",
        error: e instanceof Error ? e.message : String(e),
        pending: false,
      }]);
      toast.error("An error occurred during verification.");
    } finally {
      setRunning(false);
    }
  }

  async function runVerification() {
    if (parsed.length === 0) {
      toast.error("No references detected. Paste or upload a bibliography first.");
      return;
    }
    setRunning(true);
    setProgress(0);
    const initial: Row[] = parsed.map((reference, i) => ({
      id: `${i}-${reference.slice(0, 24)}`,
      reference,
      status: "not_found",
      pending: true,
    }));
    setRows(initial);

    // Concurrency is 3
    const concurrency = 3;
    let completed = 0;
    let cursor = 0;

    async function worker() {
      while (cursor < initial.length) {
        const idx = cursor++;
        const row = initial[idx];
        try {
          const res = await verify({ data: { reference: row.reference } });
          setRows((prev) => {
            const next = [...prev];
            next[idx] = { ...next[idx], ...res, pending: false };
            return next;
          });
        } catch (e) {
          setRows((prev) => {
            const next = [...prev];
            next[idx] = {
              ...next[idx],
              status: "error",
              error: e instanceof Error ? e.message : String(e),
              pending: false,
            };
            return next;
          });
        }
        completed++;
        setProgress(Math.round((completed / initial.length) * 100));
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, initial.length) }, () => worker()),
    );
    setRunning(false);
    toast.success("Verification complete.");
  }

  const summary = useMemo(() => {
    const found = rows.filter((r) => r.status === "found").length;
    const missing = rows.filter((r) => r.status === "not_found" && !r.pending).length;
    const errored = rows.filter((r) => r.status === "error").length;
    return { found, missing, errored };
  }, [rows]);

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-md bg-primary text-primary-foreground font-bold">
              SV
            </div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">Scholar Verify</h1>
              <p className="text-xs text-muted-foreground">
                Detect fake AI references and verify against Google Scholar
              </p>
            </div>
          </div>
          <a
            href="/api/public/download-codebase"
            download="scholar-verify-codebase.zip"
          >
            <Button variant="outline" size="sm" className="gap-2">
              <Download className="h-4 w-4" />
              Download code
            </Button>
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-10">
        <section className="mb-8">
          <h2 className="text-3xl font-semibold tracking-tight">
            Verify every reference in your report
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Check if citations exist on Google Scholar. Ideal for catching hallucinated AI references. You can check a single paper, paste a full bibliography, or upload a PDF report.
          </p>
        </section>

        <Card className="p-6">
          <Tabs defaultValue="single">
            <TabsList>
              <TabsTrigger value="single">Single Paper</TabsTrigger>
              <TabsTrigger value="paste">Paste Bibliography</TabsTrigger>
              <TabsTrigger value="pdf">Upload PDF</TabsTrigger>
            </TabsList>

            <TabsContent value="single" className="mt-4">
              <div className="flex flex-col gap-4 max-w-xl">
                <div className="space-y-2">
                  <Label htmlFor="title">Paper Title <span className="text-destructive">*</span></Label>
                  <Input 
                    id="title" 
                    placeholder="e.g. Attention is all you need" 
                    value={singleTitle}
                    onChange={(e) => setSingleTitle(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="author">Author Name (Optional)</Label>
                  <Input 
                    id="author" 
                    placeholder="e.g. Ashish Vaswani" 
                    value={singleAuthor}
                    onChange={(e) => setSingleAuthor(e.target.value)}
                  />
                </div>
                
                <div className="mt-2 pt-4 border-t border-border flex justify-end">
                  <Button onClick={runSingleVerification} disabled={running || !singleTitle.trim()}>
                    {running ? "Verifying…" : "Verify Single Paper"}
                  </Button>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="paste" className="mt-4">
              <Textarea
                placeholder={`Paste your bibliography here. Examples:\n\n[1] Smith, J. (2020). A study of things. Journal of Things, 12(3), 45-67.\n[2] Doe, A., & Roe, B. (2019). Another paper. Proceedings of XYZ.`}
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="min-h-[220px] font-mono text-xs"
              />
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
                <div className="text-sm text-muted-foreground">
                  {parsed.length} reference{parsed.length === 1 ? "" : "s"} detected
                </div>
                <Button onClick={runVerification} disabled={running || parsed.length === 0}>
                  {running ? "Verifying…" : "Verify references"}
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="pdf" className="mt-4">
              <div className="flex flex-col items-start gap-3">
                <input
                  ref={fileInput}
                  type="file"
                  accept="application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handlePdf(f);
                  }}
                />
                <Button variant="secondary" onClick={() => fileInput.current?.click()}>
                  Choose PDF…
                </Button>
                <p className="text-xs text-muted-foreground">
                  We extract text in your browser and try to isolate the References
                  section. Review it below before verifying.
                </p>
                {text && (
                  <Textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    className="min-h-[180px] font-mono text-xs"
                  />
                )}
                
                {text && (
                  <div className="w-full mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
                    <div className="text-sm text-muted-foreground">
                      {parsed.length} reference{parsed.length === 1 ? "" : "s"} detected
                    </div>
                    <Button onClick={runVerification} disabled={running || parsed.length === 0}>
                      {running ? "Verifying…" : "Verify references"}
                    </Button>
                  </div>
                )}
              </div>
            </TabsContent>
          </Tabs>

          {running && (
            <div className="mt-4">
              <Progress value={progress} />
            </div>
          )}
        </Card>

        {rows.length > 0 && (
          <section className="mt-10">
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <h3 className="text-xl font-semibold">Results</h3>
              <Badge variant="default" className="bg-green-600 hover:bg-green-700">{summary.found} Valid</Badge>
              <Badge variant="destructive">{summary.missing} Suspicious / Fake</Badge>
              {summary.errored > 0 && (
                <Badge variant="secondary">{summary.errored} Errors</Badge>
              )}
            </div>

            <div className="space-y-3">
              {rows.map((row) => (
                <ResultCard key={row.id} row={row} />
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function ResultCard({ row }: { row: Row }) {
  let statusLabel = row.pending ? "Searching…" : "Unknown";
  let statusVariant: "default" | "destructive" | "secondary" = "secondary";
  
  if (!row.pending) {
    if (row.status === "found") {
      statusLabel = "Valid Reference";
      statusVariant = "default";
    } else if (row.status === "not_found") {
      statusLabel = row.isFakeAI ? "Hallucinated / Fake" : "Not Found";
      statusVariant = "destructive";
    } else if (row.status === "error") {
      statusLabel = "Error";
      statusVariant = "secondary";
    }
  }

  return (
    <Card className="p-4 relative overflow-hidden">
      {/* Visual indicator bar on the left side */}
      <div className={`absolute left-0 top-0 bottom-0 w-1 ${
        row.pending ? 'bg-muted-foreground' : 
        row.status === "found" ? 'bg-green-500' : 
        row.status === "not_found" ? 'bg-red-500' : 'bg-orange-500'
      }`} />
      
      <div className="flex items-start justify-between gap-3 pl-2">
        <p className="text-sm text-foreground font-medium">{row.reference}</p>
        <Badge 
          variant={statusVariant} 
          className={`shrink-0 flex items-center gap-1 ${row.status === 'found' ? 'bg-green-600 hover:bg-green-700' : ''}`}
        >
          {row.status === "found" && <CheckCircle2 className="w-3 h-3" />}
          {row.status === "not_found" && <AlertTriangle className="w-3 h-3" />}
          {statusLabel}
        </Badge>
      </div>

      {row.match && (
        <div className="mt-3 ml-2 rounded-md border border-border bg-muted/30 p-3 text-sm">
          <div className="font-medium">{row.match.title}</div>
          <div className="mt-1 text-xs text-muted-foreground">
            {[row.match.authors, row.match.venue, row.match.year]
              .filter(Boolean)
              .join(" · ")}
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-xs">
            {row.match.link && (
              <a
                href={row.match.link}
                target="_blank"
                rel="noreferrer"
                className="text-primary underline underline-offset-2 flex items-center gap-1 font-medium"
              >
                View on Google Scholar
              </a>
            )}
            {row.match.doi && (
              <a
                href={`https://doi.org/${row.match.doi.replace(/^https?:\/\/doi\.org\//, "")}`}
                target="_blank"
                rel="noreferrer"
                className="text-primary underline underline-offset-2"
              >
                DOI: {row.match.doi}
              </a>
            )}
          </div>
        </div>
      )}

      {row.error && (
        <p className="mt-2 ml-2 text-xs text-destructive">{row.error}</p>
      )}
      
      {row.isFakeAI && row.status === "not_found" && (
        <p className="mt-2 ml-2 text-xs text-destructive flex items-center gap-1 bg-destructive/10 p-2 rounded-md w-fit">
          <AlertTriangle className="w-4 h-4" />
          No Crossref record or Google Scholar match found. This may be an AI hallucinated reference.
        </p>
      )}
    </Card>
  );
}
