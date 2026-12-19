import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  HostListener,
  inject,
  OnDestroy,
  OnInit,
  signal,
  ViewChild,
  ViewEncapsulation
} from '@angular/core';
import {
  CdkDrag,
  CdkDragDrop,
  CdkDragHandle,
  CdkDragPlaceholder,
  CdkDragPreview,
  CdkDropList,
  moveItemInArray,
  transferArrayItem
} from '@angular/cdk/drag-drop';
import {FormsModule} from '@angular/forms';
import {NgTemplateOutlet} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {ReportService, uid} from './report.service';
import {ReportSnapshotService, ISnapshot} from './report-snapshot.service';
import {downloadBlob, pdfFileName, writeReportPdf} from './report-pdf';
import {
  ACCENTS,
  BLOCK_GAP,
  BLOCK_TITLE,
  BlockSize,
  ICatalogWidget,
  IReport,
  IReportBlock,
  IReportPage,
  PAGE_FOOTER,
  PAGE_HEADER,
  PAGE_MARGIN,
  PAPER
} from './report.types';
import {DataService} from '../../services/data.service';
import {DashboardService} from '../../services/dashboard.service';
import {CURRENT_NAMESPACE} from '../../services/namespace.service';
import {dsw} from '../../../environments/dsw';
import {RsIconComponent} from './rs-icon.component';

interface IToast {
  kind: 'ok' | 'error' | 'info';
  title: string;
  detail?: string;
}

interface IDashboardOption {
  path: string;
  title: string;
}

const THEME_KEY = 'dsw.reports.theme';
const LAST_KEY = 'dsw.reports.last.';

@Component({
  selector: 'dsw-report-studio',
  templateUrl: './report-studio.component.html',
  styleUrls: ['./report-studio.component.scss'],
  standalone: true,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, NgTemplateOutlet, CdkDropList, CdkDrag, CdkDragHandle, CdkDragPreview, CdkDragPlaceholder, RsIconComponent]
})
export class ReportStudioComponent implements OnInit, OnDestroy {
  @ViewChild('canvas') canvasEl?: ElementRef<HTMLElement>;
  @ViewChild('stage') stageEl?: ElementRef<HTMLElement>;
  @ViewChild('importInput') importInput?: ElementRef<HTMLInputElement>;

  readonly rs = inject(ReportService);
  readonly snaps = inject(ReportSnapshotService);
  private readonly ds = inject(DataService);
  private readonly dbs = inject(DashboardService);
  private readonly host = inject(ElementRef<HTMLElement>);

  readonly Math = Math;
  readonly noEnter = () => false;
  readonly accents = ACCENTS;
  readonly sizes: { id: BlockSize; label: string; hint: string }[] = [
    {id: 's', label: 'S', hint: 'Small'},
    {id: 'm', label: 'M', hint: 'Medium'},
    {id: 'l', label: 'L', hint: 'Large'},
    {id: 'xl', label: 'Page', hint: 'Fill the page'}
  ];
  readonly margin = PAGE_MARGIN;
  readonly headerH = PAGE_HEADER;
  readonly footerH = PAGE_FOOTER;
  readonly gap = BLOCK_GAP;
  readonly titleH = BLOCK_TITLE;
  readonly version = dsw.const.ver;
  readonly namespace = CURRENT_NAMESPACE;

  readonly report = signal<IReport>(this.rs.blank(''));
  readonly reports = signal<IReport[]>([]);
  readonly selectedPage = signal<string | null>(null);
  readonly selectedBlock = signal<string | null>(null);
  readonly theme = signal<'light' | 'dark'>(this.initialTheme());
  readonly zoom = signal(1);
  readonly fit = signal(true);
  readonly saveState = signal<'saved' | 'saving'>('saved');
  readonly exporting = signal<{ done: number; total: number; label: string } | null>(null);
  readonly printing = signal(false);
  readonly toast = signal<IToast | null>(null);
  readonly entering = signal(true);
  readonly reportsMenu = signal(false);

