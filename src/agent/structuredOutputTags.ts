// Finding an agent's structured output in its text: the last <tag>…</tag>
// pair, and an optional Markdown fence around a JSON body. Used by v1's
// session stream and the 0.x run's extractStructuredOutput.

// ---------------------------------------------------------------------------
// Tag extraction — last match wins
// ---------------------------------------------------------------------------

/**
 * Find the content between the **last** `<tag>` and `</tag>` pair in text.
 * Returns `undefined` if the tag is not found.
 */
export const findLastTagContent = (
  text: string,
  tag: string,
): string | undefined => {
  const openTag = `<${tag}>`;
  const closeTag = `</${tag}>`;

  let lastContent: string | undefined;
  let searchFrom = 0;

  while (true) {
    const openIdx = text.indexOf(openTag, searchFrom);
    if (openIdx === -1) {
      break;
    }

    const contentStart = openIdx + openTag.length;
    const closeIdx = text.indexOf(closeTag, contentStart);
    if (closeIdx === -1) {
      break;
    }

    lastContent = text.slice(contentStart, closeIdx);
    searchFrom = closeIdx + closeTag.length;
  }

  return lastContent;
};

// ---------------------------------------------------------------------------
// Fence-aware unwrap (object mode only)
// ---------------------------------------------------------------------------

/**
 * Strip an optional Markdown code fence from text.
 *
 * Recognises:
 * - ` ```json\n...\n``` `
 * - ` ```\n...\n``` `
 *
 * If no fence is detected, returns the input unchanged (already trimmed by caller).
 */
export const unwrapFences = (text: string): string => {
  // Match ```json ... ``` or ``` ... ``` (with optional language hint)
  const fenced = /^```(?:json)?\s*\n(?<body>[\s\S]*?)\n\s*```\s*$/u.exec(text)
    ?.groups?.body;
  if (fenced !== undefined) {
    return fenced.trim();
  }
  return text;
};
