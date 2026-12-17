type Unit = {
  unitId: string;
  content: string;
  reference?: { pageNumber?: number };
};

// Ignore PDF layout controls, empty formatting and image placeholders, but keep
// digits, Arabic, mathematical symbols and table values.
export function hasText(value: string) {
  return (
    value.replace(
      /!\[[^\]]*\]\([^)]*\)|<\/?[a-z][^>]*>|&(?:nbsp|#160);|[\s\p{Cf}\u0000-\u001f]/giu,
      "",
    ).length > 0
  );
}

export function emptyPages(units: Unit[], edits: Record<string, string> = {}) {
  return units.flatMap((unit, i) =>
    hasText(edits[unit.unitId] ?? unit.content)
      ? []
      : [unit.reference?.pageNumber ?? i + 1],
  );
}