  readonly dashboards = signal<IDashboardOption[]>([]);
  readonly catalogDashboard = signal('');
  readonly catalog = signal<ICatalogWidget[]>([]);
  readonly catalogLoading = signal(false);
  readonly catalogError = signal('');
  readonly query = signal('');

  readonly pageSize = computed(() => this.rs.pageSize(this.report()));
  readonly bodySize = computed(() => this.rs.bodySize(this.report()));
  readonly totalPages = computed(() => this.report().pages.length + (this.report().cover ? 1 : 0));
  readonly blockCount = computed(() => this.report().pages.reduce((n, p) => n + p.blocks.length, 0));
  readonly pageIds = computed(() => this.report().pages.map(p => 'rs-page-' + p.id));
  readonly activePage = computed(() => {
    const r = this.report();
    return r.pages.find(p => p.id === this.selectedPage()) || r.pages[r.pages.length - 1] || null;
  });
  readonly activeBlock = computed(() => {
    const id = this.selectedBlock();
    if (!id) {
      return null;
    }
    for (const p of this.report().pages) {
      const b = p.blocks.find(x => x.id === id);
      if (b) {
        return {page: p, block: b};
      }
    }
    return null;
  });
  readonly filteredCatalog = computed(() => {
    const q = this.query().trim().toLowerCase();
    const list = this.catalog();
    return q ? list.filter(w => (w.title + ' ' + w.name + ' ' + w.subtype).toLowerCase().includes(q)) : list;
  });
  readonly usage = computed(() => {
    const m = new Map<string, number>();
    this.report().pages.forEach(p => p.blocks.forEach(b => {
      if (b.kind === 'widget') {
        const k = b.dashboard + '|' + b.widget;
        m.set(k, (m.get(k) || 0) + 1);
      }
    }));
    return m;
  });
  readonly today = new Date().toLocaleDateString(undefined, {year: 'numeric', month: 'long', day: 'numeric'});

  private saveTimer?: ReturnType<typeof setTimeout>;
  private toastTimer?: ReturnType<typeof setTimeout>;
  private resizeObs?: ResizeObserver;

  constructor() {
    effect(() => {
      localStorage.setItem(THEME_KEY, this.theme());
    });
    // Keep the zoom fitted to the canvas while "Fit" is on
    effect(() => {
      this.pageSize();
      if (this.fit()) {
        queueMicrotask(() => this.applyFit());
      }
    });
  }

  ngOnInit() {
    const ctx = this.rs.context();
    this.reports.set(this.rs.list());
    void this.loadDashboards();
    if (ctx) {
      void this.openFor(ctx.dashboard, ctx.dashboardTitle);
    }
    setTimeout(() => this.entering.set(false), 650);
    this.resizeObs = new ResizeObserver(() => this.fit() && this.applyFit());
    setTimeout(() => this.canvasEl && this.resizeObs?.observe(this.canvasEl.nativeElement));
  }

  ngOnDestroy() {
    this.flushSave();
    this.resizeObs?.disconnect();
    clearTimeout(this.toastTimer);
  }

  // ---------------------------------------------------------------------------
  // Opening and seeding

  private async openFor(dashboard: string, title: string) {
    const lastId = localStorage.getItem(LAST_KEY + dashboard);
    const existing = this.reports().find(r => r.id === lastId);
    await this.selectCatalogDashboard(dashboard, title);
    if (existing) {
      this.setReport(this.rs.normalize(existing));
      return;
    }
    this.setReport(this.seed(dashboard, title));
    this.saveNow();
  }

  /** First open of a dashboard: one tidy page per pair of widgets, ready to export */
  private seed(dashboard: string, title: string): IReport {
    const r = this.rs.blank(title || this.prettyPath(dashboard));
    r.subtitle = 'IRIS BI briefing';
    const widgets = this.catalog().filter(w => w.dashboard === dashboard);
    const page: IReportPage = {id: uid('p'), title: 'Overview', columns: 1, blocks: []};
    widgets.forEach(w => page.blocks.push(this.blockFrom(w, 'm')));
    r.pages.push(page);
    this.rs.reflow(r);
    r.pages.forEach((p, i) => {
      if (i > 0 && !p.title) {
        p.title = 'Overview (continued)';
      }
    });
    return r;
  }

