import {IReport, PAPER} from './report.types';

export interface IPdfProgress {
  done: number;
  total: number;
}

const CAPTURE_SCALE = 2.5;

/**
 * Writes the export stage (one `.rs-paper` element per page, at 100% scale) to a PDF.
 * Each page is captured at 2.5x (about 240 dpi). Titles and notes are also written as an
 * invisible text layer, so the PDF stays searchable, and every page gets a bookmark.
 */
export async function writeReportPdf(
  report: IReport,
  pages: HTMLElement[],
  outline: string[],
  onProgress: (p: IPdfProgress) => void
): Promise<Blob> {
  const [{jsPDF}, {default: html2canvas}] = await Promise.all([
    import('jspdf'),
    import('html2canvas-pro')
  ]);
  const paper = PAPER[report.paper];
  const portrait = report.orientation === 'portrait';
  const mmW = portrait ? paper.mmW : paper.mmH;
  const mmH = portrait ? paper.mmH : paper.mmW;
  const doc = new jsPDF({
    orientation: report.orientation,
    unit: 'mm',
    format: [mmW, mmH],
    compress: true
  });
  doc.setProperties({
    title: report.title || 'IRIS BI report',
    subject: report.subtitle || '',
    author: report.author || '',
    keywords: 'InterSystems IRIS BI, DeepSeeWeb',
    creator: 'DeepSeeWeb Report Studio'
  });

  for (let i = 0; i < pages.length; i++) {
    onProgress({done: i, total: pages.length});
    const el = pages[i];
    const rect = el.getBoundingClientRect();
    const canvas = await html2canvas(el, {
      scale: CAPTURE_SCALE,
      backgroundColor: '#ffffff',
      logging: false,
      useCORS: true,
      width: rect.width,
      height: rect.height
    });
    if (i > 0) {
      doc.addPage([mmW, mmH], report.orientation);
    }
    doc.addImage(canvas, 'PNG', 0, 0, mmW, mmH, undefined, 'FAST');

    // Searchable text layer
    const k = mmW / rect.width;
    el.querySelectorAll<HTMLElement>('[data-pdf-text]').forEach(t => {
      const text = (t.innerText || (t as HTMLInputElement).value || '').trim();
      if (!text) {
        return;
      }
      const r = t.getBoundingClientRect();
      const size = parseFloat(getComputedStyle(t).fontSize) || 12;
      doc.setFontSize(size * k * 2.835);
      doc.text(text, (r.left - rect.left) * k, (r.top - rect.top + size) * k, {
        renderingMode: 'invisible',
        maxWidth: r.width * k
      } as any);
    });
    if (outline[i]) {
      doc.outline.add(null, outline[i], {pageNumber: i + 1});
    }
    // Give the browser a breath so the progress ring keeps moving
    await new Promise(r => setTimeout(r, 0));
  }
  onProgress({done: pages.length, total: pages.length});
  return doc.output('blob');
}

export function pdfFileName(report: IReport) {
  const slug = (report.title || 'report')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60) || 'report';
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `${slug}-${stamp}.pdf`;
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
