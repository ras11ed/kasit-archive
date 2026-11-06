import { Buffer } from "node:buffer";
import { posix } from "node:path";
import { TextDecoder } from "node:util";
import JSZip from "jszip";
import mammoth from "mammoth";
import { load } from "cheerio";

type ConversionOptions =
  NonNullable<Parameters<typeof mammoth.convertToHtml>[1]>;

type PartKind = "header" | "footer";

export interface ExtractedDocxPart {
  partId: string;
  kind: PartKind;
  sourcePart: string;
  html: string;
  warnings: Array<{ type: string; message: string }>;
}

export interface DocxPartLimits {
  maxParts?: number;
  maxXmlBytes?: number;
}

function localName(name: string): string {
  return name.split(":").at(-1)!.toLowerCase();
}

function elements(
  document: ReturnType<typeof load>,
  name: string,
) {
  return document("*").filter(
    (_, element) =>
      "tagName" in element &&
      localName(element.tagName) === name,
  );
}

function attribute(
  attributes: Record<string, string>,
  name: string,
): string | undefined {
  const matches = Object.entries(attributes).filter(
    ([key]) => localName(key) === name,
  );

  if (matches.length > 1) {
    throw new Error(`Ambiguous XML attribute: ${name}`);
  }

  return matches[0]?.[1];
}

function packageTarget(owner: string, target: string) {
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) {
    throw new Error("Invalid internal DOCX relationship target.");
  }

  const hashPosition = target.indexOf("#");
  const rawPath = hashPosition < 0
    ? target
    : target.slice(0, hashPosition);
  const fragment = hashPosition < 0
    ? ""
    : target.slice(hashPosition);

  let decoded: string;

  try {
    decoded = decodeURIComponent(rawPath).replace(/\\/g, "/");
  } catch {
    throw new Error("Invalid encoded DOCX relationship target.");
  }

  const part = decoded
    ? posix.normalize(
        decoded.startsWith("/")
          ? decoded.slice(1)
          : posix.join(posix.dirname(owner), decoded),
      )
    : owner;

  if (
    part === ".." ||
    part.startsWith("../") ||
    part.startsWith("/") ||
    part.includes("\u0000")
  ) {
    throw new Error("DOCX relationship escapes the package.");
  }

  return { part, fragment };
}

function serializeXml(document: ReturnType<typeof load>): string {
  return document.xml().replace(
    /^\s*<\?xml[^?]*\?>\s*/,
    "",
  );
}