  private setReport(r: IReport) {
    this.report.set(r);
    this.selectedPage.set(r.pages[0]?.id || null);
    this.selectedBlock.set(null);
    localStorage.setItem(LAST_KEY + (this.rs.context()?.dashboard || ''), r.id);
  }

  private blockFrom(w: ICatalogWidget, size: BlockSize = 'm'): IReportBlock {
    return {
      id: uid('b'),
      kind: 'widget',
      title: w.title || w.name,
      size,
      span: 2,
      dashboard: w.dashboard,
      dashboardTitle: w.dashboardTitle,
      widget: w.name,
      widgetType: w.subtype || w.type
    };
  }

  // ---------------------------------------------------------------------------
  // Catalog

  private async loadDashboards() {
    try {
      const data: any = await firstValueFrom(this.ds.getDashboards());
      const list: IDashboardOption[] = [];
      const walk = (items: any[]) => (items || []).forEach(i => {
        if (i?.path && String(i.path).endsWith('.dashboard')) {
          list.push({path: i.path, title: i.title || this.prettyPath(i.path)});
        }
        if (i?.children) {
          walk(i.children);
        }
      });
      walk(data?.children || data);
      list.sort((a, b) => a.title.localeCompare(b.title));
      const cur = this.rs.context();
      if (cur && !list.some(d => d.path === cur.dashboard)) {
        list.unshift({path: cur.dashboard, title: cur.dashboardTitle || this.prettyPath(cur.dashboard)});
      }
      this.dashboards.set(list);
    } catch {
      const cur = this.rs.context();
      this.dashboards.set(cur ? [{path: cur.dashboard, title: cur.dashboardTitle}] : []);
    }
  }

  async selectCatalogDashboard(path: string, title?: string) {
    this.catalogDashboard.set(path);
    this.catalogError.set('');
    this.query.set('');
    const dTitle = title || this.dashboards().find(d => d.path === path)?.title || this.prettyPath(path);
    // The open dashboard is already in memory
    const open = this.dbs.current.value === path ? this.dbs.getAllWidgets() : null;
    if (open?.length) {
      this.catalog.set(this.toCatalog(open, path, dTitle));
      return;
    }
    this.catalogLoading.set(true);
    try {
      const res = await this.ds.getWidgets(path);
      if (res?.Error) {
        throw new Error(res.Error);
      }
      this.catalog.set(this.toCatalog(res?.widgets || [], path, dTitle));
    } catch (e: any) {
      this.catalog.set([]);
      this.catalogError.set(e?.message || 'This dashboard could not be opened');
    } finally {
      this.catalogLoading.set(false);
    }
  }

  private toCatalog(widgets: any[], path: string, title: string): ICatalogWidget[] {
    return widgets
      .filter(w => w?.name !== undefined && w?.type && String(w.type).toLowerCase() !== dsw.const.emptyWidgetClass && !w.autocreated)
      .map(w => ({
        dashboard: path,
        dashboardTitle: title,
        name: String(w.name),
        title: w.title || String(w.name),
        type: String(w.type || ''),
        subtype: String(w.subtype || w.type || '')
      }));
  }

  usedCount(w: ICatalogWidget) {
    return this.usage().get(w.dashboard + '|' + w.name) || 0;
  }

  kindOf(type?: string): 'bar' | 'line' | 'pie' | 'table' | 'kpi' | 'map' | 'text' | 'chart' {
    const t = (type || '').toLowerCase();
    if (t.includes('pie') || t.includes('donut')) {
      return 'pie';
    }
    if (t.includes('line') || t.includes('area') || t.includes('time')) {
      return 'line';
    }
    if (t.includes('bar') || t.includes('column')) {
      return 'bar';
    }
    if (t.includes('pivot') || t.includes('table')) {
      return 'table';
    }
    if (t.includes('meter') || t.includes('speedometer') || t.includes('scorecard') || t.includes('kpi') || t.includes('light') || t.includes('smiley')) {
      return 'kpi';
    }
    if (t.includes('map')) {
      return 'map';
    }
    if (t.includes('text')) {
      return 'text';
    }
    return 'chart';
  }

