'use client';

import { useMemo } from 'react';

import { readingDirection, renderContent, type ContentFormat } from '@/lib/render-content';

import { useApp } from './AppShell';

export type { ContentFormat };

export interface ContentUnit {
  unitId: string;
  reference: { kind: string; pageNumber?: number; sheetName?: string; partKind?: string; tableName?: string };
  contentFormat: ContentFormat;
  content: string;
}

export function unitLabel(unit: ContentUnit, t: (ar: string, en: string) => string) {
  const r = unit.reference;
  switch (r.kind) {
    case 'pdf_page':
    case 'image':
      return t(`صفحة ${r.pageNumber}`, `Page ${r.pageNumber}`);
    case 'worksheet':
      return t(`ورقة: ${r.sheetName}`, `Sheet: ${r.sheetName}`);
    case 'csv_table':
      return t('جدول CSV', 'CSV table');
    case 'document_body':
      return t('نص المستند', 'Document body');
    case 'document_part':
      return r.partKind === 'header' ? t('ترويسة', 'Header') : t('تذييل', 'Footer');
    case 'embedded_image':
      return t('صورة مضمّنة', 'Embedded image');
    default:
      return unit.unitId;
  }
}

interface Sheet {
  sheetName?: string;
  rows: { rowNumber: number; hidden?: boolean; cells: { columnNumber: number; text: string; address: string }[] }[];
}

function SheetTable({ content }: { content: string }) {
  const sheet = useMemo<Sheet | null>(() => {
    try {
      const parsed = JSON.parse(content);
      return Array.isArray(parsed?.rows) ? parsed : null;
    } catch {
      return null;
    }
  }, [content]);

  if (!sheet) return <pre className="overflow-x-auto whitespace-pre-wrap text-xs">{content}</pre>;

  const columns = Math.max(0, ...sheet.rows.flatMap((r) => r.cells.map((c) => c.columnNumber)));
  const letter = (n: number): string => (n > 26 ? letter(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));

  return (
    <div className="rich">
      <table dir="ltr">
        <thead>
          <tr>
            <th />
            {Array.from({ length: columns }, (_, i) => (
              <th key={i}>{letter(i + 1)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows
            .filter((r) => !r.hidden)
            .map((row) => (
              <tr key={row.rowNumber}>
                <th>{row.rowNumber}</th>
                {Array.from({ length: columns }, (_, i) => (
                  <td key={i} dir="auto">
                    {row.cells.find((c) => c.columnNumber === i + 1)?.text ?? ''}
                  </td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

/** Readable, sanitized rendering of extracted or approved document content. */
export default function RichContent({ content, format }: { content: string; format: ContentFormat }) {
  const { t } = useApp();
  const figureLabel = t('نص قرأه OCR داخل صورة (شعار أو ختم أو شكل) — تحقق منه مقابل الأصل', 'Text OCR read inside an image (logo, stamp or figure) — check it against the original');

  const html = useMemo(
    () => (format === 'structured_cells' || typeof window === 'undefined' ? '' : renderContent(content, format, figureLabel)),
    [content, format, figureLabel]
  );

  if (format === 'structured_cells') return <SheetTable content={content} />;
  if (!content.trim()) return <p className="text-sm text-slate-500">{t('لا يوجد نص.', 'No text.')}</p>;

  return <div dir={readingDirection(content)} className="rich text-start" dangerouslySetInnerHTML={{ __html: html }} />;
}
