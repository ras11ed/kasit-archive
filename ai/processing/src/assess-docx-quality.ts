import { createHash } from "node:crypto";
import { posix } from "node:path";
import { TextDecoder } from "node:util";
import { isDeepStrictEqual } from "node:util";
import JSZip from "jszip";
import { load } from "cheerio";
import type { processFile } from "./process-file.js";

type DocxResult = Extract<
  Awaited<ReturnType<typeof processFile>>,
  { kind: "docx" }
>;

interface QualityCheck {
  id: string;
  status: "passed" | "failed" | "not_checked";
  description: string;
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
    throw new Error("Ambiguous XML attribute.");
  }

  return matches[0]?.[1];
}

function normalize(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

function rootNodes(document: ReturnType<typeof load>) {
  return document.root().contents().toArray();
}

type XmlNode = ReturnType<typeof rootNodes>[number];

function xmlText(xml: string): string {
  const document = load(xml, { xmlMode: true });
  const pieces: string[] = [];

  function visit(node: XmlNode): void {
    if (!("tagName" in node)) return;

    const name = localName(node.tagName);

    if (name === "t") {
      pieces.push(document(node).text());
      return;
    }

    if (["tab", "br", "cr"].includes(name)) {
      pieces.push(" ");
    }

    for (const child of node.children) {
      visit(child);
    }

    if (name === "p" || name === "tc") {
      pieces.push(" ");
    }
  }

  for (const node of rootNodes(document)) {
    visit(node);
  }

  return normalize(pieces.join(""));
}

function htmlText(html: string): string {
  const document = load(html, {}, false);

  document("script, style, template, noscript").remove();
  document("br").replaceWith(" ");
  document("p, h1, h2, h3, h4, h5, h6, li, td, th, div")
    .append(" ");

  return normalize(document.root().text());
}

function xmlTables(xml: string): number[][] {
  const document = load(xml, { xmlMode: true });

  return elements(document, "tbl").toArray().map(table =>
    document(table).children().toArray()
      .filter(row =>
        "tagName" in row &&
        localName(row.tagName) === "tr",
      )
      .map(row =>
        document(row).children().toArray().filter(cell =>
          "tagName" in cell &&
          localName(cell.tagName) === "tc",
        ).length,
      ),
  );
}

function htmlTables(html: string): number[][] {
  const document = load(html, {}, false);

  return document("table").toArray().map(table =>
    document(table).find("tr").toArray()
      .filter(row =>
        document(row).closest("table").get(0) === table,
      )
      .map(row => document(row).children("td, th").length),
  );
}

async function readXml(zip: JSZip, name: string) {
  const file = zip.file(name);

  if (!file) {
    throw new Error("Missing DOCX XML part.");
  }

  const bytes = await file.async("uint8array");

  if (bytes.byteLength > 4194304) {
    throw new Error("DOCX XML part exceeds audit limit.");
  }

  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe
    ? "utf-16le"
    : bytes[0] === 0xfe && bytes[1] === 0xff
      ? "utf-16be"
      : "utf-8";

  return new TextDecoder(encoding, { fatal: true })
    .decode(bytes);
}

function internalTarget(target: string): string {
  const decoded = decodeURIComponent(target)
    .replace(/\\/g, "/");

  if (
    !decoded ||
    /^[a-z][a-z0-9+.-]*:/i.test(decoded) ||
    /[#?\u0000]/.test(decoded)
  ) {
    throw new Error("Invalid DOCX relationship target.");
  }

  const resolved = posix.normalize(
    decoded.startsWith("/")
      ? decoded.slice(1)
      : posix.join("word", decoded),
  );

  if (
    resolved === ".." ||
    resolved.startsWith("../") ||
    resolved.startsWith("/")
  ) {
    throw new Error("DOCX relationship escapes package.");
  }

  return resolved;
}

export async function assessDocxQuality(
  result: DocxResult,
  originalData: Uint8Array,
) {
  const sourceSha256 = createHash("sha256")
    .update(originalData)
    .digest("hex");

  if (
    sourceSha256 !== result.document.source.sha256 ||
    originalData.byteLength !== result.document.source.sizeBytes
  ) {
    throw new Error("Quality assessment source does not match.");
  }

  const checks: QualityCheck[] = [];

  function add(
    id: string,
    passed: boolean,
    description: string,
  ) {
    checks.push({
      id,
      status: passed ? "passed" : "failed",
      description,
    });
  }

  try {
    const zip = await JSZip.loadAsync(originalData);
    const bodyXml = await readXml(zip, "word/document.xml");
    const body = load(bodyXml, { xmlMode: true });
    const content = result.document.content;

    const expectedParts = new Map<string, string>();

    const references = body("*").filter((_, element) => {
      if (!("tagName" in element)) return false;

      const name = localName(element.tagName);

      return (
        ["headerreference", "footerreference"].includes(name) &&
        !body(element).parents().toArray().some(parent =>
          "tagName" in parent &&
          localName(parent.tagName) === "sectprchange",
        )
      );
    });

    if (references.length > 0) {
      const relationships = load(
        await readXml(zip, "word/_rels/document.xml.rels"),
        { xmlMode: true },
      );

      const byId = new Map<
        string,
        { target: string; type: string; external: boolean }
      >();

      for (
        const element of
        elements(relationships, "relationship").toArray()
      ) {
        if (!("attribs" in element)) continue;

        const id = attribute(element.attribs, "id");
        const target = attribute(element.attribs, "target");
        const type = attribute(element.attribs, "type");

        if (!id || !target || !type || byId.has(id)) {
          throw new Error("Invalid DOCX relationships.");
        }

        byId.set(id, {
          target,
          type,
          external:
            attribute(element.attribs, "targetmode")
              ?.toLowerCase() === "external",
        });
      }

      for (const reference of references.toArray()) {
        if (
          !("tagName" in reference) ||
          !("attribs" in reference)
        ) {
          throw new Error("Invalid DOCX part reference.");
        }

        const kind =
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
          throw new Error("Unresolved DOCX part reference.");
        }

        const target = internalTarget(relationship.target);
        const previousKind = expectedParts.get(target);

        if (previousKind && previousKind !== kind) {
          throw new Error("Conflicting DOCX part kinds.");
        }

        expectedParts.set(target, kind);
      }
    }

    if (expectedParts.size > 64) {
      throw new Error("Too many DOCX parts to audit.");
    }

    const actualPartKeys = content.parts.map(
      part => `${part.kind}:${part.sourcePart}`,
    );

    const expectedPartKeys = [...expectedParts].map(
      ([path, kind]) => `${kind}:${path}`,
    );

    const partsMatch = isDeepStrictEqual(
      [...actualPartKeys].sort(),
      [...expectedPartKeys].sort(),
    );

    add(
      "referenced_parts_match_source",
      partsMatch,
      "مطابقة أجزاء الترويسات والتذييلات المستخرجة مع مراجع الملف الأصلي.",
    );

    add(
      "body_text_matches_source",
      xmlText(bodyXml) === htmlText(content.html),
      "مقارنة نص جسم المستند مع XML الأصلي بعد توحيد المسافات.",
    );

    const pairs = [{
      sourcePart: "word/document.xml",
      xml: bodyXml,
      html: content.html,
    }];

    let partsTextMatch = partsMatch;

    for (const [sourcePart] of expectedParts) {
      const xml = await readXml(zip, sourcePart);
      const extracted = content.parts.find(
        part => part.sourcePart === sourcePart,
      );

      const html = extracted?.html ?? "";

      if (!extracted || xmlText(xml) !== htmlText(html)) {
        partsTextMatch = false;
      }

      pairs.push({ sourcePart, xml, html });
    }

    add(
      "part_text_matches_source",
      partsTextMatch,
      "مقارنة نصوص الترويسات والتذييلات مع أجزائها الأصلية.",
    );

    add(
      "table_structure_matches_source",
      partsMatch && pairs.every(pair =>
        isDeepStrictEqual(
          xmlTables(pair.xml),
          htmlTables(pair.html),
        ),
      ),
      "مقارنة أعداد الجداول وصفوفها وخلاياها؛ الدمج المعقد يحتاج تحققاً إضافياً.",
    );

    let sourceImageCount = 0;
    let extractedImageCount = 0;
    let imageReferencesCovered = true;

    for (const pair of pairs) {
      const xml = load(pair.xml, { xmlMode: true });

      sourceImageCount +=
        elements(xml, "blip").length +
        elements(xml, "imagedata").length;

      const html = load(pair.html, {}, false);
      const images = html("img").toArray();

      extractedImageCount += images.length;

      images.forEach((image, index) => {
        const source = html(image).attr("src") ?? "";
        const imageId = source.startsWith("archive-image:")
          ? source.slice("archive-image:".length)
          : "";

        const metadata = content.images.find(
          item => item.imageId === imageId,
        );

        const ocr = content.imageOcr.find(item =>
          item.imageId === imageId &&
          item.location.sourcePart === pair.sourcePart &&
          item.location.imageIndex === index + 1,
        );

        if (
          !metadata ||
          !ocr ||
          ocr.sourceSha256 !== metadata.sha256
        ) {
          imageReferencesCovered = false;
        }
      });
    }

    add(
      "image_references_have_ocr",
      imageReferencesCovered &&
        sourceImageCount === extractedImageCount &&
        content.imageOcr.length === extractedImageCount,
      "التحقق من تغطية مراجع الصور بنتائج OCR مسجلة؛ لا يثبت دقة نص الصورة.",
    );

    add(
      "image_ocr_has_no_pending_issues",
      content.imageOcr.every(item =>
        !item.ocr.reviewAssessment.requiresHumanReview &&
        Boolean(item.ocr.markdown.trim()),
      ),
      "التحقق من عدم وجود مشاكل OCR أو قراءة بصرية تتطلب مراجعة الصور.",
    );

    add(
      "extractor_has_no_warnings",
      content.warnings.length === 0,
      "التحقق من عدم وجود تحذيرات من قارئ Word.",
    );

    const complexNames = new Set([
      "omath", "omathpara", "txbxcontent", "altchunk",
      "object", "oleobject", "chart",
      "footnotereference", "endnotereference",
      "commentreference", "fldsimple", "instrtext",
      "del", "ins", "movefrom", "moveto",
      "gridspan", "vmerge", "hmerge", "vanish",
      "alternatecontent",
    ]);

    const hasComplexContent = pairs.some(pair => {
      const xml = load(pair.xml, { xmlMode: true });

      return xml("*").toArray().some(element =>
        "tagName" in element &&
        complexNames.has(localName(element.tagName)),
      );
    }) || Object.values(zip.files).some(entry =>
      !entry.dir &&
      /^word\/(?:charts|embeddings)\//i.test(entry.name),
    );

    if (hasComplexContent) {
      checks.push({
        id: "complex_content_verification",
        status: "not_checked",
        description:
          "يوجد محتوى معقد، مثل دمج خلايا أو حقول آلية أو عناصر مضمنة، لم يتحقق منه هذا الفحص بالكامل.",
      });
    }
  } catch {
    checks.push({
      id: "docx_source_comparison_available",
      status: "not_checked",
      description:
        "تعذّر استكمال مقارنة Word بالأصل؛ لا يمكن إعطاء سكور مكتمل.",
    });
  }

  const passedChecks = checks.filter(
    check => check.status === "passed",
  ).length;

  const hasUnchecked = checks.some(
    check => check.status === "not_checked",
  );

  return {
    schemaVersion: 1,
    policyVersion: "native-quality-checks-v1",
    documentId: result.document.documentId,
    fileKind: result.kind,
    sourceSha256,
    scope: "native_docx_extraction",
    scoreKind: "check_pass_rate_not_accuracy",

    qualityScorePercent: hasUnchecked || checks.length === 0
      ? null
      : Math.round(passedChecks / checks.length * 10000) / 100,

    passedChecks,
    totalChecks: checks.length,
    checks,

    calibrated: false,
    automaticAcceptanceAllowed: false,
    requiresHumanReview: true,

    limitations: [
      "السكور نسبة نجاح الفحوص، وليس احتمال صحة النص.",
      "توحيد المسافات لا يتحقق من مطابقة تنسيق الصفحة.",
      "تغطية الصور بنتائج OCR لا تثبت صحة النص داخلها.",
      "المحتوى المعقد يحتاج مراجعة أو فحوصاً متخصصة إضافية.",
      "لا يتحقق التقرير من صحة المعلومات المكتوبة في المستند.",
    ],
  };
}