  // ---------------------------------------------------------------------------
  // Editing

  /** Applies a change to a copy of the report, then saves shortly after */
  mutate(fn: (r: IReport) => void) {
    const copy = structuredClone(this.report());
    fn(copy);
    this.report.set(copy);
    this.scheduleSave();
  }

  addWidget(w: ICatalogWidget) {
    let target = this.activePage();
    const b = this.blockFrom(w);
    this.mutate(r => {
      if (!r.pages.length) {
        r.pages.push({id: uid('p'), title: 'Overview', columns: 1, blocks: []});
      }
      const page = r.pages.find(p => p.id === target?.id) || r.pages[r.pages.length - 1];
      page.blocks.push(b);
      this.selectedPage.set(page.id);
    });
    this.selectedBlock.set(b.id);
    this.scrollToBlock(b.id);
  }

  addNote() {
    const target = this.activePage();
    const b: IReportBlock = {id: uid('b'), kind: 'note', title: 'Note', size: 's', span: 2, text: ''};
    this.mutate(r => {
      if (!r.pages.length) {
        r.pages.push({id: uid('p'), title: 'Notes', columns: 1, blocks: []});
      }
      const page = r.pages.find(p => p.id === target?.id) || r.pages[r.pages.length - 1];
      page.blocks.push(b);
      this.selectedPage.set(page.id);
    });
    this.selectedBlock.set(b.id);
    this.scrollToBlock(b.id, true);
  }

  addPage(after?: IReportPage) {
    const p: IReportPage = {id: uid('p'), title: '', columns: 1, blocks: []};
    this.mutate(r => {
      const idx = after ? r.pages.findIndex(x => x.id === after.id) + 1 : r.pages.length;
      r.pages.splice(idx, 0, p);
    });
    this.selectedPage.set(p.id);
    this.selectedBlock.set(null);
    setTimeout(() => this.host.nativeElement.querySelector(`[data-page="${p.id}"]`)?.scrollIntoView({behavior: 'smooth', block: 'center'}));
  }

  removePage(page: IReportPage) {
    this.mutate(r => r.pages = r.pages.filter(p => p.id !== page.id));
    this.selectedPage.set(this.report().pages[0]?.id || null);
    this.showToast({kind: 'info', title: 'Page removed', detail: page.blocks.length ? `${page.blocks.length} block${page.blocks.length > 1 ? 's' : ''} removed with it` : undefined});
  }

  movePage(page: IReportPage, dir: -1 | 1) {
    this.mutate(r => {
      const i = r.pages.findIndex(p => p.id === page.id);
      const j = i + dir;
      if (j < 0 || j >= r.pages.length) {
        return;
      }
      moveItemInArray(r.pages, i, j);
    });
  }

  updatePage(page: IReportPage, patch: Partial<IReportPage>) {
    this.mutate(r => {
      const p = r.pages.find(x => x.id === page.id);
      if (p) {
        Object.assign(p, patch);
        if (patch.columns === 1) {
          p.blocks.forEach(b => b.span = 2);
        }
      }
    });
  }

  updateBlock(block: IReportBlock, patch: Partial<IReportBlock>) {
    this.mutate(r => {
      for (const p of r.pages) {
        const b = p.blocks.find(x => x.id === block.id);
        if (b) {
          Object.assign(b, patch);
        }
      }
    });
  }

  removeBlock(block: IReportBlock) {
    this.mutate(r => r.pages.forEach(p => p.blocks = p.blocks.filter(b => b.id !== block.id)));
    if (this.selectedBlock() === block.id) {
      this.selectedBlock.set(null);
    }
  }

