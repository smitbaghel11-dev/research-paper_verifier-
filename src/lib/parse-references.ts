// Split a free-form bibliography blob into individual references.
// Heuristics: prefer numbered markers ([1], 1., (1)) at line starts;
// otherwise split on blank lines.

export function parseReferences(input: string): string[] {
  if (!input) return [];
  const text = input.replace(/\r\n/g, "\n").trim();
  if (!text) return [];

  // Numbered-entry split: capture from one marker to the next.
  const numbered = text.match(/(?:^|\n)\s*(?:\[\d+\]|\(\d+\)|\d+\.)\s+[\s\S]+?(?=(?:\n\s*(?:\[\d+\]|\(\d+\)|\d+\.)\s)|\s*$)/g);
  if (numbered && numbered.length >= 2) {
    return numbered
      .map((r) => r.replace(/^\s*(?:\[\d+\]|\(\d+\)|\d+\.)\s+/, "").replace(/\s+/g, " ").trim())
      .filter((r) => r.length >= 10);
  }

  // Blank-line split.
  const blocks = text
    .split(/\n\s*\n+/)
    .map((b) => b.replace(/\s+/g, " ").trim())
    .filter((b) => b.length >= 10);
  if (blocks.length >= 2) return blocks;

  // Fall back to per-line.
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length >= 10);
}
