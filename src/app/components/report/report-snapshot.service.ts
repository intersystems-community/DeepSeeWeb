import {Injectable, signal, WritableSignal} from '@angular/core';
import {CURRENT_NAMESPACE} from '../../services/namespace.service';

export interface ISnapshot {
  state: 'loading' | 'ready' | 'error';
  url?: string;
  error?: string;
}

interface IJob {
  key: string;
  dashboard: string;
  widget: string;
  w: number;
  h: number;
}

/** CSS injected into the off-screen widget page: bare widget, white paper, no chrome */
const FRAME_CSS = `
  html, body { background: #fff !important; overflow: hidden !important; }
  dsw-header, .pager, dsw-widget-header, dsw-widget-filter, .ctx-menu, dsw-error { display: none !important; }
  gridster { background: #fff !important; padding: 0 !important; overflow: hidden !important; }
  gridster-item, .tile {
    transform: none !important; left: 0 !important; top: 0 !important;
    width: 100vw !important; height: 100vh !important;
    box-shadow: none !important; border: 0 !important; border-radius: 0 !important;
    background: #fff !important; margin: 0 !important;
  }
  dsw-widget { background: #fff !important; }
  .content { top: 0 !important; padding: 0 !important; }
  *, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }
  ::-webkit-scrollbar { display: none; }
`;

const RENDER_SCALE = 3;
const READY_TIMEOUT = 30000;
const CONCURRENCY = 2;

/**
 * Renders DeepSeeWeb widgets to pictures for Report Studio.
 *
 * Each widget is opened in its own off-screen, same-origin frame using DSW's built-in
 * single-widget mode (`?widget=`), at the exact size it has on the page, and captured at 3x.
 * The editor shows these pictures, and the PDF is built from the very same pictures,
 * so the export matches the editor one to one.
 */
@Injectable({
  providedIn: 'root'
})
export class ReportSnapshotService {
  private cache = new Map<string, WritableSignal<ISnapshot>>();
  private queue: IJob[] = [];
  private running = 0;
  private host?: HTMLDivElement;
  private revision = 0;

  static key(dashboard: string, widget: string, w: number, h: number, rev = 0) {
    return [dashboard, widget, Math.round(w), Math.round(h), rev].join('|');
  }

  get(dashboard: string, widget: string, w: number, h: number): WritableSignal<ISnapshot> {
    const key = ReportSnapshotService.key(dashboard, widget, w, h, this.revision);
    let s = this.cache.get(key);
    if (!s) {
      s = signal<ISnapshot>({state: 'loading'});
      this.cache.set(key, s);
      this.queue.push({key, dashboard, widget, w, h});
      this.pump();
    }
    return s;
  }

  /** Re-renders every widget with fresh data */
  refreshAll() {
    this.revision++;
  }

  get rev() {
    return this.revision;
  }

  /** Resolves when every queued picture has finished */
  async idle(): Promise<void> {
    while (this.running > 0 || this.queue.length > 0) {
      await new Promise(r => setTimeout(r, 150));
    }
  }

  get pending() {
    return this.running + this.queue.length;
  }

  private pump() {
    while (this.running < CONCURRENCY && this.queue.length) {
      const job = this.queue.shift()!;
      this.running++;
      this.render(job)
        .then(url => this.cache.get(job.key)?.set({state: 'ready', url}))
        .catch(e => this.cache.get(job.key)?.set({state: 'error', error: e?.message || String(e)}))
        .finally(() => {
          this.running--;
          this.pump();
        });
    }
  }

  private ensureHost() {
    if (!this.host) {
      this.host = document.createElement('div');
      this.host.setAttribute('aria-hidden', 'true');
      Object.assign(this.host.style, {
        position: 'fixed', left: '-30000px', top: '0', width: '0', height: '0',
        overflow: 'visible', pointerEvents: 'none', zIndex: '-1'
      });
      document.body.appendChild(this.host);
    }
    return this.host;
  }

  private frameUrl(dashboard: string, widget: string) {
    const base = location.href.split('#')[0];
    const path = dashboard.split('/').map(encodeURIComponent).join('/');
    return `${base}#/${encodeURIComponent(CURRENT_NAMESPACE)}/${path}?widget=${encodeURIComponent(widget)}&embed=1&disableContextMenu=1`;
  }

  private async render(job: IJob): Promise<string> {
    const frame = document.createElement('iframe');
    frame.width = String(Math.round(job.w));
    frame.height = String(Math.round(job.h));
    Object.assign(frame.style, {border: '0', width: job.w + 'px', height: job.h + 'px', background: '#fff'});
    frame.src = this.frameUrl(job.dashboard, job.widget);
    this.ensureHost().appendChild(frame);
    try {
      await new Promise<void>((res, rej) => {
        frame.onload = () => res();
        setTimeout(() => rej(new Error('The widget page did not open')), READY_TIMEOUT);
      });
      const doc = frame.contentDocument;
      if (!doc) {
        throw new Error('The widget page could not be read');
      }
      const target = await this.waitReady(frame);
      const {default: html2canvas} = await import('html2canvas-pro');
      const canvas = await html2canvas(target, {
        backgroundColor: '#ffffff',
        scale: RENDER_SCALE,
        logging: false,
        useCORS: true,
        width: job.w,
        height: job.h,
        windowWidth: job.w,
        windowHeight: job.h
      });
      const blob: Blob = await new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('Empty picture')), 'image/png'));
      return URL.createObjectURL(blob);
    } finally {
      frame.remove();
    }
  }

  /** Waits until the widget inside the frame has data and stopped changing */
  private async waitReady(frame: HTMLIFrameElement): Promise<HTMLElement> {
    const started = Date.now();
    let styled = false;
    let last = '';
    let stable = 0;
    while (Date.now() - started < READY_TIMEOUT) {
      const doc = frame.contentDocument;
      if (doc?.head && !styled) {
        const st = doc.createElement('style');
        st.textContent = FRAME_CSS;
        doc.head.appendChild(st);
        styled = true;
      }
      // DSW sends the user to the login page when the session has expired
      if (frame.contentWindow?.location.hash.startsWith('#/login')) {
        throw new Error('Sign in again to render this widget');
      }
      const w = doc?.querySelector('dsw-widget') as HTMLElement | null;
      if (w) {
        const err = w.querySelector('.error') as HTMLElement | null;
        if (err && err.textContent?.trim()) {
          throw new Error(err.textContent.trim());
        }
        const busy = w.querySelector('.spinner') || doc!.querySelector('.dsw-spinner');
        const content = w.querySelector('svg, table, canvas, .ol-viewport, dsw-text, .text-widget, .scorecard, .lpt') || (w.textContent || '').trim().length > 0;
        if (!busy && content) {
          const sig = w.innerHTML.length + ':' + w.querySelectorAll('*').length;
          stable = sig === last ? stable + 1 : 0;
          last = sig;
          if (stable >= 3) {
            return w;
          }
        }
      }
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error('The widget took too long to load');
  }
}
