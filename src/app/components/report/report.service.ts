import {Injectable, signal} from '@angular/core';
import {CURRENT_NAMESPACE} from '../../services/namespace.service';
import {
  BLOCK_GAP,
  BLOCK_HEIGHTS,
  BLOCK_TITLE,
  IReport,
  IReportBlock,
  IReportPage,
  PAGE_FOOTER,
  PAGE_HEADER,
  PAGE_MARGIN,
  PAPER
} from './report.types';

export interface IStudioContext {
  dashboard: string;
  dashboardTitle: string;
}

const STORAGE_PREFIX = 'dsw.reports.';

export function uid(prefix = 'r'): string {
  return prefix + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
}

/**
 * Keeps Report Studio state: whether the studio is open, and the reports saved for a namespace.
 * Reports live in browser storage, so every user keeps their own layouts.
 * They can be moved between browsers with Export layout / Import layout.
 */
@Injectable({
  providedIn: 'root'
})
export class ReportService {
  readonly isOpen = signal(false);
  readonly context = signal<IStudioContext | null>(null);

  open(ctx: IStudioContext) {
    this.context.set(ctx);
    this.isOpen.set(true);
  }

  close() {
    this.isOpen.set(false);
  }

  // ---------------------------------------------------------------------------
  // Storage

  private get key() {
    return STORAGE_PREFIX + (CURRENT_NAMESPACE || '').toLowerCase();
  }

  list(): IReport[] {
    try {
      const raw = localStorage.getItem(this.key);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter(r => this.isValid(r)) : [];
    } catch {
      return [];
    }
  }

  save(report: IReport) {
    const list = this.list();
    const idx = list.findIndex(r => r.id === report.id);
    report.updated = Date.now();
    if (idx === -1) {
      list.unshift(report);
    } else {
      list[idx] = report;
    }
    localStorage.setItem(this.key, JSON.stringify(list));
  }

  remove(id: string) {
    localStorage.setItem(this.key, JSON.stringify(this.list().filter(r => r.id !== id)));
  }

  isValid(r: any): r is IReport {
    return !!r && typeof r.id === 'string' && Array.isArray(r.pages) && typeof r.title === 'string';
  }

  /** Parses an exported layout and gives it fresh ids, so importing twice never overwrites */
  importLayout(json: string): IReport {
    const r = JSON.parse(json);
    if (!this.isValid(r)) {
      throw new Error('This file is not a Report Studio layout');
    }
    const copy = this.normalize(structuredClone(r));
    copy.id = uid('rep');
    copy.namespace = CURRENT_NAMESPACE;
    copy.pages.forEach(p => {
      p.id = uid('p');
      p.blocks.forEach(b => b.id = uid('b'));
    });
    return copy;
  }

  normalize(r: IReport): IReport {
    const d = this.blank('');
    const out = {...d, ...r};
    out.paper = PAPER[out.paper] ? out.paper : 'a4';
    out.orientation = out.orientation === 'landscape' ? 'landscape' : 'portrait';
    out.pages = (out.pages || []).map(p => ({
      id: p.id || uid('p'),
      title: p.title || '',
      columns: p.columns === 2 ? 2 : 1,
      blocks: (p.blocks || []).map(b => ({
        ...b,
        id: b.id || uid('b'),
        size: (['s', 'm', 'l', 'xl'].includes(b.size) ? b.size : 'm') as IReportBlock['size'],
        span: b.span === 1 ? 1 : 2
      }))
    }));
    return out;
  }

  blank(title: string): IReport {
    return {
      id: uid('rep'),
      namespace: CURRENT_NAMESPACE,
      title,
      subtitle: '',
      author: '',
      paper: 'a4',
      orientation: 'portrait',
      cover: true,
      pageNumbers: true,
      showDate: true,
      accent: '#1a5cff',
      pages: [],
      created: Date.now(),
      updated: Date.now()
    };
  }

  // ---------------------------------------------------------------------------
  // Geometry (CSS pixels at 96 dpi). The editor, the renderer and the PDF writer all use these.

  pageSize(r: IReport) {
    const p = PAPER[r.paper];
    return r.orientation === 'portrait' ? {w: p.w, h: p.h} : {w: p.h, h: p.w};
  }

  bodySize(r: IReport) {
    const s = this.pageSize(r);
    return {w: s.w - PAGE_MARGIN * 2, h: s.h - PAGE_MARGIN * 2 - PAGE_HEADER - PAGE_FOOTER};
  }

  blockWidth(r: IReport, page: IReportPage, b: IReportBlock) {
    const body = this.bodySize(r);
    if (page.columns === 2 && b.span === 1) {
      return Math.floor((body.w - BLOCK_GAP) / 2);
    }
    return body.w;
  }

  /** Height of the picture area of a block (block height minus its title) */
  blockHeight(r: IReport, b: IReportBlock) {
    if (b.size === 'xl') {
      return this.bodySize(r).h - BLOCK_TITLE;
    }
    return BLOCK_HEIGHTS[b.size];
  }

  /** Total height used by a page's blocks, laid out row by row like the CSS grid does */
  usedHeight(r: IReport, page: IReportPage) {
    let total = 0;
    let rowH = 0;
    let col = 0;
    const cols = page.columns;
    for (const b of page.blocks) {
      const span = cols === 2 ? b.span : 1;
      const h = this.blockHeight(r, b) + BLOCK_TITLE;
      if (col + span > cols) {
        total += rowH + BLOCK_GAP;
        rowH = 0;
        col = 0;
      }
      rowH = Math.max(rowH, h);
      col += span;
      if (col >= cols) {
        total += rowH + BLOCK_GAP;
        rowH = 0;
        col = 0;
      }
    }
    if (col > 0) {
      total += rowH + BLOCK_GAP;
    }
    return Math.max(0, total - BLOCK_GAP);
  }

  /**
   * Moves blocks that do not fit onto following pages (creating pages when needed).
   * Returns how many blocks moved.
   */
  reflow(r: IReport): number {
    const limit = this.bodySize(r).h;
    let moved = 0;
    for (let i = 0; i < r.pages.length; i++) {
      const page = r.pages[i];
      const spill: IReportBlock[] = [];
      while (page.blocks.length > 1 && this.usedHeight(r, page) > limit) {
        spill.unshift(page.blocks.pop()!);
      }
      if (spill.length) {
        moved += spill.length;
        let next = r.pages[i + 1];
        if (!next) {
          next = {id: uid('p'), title: page.title ? page.title + ' (continued)' : '', columns: page.columns, blocks: []};
          r.pages.push(next);
        }
        next.blocks.unshift(...spill);
      }
    }
    return moved;
  }
}