  duplicateBlock(block: IReportBlock) {
    const copy = {...block, id: uid('b')};
    this.mutate(r => r.pages.forEach(p => {
      const i = p.blocks.findIndex(b => b.id === block.id);
      if (i !== -1) {
        p.blocks.splice(i + 1, 0, copy);
      }
    }));
    this.selectedBlock.set(copy.id);
  }

  updateReport(patch: Partial<IReport>) {
    this.mutate(r => Object.assign(r, patch));
  }

  fixOverflow() {
    let moved = 0;
    this.mutate(r => moved = this.rs.reflow(r));
    if (moved) {
      this.showToast({kind: 'ok', title: `Moved ${moved} block${moved > 1 ? 's' : ''} to the next page`});
    }
  }

  overflows(page: IReportPage) {
    return this.rs.usedHeight(this.report(), page) > this.bodySize().h;
  }

  fill(page: IReportPage) {
    return Math.min(1, this.rs.usedHeight(this.report(), page) / this.bodySize().h);
  }

  drop(e: CdkDragDrop<any>) {
    const to: IReportPage = e.container.data;
    if (e.previousContainer.id === 'rs-catalog') {
      const w: ICatalogWidget = e.item.data;
      const b = this.blockFrom(w);
      this.mutate(r => {
        const page = r.pages.find(p => p.id === to.id);
        page?.blocks.splice(e.currentIndex, 0, b);
      });
      this.selectedPage.set(to.id);
      this.selectedBlock.set(b.id);
      return;
    }
    if (e.previousContainer.id === 'rs-blocks') {
      // Note block dragged from the left panel
      this.selectedPage.set(to.id);
      const b: IReportBlock = {id: uid('b'), kind: 'note', title: 'Note', size: 's', span: 2, text: ''};
      this.mutate(r => r.pages.find(p => p.id === to.id)?.blocks.splice(e.currentIndex, 0, b));
      this.selectedBlock.set(b.id);
      return;
    }
    const from: IReportPage = e.previousContainer.data;
    this.mutate(r => {
      const src = r.pages.find(p => p.id === from.id)!;
      const dst = r.pages.find(p => p.id === to.id)!;
      if (src === dst) {
        moveItemInArray(dst.blocks, e.previousIndex, e.currentIndex);
      } else {
        transferArrayItem(src.blocks, dst.blocks, e.previousIndex, e.currentIndex);
        if (dst.columns === 1) {
          dst.blocks.forEach(b => b.span = 2);
        }
      }
    });
    this.selectedPage.set(to.id);
  }

  noteInput(block: IReportBlock, el: HTMLElement) {
    this.updateBlock(block, {text: el.innerText});
  }

  // ---------------------------------------------------------------------------
  // Widget pictures

  snap(page: IReportPage, b: IReportBlock): ISnapshot {
    if (b.kind !== 'widget' || !b.dashboard || b.widget === undefined) {
      return {state: 'ready'};
    }
    const r = this.report();
    return this.snaps.get(b.dashboard, b.widget, this.rs.blockWidth(r, page, b), this.rs.blockHeight(r, b))();
  }

  refreshWidgets() {
    this.snaps.refreshAll();
    this.report.set(structuredClone(this.report()));
    this.showToast({kind: 'info', title: 'Refreshing every widget with current data'});
  }

  // ---------------------------------------------------------------------------
  // Reports

  newReport() {
    const ctx = this.rs.context();
    const r = this.rs.blank('Untitled report');
    r.pages.push({id: uid('p'), title: '', columns: 1, blocks: []});
    this.flushSave();
    this.setReport(r);
    this.saveNow();
    this.reportsMenu.set(false);
    if (ctx) {
      localStorage.setItem(LAST_KEY + ctx.dashboard, r.id);
    }
  }

  openReport(r: IReport) {
    this.flushSave();
    this.setReport(this.rs.normalize(structuredClone(r)));
    this.reportsMenu.set(false);
  }

