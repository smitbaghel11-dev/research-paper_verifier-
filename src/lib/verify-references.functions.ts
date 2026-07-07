import { createServerFn } from "@tanstack/react-start";

export type VerifyResult = {
  reference: string; // Original reference or title provided
  status: "found" | "not_found" | "error";
  isFakeAI?: boolean;
  match?: {
    title?: string;
    authors?: string;
    year?: string | number;
    doi?: string;
    link?: string;
    venue?: string;
  };
  error?: string;
};

// 1. Crossref API is used first for raw references. It's incredibly fast and accurate.
// If a reference doesn't exist here, it's highly likely to be a fake AI hallucination.
async function checkCrossref(reference: string) {
  try {
    const url = `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(reference)}&select=title,author,URL,DOI,score,container-title,issued&rows=3`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = await res.json();
    const items = json?.message?.items || [];
    if (items.length === 0) return null;

    const bestMatch = items[0];
    // Crossref score heuristic: high scores mean it matched the bibliographic string well.
    // If the score is too low, it might be a fuzzy match on common words.
    if (!bestMatch.score || bestMatch.score < 40) return null;

    const title = bestMatch.title?.[0];
    const authors = bestMatch.author
      ? bestMatch.author.map((a: any) => `${a.given || ""} ${a.family || ""}`.trim()).join(", ")
      : undefined;
    
    // Extract year safely from parts array
    let year: number | undefined = undefined;
    const dateParts = bestMatch.issued?.["date-parts"]?.[0];
    if (dateParts && dateParts.length > 0) {
      year = dateParts[0];
    }

    return {
      title,
      authors,
      doi: bestMatch.DOI,
      link: bestMatch.URL,
      venue: bestMatch["container-title"]?.[0],
      year,
      score: bestMatch.score,
    };
  } catch (e) {
    console.error("Crossref Error:", e);
    return null;
  }
}

// 2. Firecrawl Google Scholar search
// We now search with intitle:"" to strictly find the exact paper and prevent false positives.
async function searchScholar(title: string, author?: string): Promise<VerifyResult["match"] | null> {
  const apiKey = process.env.FIRECRAWL_API_KEY;
  if (!apiKey) throw new Error("FIRECRAWL_API_KEY is not configured");

  let query = `intitle:"${title}"`;
  if (author) {
    // Just use the first word of the author's name to be safe, or exact if small.
    const firstAuthor = author.split(',')[0].trim();
    if (firstAuthor) {
      query += ` author:"${firstAuthor}"`;
    }
  }

  const url = `https://scholar.google.com/scholar?hl=en&q=${encodeURIComponent(query)}`;

  const { default: Firecrawl } = await import("@mendable/firecrawl-js");
  const firecrawl = new Firecrawl({ apiKey });

  const result = await firecrawl.scrape(url, {
    onlyMainContent: true,
    formats: [
      {
        type: "json",
        prompt:
          "Extract the FIRST organic Google Scholar search result on this page. Return JSON with fields: title (string), authors (string, comma separated), year (string or number, 4 digits), venue (string, journal/conference), link (string, the main result URL), doi (string if visible, else empty). If there are no results, return null for every field.",
      },
    ],
  });

  const json =
    (result as { json?: Record<string, unknown> }).json ??
    (result as { data?: { json?: Record<string, unknown> } }).data?.json;

  if (!json || typeof json !== "object") return null;
  const resultTitle = typeof json.title === "string" ? json.title.trim() : "";
  if (!resultTitle) return null;
  
  return {
    title: resultTitle,
    authors: typeof json.authors === "string" ? json.authors : undefined,
    year: (json.year as string | number | undefined) || undefined,
    venue: typeof json.venue === "string" ? json.venue : undefined,
    link: typeof json.link === "string" ? json.link : undefined,
    doi: typeof json.doi === "string" && json.doi ? json.doi : undefined,
  };
}

function normalize(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleSimilarity(a: string, b: string): number {
  const aw = new Set(normalize(a).split(" ").filter((w) => w.length > 3));
  const bw = new Set(normalize(b).split(" ").filter((w) => w.length > 3));
  if (aw.size === 0 || bw.size === 0) return 0;
  let inter = 0;
  for (const w of aw) if (bw.has(w)) inter++;
  return inter / Math.max(aw.size, bw.size);
}

export const verifyReference = createServerFn({ method: "POST" })
  .validator((input: { reference?: string; title?: string; author?: string }) => {
    if (!input) throw new Error("Invalid input");
    if (!input.reference && !input.title) {
      throw new Error("Must provide either a raw reference or a specific title");
    }
    return {
      reference: input.reference?.trim().slice(0, 1000),
      title: input.title?.trim().slice(0, 500),
      author: input.author?.trim().slice(0, 200),
    };
  })
  .handler(async ({ data }): Promise<VerifyResult> => {
    try {
      const originalInput = data.reference || data.title || "";

      // Path A: Single Paper (Title + Author explicitly provided)
      if (data.title) {
        const match = await searchScholar(data.title, data.author);
        if (!match || !match.title) {
          return { reference: originalInput, status: "not_found", isFakeAI: true };
        }
        
        const sim = titleSimilarity(data.title, match.title);
        if (sim < 0.3) {
          return { reference: originalInput, status: "not_found", match, isFakeAI: true };
        }

        return { reference: originalInput, status: "found", match, isFakeAI: false };
      }
      
      // Path B: Bulk Reference Parsing
      if (data.reference) {
        // Step 1: Validate against Crossref.
        const crossrefData = await checkCrossref(data.reference);
        
        if (crossrefData && crossrefData.title) {
          // If Crossref found it, we have the true canonical title.
          // Now search Scholar to grab the Scholar link and confirm.
          const scholarMatch = await searchScholar(crossrefData.title, crossrefData.authors);
          
          return {
            reference: data.reference,
            status: "found",
            isFakeAI: false,
            match: {
              // Merge Crossref and Scholar data, prefer Scholar link.
              title: crossrefData.title,
              authors: scholarMatch?.authors || crossrefData.authors,
              year: crossrefData.year,
              doi: crossrefData.doi,
              venue: crossrefData.venue,
              link: scholarMatch?.link || crossrefData.link,
            }
          };
        } else {
          // If Crossref didn't find it, it's highly suspicious.
          // Try a last-ditch effort on Scholar with the raw text, but mark it likely fake.
          return {
            reference: data.reference,
            status: "not_found",
            isFakeAI: true,
          };
        }
      }

      return { reference: originalInput, status: "not_found" };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return { reference: data.reference || data.title || "", status: "error", error: message };
    }
  });