async function readXml(
  zip: JSZip,
  name: string,
  maxXmlBytes: number,
): Promise<string> {
  const file = zip.file(name);

  if (!file) {
    throw new Error(`Missing DOCX part: ${name}`);
  }

  const bytes = await file.async("uint8array");

  if (bytes.byteLength > maxXmlBytes) {
    throw new Error(`DOCX XML part exceeds its size limit: ${name}`);
  }

  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe
    ? "utf-16le"
    : bytes[0] === 0xfe && bytes[1] === 0xff
      ? "utf-16be"
      : "utf-8";

  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

function combinedRelationships(
  mainXml: string,
  partXml: string | null,
  owner: string,
): string {
  const part = load(
    partXml ??
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>',
    { xmlMode: true },
  );

  const root = part.root().children().first();

  if (
    !root.length ||
    localName(root.get(0)!.tagName) !== "relationships"
  ) {
    throw new Error("Invalid header/footer relationships.");
  }

  const ids = new Set<string>();

  for (const element of elements(part, "relationship").toArray()) {
    const relationship = part(element);
    const id = relationship.attr("Id");
    const target = relationship.attr("Target");

    if (!id || !target || ids.has(id)) {
      throw new Error("Invalid or duplicate header/footer relationship.");
    }

    ids.add(id);

    if (
      relationship.attr("TargetMode")?.toLowerCase() !== "external"
    ) {
      const resolved = packageTarget(owner, target);

      relationship.attr(
        "Target",
        posix.relative("word", resolved.part) + resolved.fragment,
      );
    }
  }

  const main = load(mainXml, { xmlMode: true });
  let counter = 0;

  for (const element of elements(main, "relationship").toArray()) {
    let id: string;

    do {
      id = `archive-main-${++counter}`;
    } while (ids.has(id));

    ids.add(id);
    main(element).attr("Id", id);
    root.append(main(element).toString());
  }

  return serializeXml(part);
}

export async function extractDocxParts(
  data: Uint8Array,
  conversionOptions: ConversionOptions,
  limits: DocxPartLimits = {},
): Promise<ExtractedDocxPart[]> {
  const maxParts = limits.maxParts ?? 64;
  const maxXmlBytes = limits.maxXmlBytes ?? 4194304;

  for (const value of [maxParts, maxXmlBytes]) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error("DOCX part limits must be positive integers.");
    }
  }

  const zip = await JSZip.loadAsync(data);
  const documentPath = "word/document.xml";
  const relationshipsPath = "word/_rels/document.xml.rels";

  const documentXml = await readXml(
    zip,
    documentPath,
    maxXmlBytes,
  );

  const document = load(documentXml, { xmlMode: true });

  const references = document("*").filter((_, element) => {
    if (!("tagName" in element)) {
      return false;
    }

    const name = localName(element.tagName);

    return (
      (name === "headerreference" || name === "footerreference") &&
      !document(element).parents().toArray().some(
        parent => localName(parent.tagName) === "sectprchange",
      )
    );
  });

  if (references.length === 0) {
    return [];
  }

  const mainRelationshipsXml = await readXml(
    zip,
    relationshipsPath,
    maxXmlBytes,
  );

  const relationships = load(
    mainRelationshipsXml,
    { xmlMode: true },
  );

  const byId = new Map<string, {
    type: string;
    target: string;
    external: boolean;
  }>();

  for (
    const element of elements(relationships, "relationship").toArray()
  ) {
    const relationship = relationships(element);
    const id = relationship.attr("Id");
    const type = relationship.attr("Type");
    const target = relationship.attr("Target");

    if (!id || !type || !target || byId.has(id)) {
      throw new Error("Invalid or duplicate main DOCX relationship.");
    }

    byId.set(id, {
      type,
      target,
      external:
        relationship.attr("TargetMode")?.toLowerCase() === "external",
    });
  }

  const sources = new Map<string, PartKind>();

  for (const reference of references.toArray()) {
    if (!("tagName" in reference) || !("attribs" in reference)) {
      throw new Error("Invalid DOCX header/footer reference.");
    }

    const kind: PartKind =
      localName(reference.tagName) === "headerreference"
        ? "header"
        : "footer";

    const id = attribute(reference.attribs, "id");
    const relationship = id ? byId.get(id) : undefined;

    if (
      !relationship ||
      relationship.external ||
      !relationship.type.endsWith(`/${kind}`)
    ) {
      throw new Error("Header/footer reference has no valid relationship.");
    }

    const resolved = packageTarget(
      documentPath,
      relationship.target,
    );

    if (resolved.fragment) {
      throw new Error("Header/footer reference contains an unexpected fragment.");
    }

    const existing = sources.get(resolved.part);

    if (existing && existing !== kind) {
      throw new Error("DOCX part has conflicting header/footer roles.");
    }

    sources.set(resolved.part, kind);
  }

  if (sources.size > maxParts) {
    throw new Error("DOCX exceeds the header/footer part count limit.");
  }

  const counts: Record<PartKind, number> = {
    header: 0,
    footer: 0,
  };

  const result: ExtractedDocxPart[] = [];

  for (const [sourcePart, kind] of sources) {
    const partXml = await readXml(zip, sourcePart, maxXmlBytes);
    const part = load(partXml, { xmlMode: true });
    const partRoot = part.root().children().first();

    const expectedRoot = kind === "header" ? "hdr" : "ftr";

    if (
      !partRoot.length ||
      localName(partRoot.get(0)!.tagName) !== expectedRoot
    ) {
      throw new Error(`Invalid ${kind} part: ${sourcePart}`);
    }

    const virtual = load(documentXml, { xmlMode: true });
    const virtualRoot = virtual.root().children().first();
    const body = elements(virtual, "body").first();

    if (!virtualRoot.length || !body.length) {
      throw new Error("DOCX main document has no valid body.");
    }

    for (
      const [name, value] of Object.entries(
        partRoot.get(0)!.attribs,
      )
    ) {
      if (name === "xmlns" || name.startsWith("xmlns:")) {
        const existing = virtualRoot.attr(name);

        if (existing !== undefined && existing !== value) {
          throw new Error("Conflicting DOCX namespace declarations.");
        }

        virtualRoot.attr(name, value);
      }
    }

    body.empty().append(partRoot.html() ?? "");

    const partRelationshipsPath = posix.join(
      posix.dirname(sourcePart),
      "_rels",
      `${posix.basename(sourcePart)}.rels`,
    );

    const partRelationships = zip.file(partRelationshipsPath)
      ? await readXml(zip, partRelationshipsPath, maxXmlBytes)
      : null;

    zip.file(documentPath, serializeXml(virtual));
    zip.file(
      relationshipsPath,
      combinedRelationships(
        mainRelationshipsXml,
        partRelationships,
        sourcePart,
      ),
    );

    const derived = await zip.generateAsync({
      type: "uint8array",
      compression: "DEFLATE",
    });

    const converted = await mammoth.convertToHtml(
      { buffer: Buffer.from(derived) },
      {
        ...conversionOptions,
        externalFileAccess: false,
        includeEmbeddedStyleMap: false,
      },
    );

    const errors = converted.messages.filter(
      message => message.type === "error",
    );

    if (errors.length > 0) {
      throw new Error(
        `Failed to read ${sourcePart}: ` +
        errors.map(message => message.message).join("; "),
      );
    }

    result.push({
      partId: `${kind}-${++counts[kind]}`,
      kind,
      sourcePart,
      html: converted.value,
      warnings: converted.messages.map(message => ({
        type: message.type,
        message: message.message,
      })),
    });
  }

  return result;
}
