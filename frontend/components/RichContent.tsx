'use client';

import SheetTable from './SheetTable';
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
