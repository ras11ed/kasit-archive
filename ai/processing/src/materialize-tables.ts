export function materializeTables(
  markdown: string,
  tables: readonly unknown[],
): string {
  const patches: Array<{
    start: number;
    end: number;
    content: string;
  }> = [];

  const seenIds = new Set<string>();

  for (const value of tables) {
    if (typeof value !== "object" || value === null) {
      throw new Error("Invalid OCR table.");
    }

    const table = value as Record<string, unknown>;

    if (
      typeof table.id !== "string" ||
      !table.id.trim() ||
      typeof table.content !== "string"
    ) {
      throw new Error("Table ID and content are required.");
    }

    if (table.format !== "markdown" && table.format !== "html") {
      throw new Error("Only Markdown and HTML tables are supported.");
    }

    if (
      table.format === "html" &&
      table.content.trim() &&
      !/<table\b/i.test(table.content)
    ) {
      throw new Error("HTML table content must contain a table.");
    }

    const id = table.id;

    const content = table.content.trim()
      ? table.format === "html"
        ? `\n\n${table.content}\n\n`
        : table.content
      : "\n\n> تعذّر استخراج محتوى هذا الجدول. يجب الرجوع إلى الأصل وإدخال محتواه أثناء المراجعة.\n\n";
    if (seenIds.has(id)) {
      throw new Error(`Duplicate table ID: ${id}`);
    }

    seenIds.add(id);

    const references = [
      `[${id}](${id})`,
      `[${id}]\\(${id}\\)`,
    ];

    let match:
      | { start: number; end: number; content: string }
      | undefined;

    for (const reference of references) {
      const start = markdown.indexOf(reference);

      if (start === -1) {
        continue;
      }

      if (
        match ||
        markdown.indexOf(reference, start + 1) !== -1
      ) {
        throw new Error(`Repeated table reference: ${id}`);
      }

      match = {
        start,
        end: start + reference.length,
        content,
      };
    }

    if (!match) {
      throw new Error(`Missing table reference: ${id}`);
    }

    patches.push(match);
  }

  // Replace from the end so earlier positions stay valid.
  patches.sort((a, b) => b.start - a.start);

  let result = markdown;

  for (const patch of patches) {
    result =
      result.slice(0, patch.start) +
      patch.content +
      result.slice(patch.end);
  }

  return result;
}
