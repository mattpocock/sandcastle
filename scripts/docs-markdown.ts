// Scanning a docs page's Markdown, line by line: which lines are prose (not
// inside a fenced code block) and which are headings, the links on a line and
// the docs pages they point at, and the inline code spans on a line. Prose is
// one paragraph per line, so no link or code span crosses a line.

export interface Line {
  /** 1-based. */
  readonly number: number;
  readonly text: string;
  readonly heading: number | undefined;
}

/** A page's lines outside fenced code blocks, each with its heading level. */
export const proseLinesOf = (markdown: string): Line[] => {
  const lines: Line[] = [];
  let fence: string | undefined;
  for (const [index, text] of markdown.split("\n").entries()) {
    const marker = /^\s*(?<fence>`{3,}|~{3,})/u.exec(text)?.groups?.fence;
    if (fence !== undefined) {
      if (
        marker !== undefined &&
        marker.startsWith(fence.charAt(0)) &&
        marker.length >= fence.length
      ) {
        fence = undefined;
      }
      continue;
    }
    if (marker !== undefined) {
      fence = marker;
      continue;
    }
    const hashes = /^(?<hashes>#{1,6}) /u.exec(text)?.groups?.hashes;
    lines.push({ number: index + 1, text, heading: hashes?.length });
  }
  return lines;
};

export interface Link {
  readonly start: number;
  readonly end: number;
  readonly href: string;
}

const linkPattern =
  /(?<!!)\[(?:`[^`]*`|[^\]`])*\]\((?<href>[^)\s]*)(?:\s+"[^"]*")?\)/gu;

export const linksOf = (text: string): Link[] =>
  [...text.matchAll(linkPattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    href: match.groups?.href ?? "",
  }));

/** `./run.md#run` -> `{ slug: "run", anchor: "run" }`; undefined for any other link. */
export const targetOf = (
  href: string,
):
  | { readonly slug: string; readonly anchor: string | undefined }
  | undefined => {
  const groups = /^(?:\.\/)?(?<slug>[\w-]+)\.md(?:#(?<anchor>.*))?$/u.exec(
    href,
  )?.groups;
  return groups?.slug === undefined
    ? undefined
    : { slug: groups.slug, anchor: groups.anchor };
};

/** Inline code spans: their text and where they start. */
export const codeSpansOf = (
  text: string,
): { readonly start: number; readonly code: string }[] =>
  [...text.matchAll(/(?<ticks>`+)(?<code>.+?)\k<ticks>(?!`)/gu)].map(
    (match) => ({
      start: match.index,
      code: (match.groups?.code ?? "").trim(),
    }),
  );