  duplicateReport() {
    const copy = structuredClone(this.report());
    copy.id = uid('rep');
    copy.title = (copy.title || 'Report') + ' copy';
    copy.created = Date.now();
    this.flushSave();
    this.setReport(copy);
    this.saveNow();
    this.reportsMenu.set(false);
    this.showToast({kind: 'ok', title: 'Report duplicated'});
  }

  deleteReport() {
    const cur = this.report();
    this.rs.remove(cur.id);
    const rest = this.rs.list();
    this.reports.set(rest);
    this.reportsMenu.set(false);
    const ctx = this.rs.context();
    if (rest.length) {
      this.setReport(this.rs.normalize(rest[0]));
    } else if (ctx) {
      this.setReport(this.seed(ctx.dashboard, ctx.dashboardTitle));
      this.saveNow();
    }
    this.showToast({kind: 'info', title: `Deleted “${cur.title || 'Untitled report'}”`});
  }

  exportLayout() {
    const r = this.report();
    const blob = new Blob([JSON.stringify(r, null, 2)], {type: 'application/json'});
    downloadBlob(blob, pdfFileName(r).replace(/\.pdf$/, '.report.json'));
    this.reportsMenu.set(false);
  }

  importLayout() {
    this.importInput?.nativeElement.click();
  }

