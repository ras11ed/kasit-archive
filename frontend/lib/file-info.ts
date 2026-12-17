import { z } from "zod";
const field = z.string().trim().max(120).optional();
export const metadataSchema = z.object({
  type: field,
  reference: field,
  keywords: z.string().trim().max(400).optional(),
  year: z
    .string()
    .regex(/^20\d{2}-20\d{2}$/)
    .refine((s) => Number(s.slice(0, 4)) + 1 === Number(s.slice(5)))
    .or(z.literal(""))
    .optional(),
  term: z.enum(["", "1", "2", "3"]).optional(),
});
const types: Record<string, string> = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  csv: "text/csv",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  tif: "image/tiff",
  tiff: "image/tiff",
  bmp: "image/bmp",
};
export const mimeFor = (name: string) =>
  types[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
export function pdfSelection(form:FormData,name:string){return z.enum(["missing_text","native_only","all_pages"]).optional().safeParse(/\.pdf$/i.test(name)?form.get("pdfMode")??undefined:undefined)}
