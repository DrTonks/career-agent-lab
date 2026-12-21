/** A literal mention can support a label, but cannot establish proficiency. */
export function mentionsSkill(text: string, skill: string): boolean {
  const name = skill.normalize("NFKC").trim().toLowerCase();
  if (!name) return false;
  const haystack = text.normalize("NFKC").toLowerCase();
  const versioned =
    /^(?:vue|react|python|java|c\+\+|angular|php|html|css)$/.test(name);
  for (
    let i = haystack.indexOf(name);
    i !== -1;
    i = haystack.indexOf(name, i + 1)
  ) {
    // Keep Chinese prose adjacent to a technology name. Treat ASCII identifier
    // fragments (JavaScript, Django, MySQL) and C's suffixes as part of a token.
    if (/^[a-z0-9_]/.test(name) && /[a-z0-9_]/.test(haystack[i - 1] ?? ""))
      continue;
    let end = i + name.length;
    if (
      name === "c" &&
      (haystack.startsWith("++", end) || haystack[end] === "#")
    )
      continue;
    if (versioned)
      end += haystack.slice(end).match(/^\d+(?:\.\d+)*/)?.[0].length ?? 0;
    if (/[a-z0-9_+#]$/.test(name) && /[a-z0-9_]/.test(haystack[end] ?? ""))
      continue;
    return true;
  }
  return false;
}