  async onImportFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    try {
      const r = this.rs.importLayout(await file.text());
      this.flushSave();
      this.setReport(r);
      this.saveNow();
      this.showToast({kind: 'ok', title: `Imported “${r.title || 'Untitled report'}”`});
    } catch (err: any) {
      this.showToast({kind: 'error', title: 'Could not import that file', detail: err?.message});
    }
    this.reportsMenu.set(false);
  }

  private scheduleSave() {
    this.saveState.set('saving');
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 500);
  }

  private flushSave() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
      this.saveNow();
    }
  }

  private saveNow() {
    this.rs.save(this.report());
    this.reports.set(this.rs.list());
    this.saveState.set('saved');
    this.saveTimer = undefined;
  }

  // ---------------------------------------------------------------------------
  // Export

  async exportPdf() {
    if (this.exporting()) {
      return;
    }
    const r = this.report();
    if (!this.blockCount()) {
      this.showToast({kind: 'info', title: 'Add a widget first', detail: 'Drag a widget from the left onto a page.'});
      return;
    }
    this.selectedBlock.set(null);
    this.exporting.set({done: 0, total: this.totalPages(), label: 'Rendering widgets'});
    try {
      await this.snaps.idle();
      await this.stageReady();
      const pages = Array.from(this.stageEl?.nativeElement.querySelectorAll<HTMLElement>('.rs-paper') || []);
      const outline = [...(r.cover ? ['Cover'] : []), ...r.pages.map((p, i) => p.title || `Page ${i + 1 + (r.cover ? 1 : 0)}`)];
      const blob = await writeReportPdf(r, pages, outline, p => {
        this.exporting.set({done: p.done, total: p.total, label: p.done < p.total ? `Writing page ${p.done + 1} of ${p.total}` : 'Finishing'});
      });
      const name = pdfFileName(r);
      downloadBlob(blob, name);
      this.showToast({
        kind: 'ok',
        title: 'PDF ready',
        detail: `${name} · ${pages.length} page${pages.length > 1 ? 's' : ''} · ${this.formatSize(blob.size)}`
      });
    } catch (e: any) {
      this.showToast({kind: 'error', title: 'The PDF could not be written', detail: e?.message});
    } finally {
      this.exporting.set(null);
    }
  }

  async print() {
    this.selectedBlock.set(null);
    this.printing.set(true);
    await this.snaps.idle();
    await this.stageReady();
    const r = this.report();
    const style = document.createElement('style');
    style.textContent = `@page { size: ${PAPER[r.paper].label} ${r.orientation}; margin: 0; }`;
    document.head.appendChild(style);
    document.documentElement.classList.add('rs-printing');
    await new Promise(res => setTimeout(res, 150));
    window.print();
    document.documentElement.classList.remove('rs-printing');
    style.remove();
    this.printing.set(false);
  }

  /** Waits for the export stage to be drawn and every picture in it to be decoded */
  private async stageReady() {
    for (let i = 0; i < 40 && !this.stageEl; i++) {
      await new Promise(res => setTimeout(res, 25));
    }
    await new Promise(res => requestAnimationFrame(() => res(null)));
    const imgs = Array.from(this.stageEl?.nativeElement.querySelectorAll('img') || []);
    await Promise.all(imgs.map(img => img.decode().catch(() => null)));
    if ((document as any).fonts?.ready) {
      await (document as any).fonts.ready;
    }
  }

  progress() {
    const e = this.exporting();
    return e && e.total ? e.done / e.total : 0;
  }

  // ---------------------------------------------------------------------------
  // View

  toggleTheme() {
    this.theme.set(this.theme() === 'light' ? 'dark' : 'light');
  }

  zoomBy(d: number) {
    this.fit.set(false);
    this.zoom.set(Math.min(1.6, Math.max(0.35, Math.round((this.zoom() + d) * 100) / 100)));
  }

  zoomFit() {
    this.fit.set(true);
    this.applyFit();
  }

  private applyFit() {
    const el = this.canvasEl?.nativeElement;
    if (!el) {
      return;
    }
    const avail = el.clientWidth - 96;
    const z = Math.min(1, Math.max(0.35, avail / this.pageSize().w));
    this.zoom.set(Math.round(z * 100) / 100);
  }

  selectBlock(page: IReportPage, b: IReportBlock, e?: Event) {
    e?.stopPropagation();
    this.selectedPage.set(page.id);
    this.selectedBlock.set(b.id);
  }

  selectPage(page: IReportPage) {
    this.selectedPage.set(page.id);
    this.selectedBlock.set(null);
  }

  close() {
    this.flushSave();
    this.rs.close();
  }

  pageNumber(i: number) {
    return i + 1 + (this.report().cover ? 1 : 0);
  }

  dashboardsInReport() {
    const s = new Set<string>();
    this.report().pages.forEach(p => p.blocks.forEach(b => b.dashboardTitle && s.add(b.dashboardTitle)));
    return Array.from(s);
  }

  prettyPath(path: string) {
    const name = (path || '').split('/').pop() || '';
    return name.replace(/\.dashboard$/, '');
  }

  relative(ts: number) {
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 45) {
      return 'just now';
    }
    const m = Math.round(s / 60);
    if (m < 60) {
      return `${m} min ago`;
    }
    const h = Math.round(m / 60);
    if (h < 24) {
      return `${h} h ago`;
    }
    return new Date(ts).toLocaleDateString();
  }

  trackId = (_: number, x: { id: string }) => x.id;

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    const typing = t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
    if (e.key === 'Escape') {
      if (typing) {
        t.blur();
        return;
      }
      if (this.reportsMenu()) {
        this.reportsMenu.set(false);
      } else if (this.selectedBlock()) {
        this.selectedBlock.set(null);
      } else {
        this.close();
      }
      e.preventDefault();
      return;
    }
    if (typing) {
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.activeBlock()) {
      this.removeBlock(this.activeBlock()!.block);
      e.preventDefault();
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      void this.exportPdf();
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd' && this.activeBlock()) {
      e.preventDefault();
      this.duplicateBlock(this.activeBlock()!.block);
    }
  }

  private scrollToBlock(id: string, focusNote = false) {
    setTimeout(() => {
      const el = this.host.nativeElement.querySelector(`[data-block="${id}"]`) as HTMLElement | null;
      el?.scrollIntoView({behavior: 'smooth', block: 'center'});
      if (focusNote) {
        (el?.querySelector('.rs-note-text') as HTMLElement | null)?.focus();
      }
    }, 60);
  }

  private showToast(t: IToast) {
    this.toast.set(t);
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(null), t.kind === 'error' ? 7000 : 4200);
  }

  private formatSize(n: number) {
    return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  }

  private initialTheme(): 'light' | 'dark' {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
}
