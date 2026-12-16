// Turns extracted document content into sanitized HTML for reading (browser only: needs the DOM).
import DOMPurify from 'dompurify';
import { marked } from 'marked';

export type ContentFormat = 'plain_text' | 'markdown' | 'html' | 'structured_cells';

// PDF reading order may start with a Latin form code even on an Arabic page.
export function readingDirection(content: string) {
  const text = content.replace(/<[^>]*>/g, ' ').normalize('NFKC');
  const arabic = text.match(/[\u0621-\u063a\u0641-\u064a]/g)?.length ?? 0;
  const latin = text.match(/[a-z]/gi)?.length ?? 0;
  return arabic > latin ? 'rtl' : 'auto';
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// OCR output names images it saw as `![img-0.jpeg](img-0.jpeg)`; there is no image to show.
const IMAGE_PLACEHOLDER = /!\[[^\]\n]*\]\(\s*<?[\w.-]+>?\s*\)/g;
const FIGURE_LABEL = 'نص داخل الصورة';

function toHtml(content: string, format: Exclude<ContentFormat, 'structured_cells'>): string {
  if (format === 'plain_text') {
    return content
      .split(/\n{2,}/)
      .map((p) => `<p>${escapeHtml(p.trim()).replace(/\n/g, '<br>')}</p>`)
      .join('');
  }
  if (format === 'markdown') {
    return marked.parse(content.replace(IMAGE_PLACEHOLDER, ''), { async: false, gfm: true, breaks: true });
  }
  return content;
}

// Uploaded documents are untrusted: sanitize, never load images or styles, then tidy OCR artifacts.
export function renderContent(content: string, format: Exclude<ContentFormat, 'structured_cells'>, figureLabel: string): string {
  const clean = DOMPurify.sanitize(toHtml(content, format), {
    FORBID_TAGS: ['img', 'style', 'svg', 'math', 'form', 'input', 'button', 'iframe'],
    FORBID_ATTR: ['style', 'class', 'id'],
    RETURN_DOM: true,
  }) as HTMLElement;

  // Text the OCR read inside images (logos, stamps, figures) is the least reliable: flag it.
  clean.querySelectorAll('section').forEach((section) => {
    const label = section.querySelector('strong');
    if (label?.textContent?.startsWith(FIGURE_LABEL)) {
      section.className = 'figure-text';
      label.textContent = figureLabel;
    }
  });
  clean.querySelectorAll('p').forEach((p) => {
    if (!p.textContent?.trim() && !p.querySelector('br')) p.remove();
    else p.dir = readingDirection(p.textContent ?? '');
  });
  clean.querySelectorAll('table').forEach((table) => table.setAttribute('dir', 'auto'));
  clean.querySelectorAll('a').forEach((a) => {
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer nofollow');
  });

  return clean.innerHTML;
}
