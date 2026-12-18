import {AfterViewInit, Component, getDebugNode, ViewEncapsulation} from '@angular/core';
import {BaseWidget} from '../app/components/widgets/base-widget.class';
import {IAddonInfo} from '../app/services/dsw.types';
import {DashboardService} from '../app/services/dashboard.service';
import {StorageService} from '../app/services/storage.service';

// "PDF report", an addon of DeepSeeWeb (DSW). When DSW loads it, the addon puts a button "PDF report" in the header of
// DSW on every dashboard (nothing to add to the dashboard). The button opens a window: the widgets of the dashboard go
// on Sheet 1, Sheet 2, ... or are not printed, in the order of the list, and a preview shows each sheet as it will be
// printed. "PDF" prints the sheets as one PDF file, made in the browser: a page per sheet (more if a sheet does not
// fit), the dashboard title, each widget with its title, pivot tables as text (what DSW shows: labels and formatted
// cells), Highcharts charts as pictures of their SVG, any other widget as a picture of what DSW drew (html2canvas), the
// date and the page number at the bottom. The arrangement is kept with the DSW settings of the dashboard's widgets (key
// _pdfReport, next to DSW's own _filters). The PDF is written by jsPDF and the pictures are drawn by html2canvas (both
// MIT license), which the built file carries (window.jspdf, window.html2canvas): no request leaves the page.
// DSW also registers the addon as a widget type (the portlet DSW.Addons.pdfReport): on a dashboard it is a button that
// opens the same window.
// Build: npm run build:addons, then put jsPDF and html2canvas into the built file (Addons.md, "8. PDF report").

interface IEntry {
    key: string;
    title: string;
    sheet: number;
}

interface IWidgetRef {
    key: string;
    title: string;
    el: HTMLElement | null;
}

interface IBlock {
    kind: 'table' | 'image' | 'text';
    rows?: string[][];
    head?: number;
    left?: number;
    image?: string;
    width?: number;
    height?: number;
    lines?: string[];
}

const NOT_PRINTED = 0;
// the key of the arrangement in the DSW settings of the dashboard's widgets
const KEY = '_pdfReport';
// A4 portrait in points
const PAGE_W = 595.28, PAGE_H = 841.89, MARGIN = 40, BOTTOM = PAGE_H - 50;
const FONT = 9, MIN_FONT = 6.5, PAD = 4, HEAD_W = 80;
// the preview draws a page at this share of its size
const PREVIEW = 0.45;
// a widget drawn by html2canvas longer than this is "not drawn"
const RASTER_MS = 15000;

const STYLE = `
    .dsw-pdfr-open { flex-shrink: 0; margin-left: 10px; height: 32px; padding: 4px 14px; }
    .dsw-pdfr-overlay { position: fixed; inset: 0; z-index: 10000; background: rgba(0, 0, 0, 0.35); display: flex;
        align-items: center; justify-content: center; }
    .dsw-pdfr-window { background: #fff; color: #222; border-radius: 6px; box-shadow: 0 6px 30px rgba(0, 0, 0, 0.3);
        width: min(1240px, 96vw); height: min(860px, 92vh); display: flex; flex-direction: column; font-size: 13px; }
    .dsw-pdfr-top { display: flex; align-items: center; padding: 12px 16px; border-bottom: 1px solid #e4e4e4; }
    .dsw-pdfr-top h3 { margin: 0; font-size: 16px; flex: 1; }
    .dsw-pdfr-close { border: none; background: none; font-size: 22px; cursor: pointer; line-height: 1; }
    .dsw-pdfr-body { display: flex; flex: 1; min-height: 0; }
    .dsw-pdfr-list { width: 430px; flex-shrink: 0; overflow: auto; padding: 10px 12px; border-right: 1px solid #e4e4e4; }
    .dsw-pdfr-list table { border-collapse: collapse; width: 100%; }
    .dsw-pdfr-list td { padding: 3px 4px; border-bottom: 1px solid #eee; white-space: nowrap; }
    .dsw-pdfr-list td.dsw-pdfr-title { white-space: normal; }
    .dsw-pdfr-list tr.dsw-pdfr-off td.dsw-pdfr-title { color: #999; }
    .dsw-pdfr-list button { padding: 0 5px; margin-right: 2px; cursor: pointer; }
    .dsw-pdfr-list select { font-size: 12px; min-width: 105px; }
    .dsw-pdfr-preview { flex: 1; overflow: auto; padding: 12px; background: #eef0f3; display: flex; flex-wrap: wrap;
        align-content: flex-start; gap: 14px; }
    .dsw-pdfr-sheet { display: flex; flex-direction: column; gap: 4px; }
    .dsw-pdfr-sheet > b { font-size: 12px; }
    .dsw-pdfr-page { zoom: ${PREVIEW}; width: ${PAGE_W}px; min-height: ${PAGE_H}px; box-sizing: border-box;
        padding: ${MARGIN}px; background: #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25); overflow: hidden;
        font-family: Helvetica, Arial, sans-serif; }
    .dsw-pdfr-page-head { display: flex; justify-content: space-between; border-bottom: 1px solid #a0a0a0;
        padding-bottom: 4px; margin-bottom: 16px; }
    .dsw-pdfr-page-head b { font-size: 14px; }
    .dsw-pdfr-page-head span { font-size: 10px; }
    .dsw-pdfr-w { margin-bottom: 14px; }
    .dsw-pdfr-w > b { display: block; font-size: 11px; margin-bottom: 4px; }
    .dsw-pdfr-w table { border-collapse: collapse; font-size: ${FONT}px; }
    .dsw-pdfr-w td { padding: 1px ${PAD}px; border-bottom: 1px solid #ddd; white-space: nowrap; }
    .dsw-pdfr-w td.dsw-pdfr-num { text-align: right; }
    .dsw-pdfr-w tr.dsw-pdfr-h td { font-weight: bold; }
    .dsw-pdfr-w tr.dsw-pdfr-h td.dsw-pdfr-num { white-space: normal; max-width: ${HEAD_W}px; vertical-align: bottom; }
    .dsw-pdfr-w img { display: block; max-width: 100%; }
    .dsw-pdfr-w div { font-size: ${FONT}px; }
    .dsw-pdfr-bottom { display: flex; align-items: center; gap: 10px; padding: 10px 16px; border-top: 1px solid #e4e4e4; }
    .dsw-pdfr-status { flex: 1; color: #555; }
    .dsw-pdfr-portlet { padding: 8px 10px; }
`;

// --- the services of the running DSW, from the injector of its root component

function services(): { dbs: DashboardService, ss: StorageService } | null {
    const root = document.querySelector('[ng-version]');
    const injector = root ? getDebugNode(root)?.injector : null;
    return injector ? {dbs: injector.get(DashboardService), ss: injector.get(StorageService)} : null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (cls) {
        e.className = cls;
    }
    if (text) {
        e.textContent = text;
    }
    return e;
}

const sheetLabel = (n: number) => n === NOT_PRINTED ? 'Not printed' : 'Sheet ' + n;

// --- what a widget shows, as the PDF prints it

// a table element as a grid of text, the cells it spans filled with "" (rowspan, colspan)
function grid(table: Element | null): string[][] {
    const out: string[][] = [];
    if (!table) {
        return out;
    }
    const text = (c: Element) => (c.textContent || '').replace(/\s+/g, ' ').trim();
    Array.from(table.querySelectorAll('tr')).forEach((tr, r) => {
        out[r] = out[r] || [];
        let c = 0;
        Array.from(tr.children).filter(x => x.tagName === 'TD' || x.tagName === 'TH').forEach(cell => {
            while (out[r][c] !== undefined) {
                c++;
            }
            const rs = Number(cell.getAttribute('rowspan') || 1), cs = Number(cell.getAttribute('colspan') || 1);
            for (let i = 0; i < rs; i++) {
                out[r + i] = out[r + i] || [];
                for (let j = 0; j < cs; j++) {
                    out[r + i][c + j] = i === 0 && j === 0 ? text(cell) : '';
                }
            }
            c += cs;
        });
    });
    return out.map(row => Array.from(row, x => x || ''));
}

// a DSW pivot table (light pivot table): column headers over the data, row headers on the left
function pivot(lpt: HTMLElement): IBlock {
    const top = grid(lpt.querySelector('.lpt-topHeader table'));
    const left = grid(lpt.querySelector('.lpt-leftHeader table'));
    const data = grid(lpt.querySelector('.lpt-tableBlock table'));
    const nLeft = Math.max(1, ...left.map(r => r.length));
    const nData = Math.max(0, ...data.map(r => r.length), ...top.map(r => r.length));
    const rows: string[][] = [];
    top.forEach(r => rows.push([...Array(nLeft).fill(''), ...r, ...Array(Math.max(0, nData - r.length)).fill('')]));
    const n = Math.max(left.length, data.length);
    for (let i = 0; i < n; i++) {
        const l = left[i] || [];
        const d = data[i] || [];
        rows.push([...l, ...Array(nLeft - l.length).fill(''), ...d, ...Array(Math.max(0, nData - d.length)).fill('')]);
    }
    return {kind: 'table', rows, head: top.length, left: nLeft};
}

// a Highcharts chart as a picture of its SVG, drawn on a canvas (no export server)
async function chart(svg: SVGSVGElement): Promise<IBlock | null> {
    const box = svg.getBoundingClientRect();
    const w = Math.round(box.width), h = Math.round(box.height);
    if (!w || !h) {
        return null;
    }
    const copy = svg.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('width', String(w));
    copy.setAttribute('height', String(h));
    const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy));
    const img = new Image();
    await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = src;
    });
    const canvas = el('canvas');
    canvas.width = w * 2;
    canvas.height = h * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        return null;
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return {kind: 'image', image: canvas.toDataURL('image/jpeg', 0.92), width: w, height: h};
}

// any other widget: a picture of what DSW drew under the widget's header (html2canvas)
async function raster(widget: HTMLElement): Promise<IBlock | null> {
    const h2c = (window as any).html2canvas;
    const box = widget.getBoundingClientRect();
    if (!h2c || !box.width || !box.height) {
        return null;
    }
    const bars = Array.from(widget.querySelectorAll('dsw-widget-header, dsw-widget-filter')) as HTMLElement[];
    const top = Math.max(0, ...bars.map(b => b.getBoundingClientRect().bottom - box.top).filter(x => x < box.height));
    const drawn: HTMLCanvasElement = await Promise.race([
        // the copy of the page html2canvas draws from: the widget, the elements around it and the page's styles only
        // (not the rest of the dashboard, not the scripts DSW preloads)
        h2c(widget, {
            backgroundColor: '#ffffff', scale: 2, logging: false, useCORS: false,
            ignoreElements: (e: Element) => e.closest('head')
                ? e.tagName === 'LINK' && !/stylesheet/i.test(e.getAttribute('rel') || '')
                : !(e.contains(widget) || widget.contains(e))
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), RASTER_MS))
    ]);
    const w = Math.round(box.width), h = Math.round(box.height - top);
    if (!drawn || !drawn.width || !drawn.height || h <= 0) {
        return null;
    }
    // the widget without its header and filters: the PDF prints the title itself
    const canvas = el('canvas');
    canvas.width = w * 2;
    canvas.height = h * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        return null;
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(drawn, 0, top * drawn.height / box.height, drawn.width, h * drawn.height / box.height, 0, 0, canvas.width, canvas.height);
    return {kind: 'image', image: canvas.toDataURL('image/jpeg', 0.92), width: w, height: h};
}

// a widget's content: its pivot table as text, its chart or what DSW drew as a picture, or "not drawn"
async function content(widget: HTMLElement | null): Promise<IBlock> {
    const notDrawn: IBlock = {kind: 'text', lines: ['not drawn']};
    if (!widget) {
        return notDrawn;
    }
    const lpt = widget.querySelector('.lpt') as HTMLElement;
    if (lpt) {
        return pivot(lpt);
    }
    const svg = widget.querySelector('svg.highcharts-root') as SVGSVGElement;
    let block: IBlock | null = null;
    if (svg) {
        try {
            block = await chart(svg);
        } catch (e) {
            // the SVG did not load as a picture: html2canvas below
        }
    }
    if (!block) {
        try {
            block = await raster(widget);
        } catch (e) {
            // not drawn: the title stays with a line below
        }
    }
    return block || notDrawn;
}

// --- the report of the dashboard open in DSW: its widgets, their arrangement, their content, the PDF

class Report {
    entries: IEntry[] = [];
    blocks = new Map<string, IBlock>();

    constructor(private dbs: DashboardService, private ss: StorageService, readonly path: string) {
    }

    get title(): string {
        return this.dbs.dashboard.value?.info?.title || this.path.split('/').pop()?.replace(/\.dashboard$/, '') || 'Dashboard';
    }

    // the widgets of the dashboard in the order DSW shows them, with their element; not the controls, not this addon
    widgets(): IWidgetRef[] {
        const all = this.dbs.getWidgets() || [];
        const shown = new Set(this.dbs.getWidgetsWithoutEmpty());
        const els = Array.from(document.querySelectorAll('dsw-dashboard-screen dsw-widget')) as HTMLElement[];
        const titleOf = (e: HTMLElement) => (e.querySelector('.title-text')?.textContent || '').trim();
        const used = new Set<HTMLElement>();
        return all.map((w, i) => {
            const title = (w.title || w.name || '').trim();
            let e: HTMLElement | null = els.length === all.length ? els[i] : null;
            if (!e) {
                e = els.find(x => !used.has(x) && titleOf(x) === title) || null;
            }
            if (e) {
                used.add(e);
            }
            return {w, ref: {key: w.name || ('#' + i), title, el: e}};
        }).filter(x => shown.has(x.w) && !/(^|\.)pdfreport$/i.test(String(x.w.type || ''))).map(x => x.ref);
    }

    // the saved order and sheets; a widget the arrangement does not know yet goes last, on Sheet 1
    load() {
        const saved = (this.ss.getWidgetsSettings(this.path) || {})[KEY] || {};
        const order: string[] = saved.order || [];
        const sheets = saved.sheets || {};
        const pos = (key: string, i: number) => order.indexOf(key) === -1 ? order.length + i : order.indexOf(key);
        this.entries = this.widgets()
            .map((w, i) => ({key: w.key, title: w.title, sheet: sheets[w.key] === undefined ? 1 : Number(sheets[w.key]), pos: pos(w.key, i)}))
            .sort((a, b) => a.pos - b.pos)
            .map(({key, title, sheet}) => ({key, title, sheet}));
    }

    // kept by DSW with the settings of the dashboard's widgets (the browser's storage of DSW)
    save() {
        const all = this.ss.getWidgetsSettings(this.path) || {};
        all[KEY] = {
            order: this.entries.map(e => e.key),
            sheets: this.entries.reduce((m, e) => (m[e.key] = e.sheet, m), {} as { [key: string]: number })
        };
        this.ss.setWidgetsSettings(all, this.path);
    }

    move(i: number, by: number) {
        const j = i + by;
        if (j >= 0 && j < this.entries.length) {
            [this.entries[i], this.entries[j]] = [this.entries[j], this.entries[i]];
            this.save();
        }
    }

    // the sheets that have widgets, in their order, each with its widgets
    sheets(): { sheet: number, entries: IEntry[] }[] {
        return Array.from(new Set(this.entries.map(e => e.sheet).filter(s => s !== NOT_PRINTED)))
            .sort((a, b) => a - b)
            .map(sheet => ({sheet, entries: this.entries.filter(e => e.sheet === sheet)}));
    }

    // what each widget shows now, read once for the preview and the PDF
    async read() {
        this.blocks.clear();
        for (const w of this.widgets()) {
            this.blocks.set(w.key, await content(w.el));
        }
    }

    // the PDF file of the sheets, downloaded by the browser
    pdf(): string {
        const r = this.build();
        if (typeof r === 'string') {
            return r;
        }
        r.doc.save(r.file);
        const pages = r.doc.getNumberOfPages();
        return `PDF: ${pages} page${pages === 1 ? '' : 's'}, ${r.widgets} widgets on ${r.pages.length} sheet${r.pages.length === 1 ? '' : 's'}`;
    }

    // the PDF document: pages[i] is the number of pages of the i-th sheet
    build(): { doc: any, file: string, pages: number[], widgets: number } | string {
        const lib = (window as any).jspdf;
        if (!lib || !lib.jsPDF) {
            return 'jsPDF is not loaded';
        }
        const sheets = this.sheets();
        if (!sheets.length) {
            return 'Nothing to print: every widget is "Not printed"';
        }
        const doc = new lib.jsPDF({unit: 'pt', format: 'a4', orientation: 'portrait', compress: false});
        const perSheet: number[] = [];
        const dashboard = this.title;
        let y = MARGIN;
        let printed = 0;
        const head = (sheet: string, more: boolean) => {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(14);
            doc.text(dashboard, MARGIN, MARGIN + 10);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(10);
            doc.text(sheet + (more ? ' (continued)' : ''), PAGE_W - MARGIN, MARGIN + 10, {align: 'right'});
            doc.setDrawColor(160);
            doc.line(MARGIN, MARGIN + 18, PAGE_W - MARGIN, MARGIN + 18);
            y = MARGIN + 36;
        };
        sheets.forEach(({sheet, entries}, s) => {
            const label = sheetLabel(sheet);
            if (s > 0) {
                doc.addPage();
            }
            head(label, false);
            const newPage = () => {
                doc.addPage();
                head(label, true);
            };
            for (const e of entries) {
                const block = this.blocks.get(e.key) || {kind: 'text', lines: ['not drawn']};
                // the title stays with the first lines of its widget
                if (y + 60 > BOTTOM) {
                    newPage();
                }
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(11);
                doc.text(e.title, MARGIN, y);
                y += 16;
                if (block.kind === 'table') {
                    y = this.table(doc, block, y, newPage, () => y);
                } else if (block.kind === 'image') {
                    const w = Math.min(PAGE_W - 2 * MARGIN, (block.width || 1) * 0.75);
                    let h = w * (block.height || 1) / (block.width || 1);
                    const maxH = BOTTOM - MARGIN - 60;
                    const scale = h > maxH ? maxH / h : 1;
                    h *= scale;
                    if (y + h > BOTTOM) {
                        newPage();
                    }
                    doc.addImage(block.image, 'JPEG', MARGIN, y, w * scale, h);
                    y += h + 8;
                } else {
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(FONT);
                    for (const line of block.lines || []) {
                        for (const part of doc.splitTextToSize(line, PAGE_W - 2 * MARGIN)) {
                            if (y + 12 > BOTTOM) {
                                newPage();
                            }
                            doc.text(part, MARGIN, y + 9);
                            y += 12;
                        }
                    }
                }
                y += 14;
                printed++;
            }
            perSheet.push(doc.getNumberOfPages() - perSheet.reduce((a, b) => a + b, 0));
        });
        // the date of the print and the page numbers
        const pages = doc.getNumberOfPages();
        const now = new Date();
        const p2 = (n: number) => String(n).padStart(2, '0');
        const stamp = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())} ${p2(now.getHours())}:${p2(now.getMinutes())}`;
        for (let i = 1; i <= pages; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(90);
            doc.text('Printed ' + stamp + ' from DeepSeeWeb', MARGIN, PAGE_H - 24);
            doc.text('Page ' + i + ' of ' + pages, PAGE_W - MARGIN, PAGE_H - 24, {align: 'right'});
            doc.setTextColor(0);
        }
        const file = dashboard.replace(/[^A-Za-z0-9()_ -]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ' + stamp.slice(0, 10) + '.pdf';
        return {doc, file, pages: perSheet, widgets: printed};
    }

    // a table: column widths from its text, a smaller font if it is too wide, long labels wrapped, the rows that do not
    // fit on the page go on the next one
    private table(doc: any, block: IBlock, y0: number, newPage: () => void, at: () => number): number {
        const rows = block.rows || [];
        const nHead = block.head || 0, nLeft = block.left || 1;
        const cols = Math.max(0, ...rows.map(r => r.length));
        if (!rows.length || !cols) {
            return y0;
        }
        const width = PAGE_W - 2 * MARGIN;
        const measure = (size: number) => {
            doc.setFontSize(size);
            return Array.from({length: cols}, (_, c) => {
                let w = 0;
                rows.forEach((r, i) => {
                    const t = r[c] || '';
                    if (!t) {
                        return;
                    }
                    doc.setFont('helvetica', i < nHead ? 'bold' : 'normal');
                    // a header over the numbers may wrap at its words: up to HEAD_W wide, or its longest word
                    const tw = i < nHead && c >= nLeft
                        ? Math.max(Math.min(doc.getTextWidth(t), HEAD_W * size / FONT), ...t.split(' ').map(x => doc.getTextWidth(x)))
                        : doc.getTextWidth(t);
                    w = Math.max(w, tw);
                });
                // the slack keeps jsPDF from wrapping a text measured to fit
                return w + 2 * PAD + 2;
            });
        };
        let size = FONT;
        let widths = measure(size);
        let total = widths.reduce((a, b) => a + b, 0);
        if (total > width) {
            size = Math.max(MIN_FONT, FONT * width / total);
            widths = measure(size);
            total = widths.reduce((a, b) => a + b, 0);
        }
        if (total > width) {
            // the label columns give way: their text wraps
            const data = widths.slice(nLeft).reduce((a, b) => a + b, 0);
            const room = Math.max(60, width - data);
            const labels = widths.slice(0, nLeft).reduce((a, b) => a + b, 0);
            for (let c = 0; c < nLeft; c++) {
                widths[c] = widths[c] * room / labels;
            }
        }
        const line = size * 1.2;
        let y = y0;
        const lines = (r: string[], i: number) => {
            doc.setFontSize(size);
            doc.setFont('helvetica', i < nHead ? 'bold' : 'normal');
            return Array.from({length: cols}, (_, c) => doc.splitTextToSize(r[c] || '', Math.max(10, widths[c] - 2 * PAD)) as string[]);
        };
        const draw = (r: string[], i: number) => {
            const parts = lines(r, i);
            let x = MARGIN;
            for (let c = 0; c < cols; c++) {
                const right = c >= nLeft;
                parts[c].forEach((p, k) => {
                    doc.text(p, right ? x + widths[c] - PAD : x + PAD, y + size + k * line, right ? {align: 'right'} : undefined);
                });
                x += widths[c];
            }
            y += Math.max(1, ...parts.map(p => p.length)) * line + 4;
            doc.setDrawColor(i < nHead && i === nHead - 1 ? 120 : 220);
            doc.line(MARGIN, y - 1, MARGIN + Math.min(width, widths.reduce((a, b) => a + b, 0)), y - 1);
        };
        rows.forEach((r, i) => {
            const h = Math.max(1, ...lines(r, i).map(p => p.length)) * line + 4;
            if (y + h > BOTTOM) {
                // the rest of the table on the next page, under its column headers again
                newPage();
                y = at();
                if (i >= nHead) {
                    rows.slice(0, nHead).forEach(draw);
                }
            }
            draw(r, i);
        });
        return y;
    }
}

// --- the window: the list of widgets with their sheets, the preview of the sheets, "PDF"

function closeWindow() {
    document.querySelector('.dsw-pdfr-overlay')?.remove();
}

async function openWindow() {
    const s = services();
    const path = s?.dbs.current.value;
    if (!s || !path) {
        return;
    }
    closeWindow();
    const report = new Report(s.dbs, s.ss, path);
    report.load();

    const overlay = el('div', 'dsw-pdfr-overlay');
    overlay.dataset['path'] = path;
    const win = el('div', 'dsw-pdfr-window');
    const top = el('div', 'dsw-pdfr-top');
    const close = el('button', 'dsw-pdfr-close', '\u00D7');
    close.title = 'Close';
    close.onclick = closeWindow;
    top.append(el('h3', '', 'PDF report: ' + report.title), close);
    const body = el('div', 'dsw-pdfr-body');
    const list = el('div', 'dsw-pdfr-list');
    const preview = el('div', 'dsw-pdfr-preview');
    body.append(list, preview);
    const bottom = el('div', 'dsw-pdfr-bottom');
    const status = el('span', 'dsw-pdfr-status', 'Reading the widgets...');
    const print = el('button', 'btn dsw-pdfr-print', 'PDF');
    print.title = 'Print the sheets as one PDF file';
    print.disabled = true;
    const cancel = el('button', 'btn-round dsw-pdfr-cancel', 'Close');
    cancel.onclick = closeWindow;
    bottom.append(status, print, cancel);
    win.append(top, body, bottom);
    overlay.appendChild(win);
    overlay.onclick = e => e.target === overlay && closeWindow();
    overlay.onkeydown = e => e.key === 'Escape' && closeWindow();
    overlay.tabIndex = -1;
    document.body.appendChild(overlay);
    overlay.focus();

    const counts = () => report.sheets().map(x => `${sheetLabel(x.sheet)}: ${x.entries.length}`).join(', ') || 'Nothing to print';
    const render = () => {
        list.innerHTML = '';
        const table = el('table');
        // Sheet 1 to the first sheet without widgets: a widget can always start a new sheet
        const used = Math.max(0, ...report.entries.map(e => e.sheet));
        const options = [...Array.from({length: Math.min(report.entries.length, Math.max(2, used + 1))}, (_, i) => i + 1), NOT_PRINTED];
        report.entries.forEach((e, i) => {
            const tr = el('tr', 'dsw-pdfr-row' + (e.sheet === NOT_PRINTED ? ' dsw-pdfr-off' : ''));
            tr.dataset['key'] = e.key;
            const arrows = el('td');
            const up = el('button', 'dsw-pdfr-up', '\u25B2');
            up.title = 'Earlier in the PDF';
            up.disabled = i === 0;
            up.onclick = () => (report.move(i, -1), render());
            const down = el('button', 'dsw-pdfr-down', '\u25BC');
            down.title = 'Later in the PDF';
            down.disabled = i === report.entries.length - 1;
            down.onclick = () => (report.move(i, 1), render());
            arrows.append(up, down);
            const select = el('select', 'dsw-pdfr-sheet');
            options.forEach(n => {
                const o = el('option', '', sheetLabel(n));
                o.value = String(n);
                select.appendChild(o);
            });
            select.value = String(e.sheet);
            select.onchange = () => {
                e.sheet = Number(select.value);
                report.save();
                status.textContent = counts();
                render();
            };
            const cell = el('td');
            cell.appendChild(select);
            tr.append(arrows, el('td', 'dsw-pdfr-title', e.title), cell);
            table.appendChild(tr);
        });
        list.appendChild(table);
        renderPreview();
    };
    // each sheet as one page of the PDF: the same title, widgets, tables and pictures (a long sheet runs on)
    let ready = false;
    const renderPreview = () => {
        preview.innerHTML = '';
        if (!ready) {
            return;
        }
        // how many pages each sheet takes in the PDF
        const built = report.build();
        const pages = typeof built === 'string' ? [] : built.pages;
        report.sheets().forEach(({sheet, entries}, s) => {
            const box = el('div', 'dsw-pdfr-sheet');
            box.dataset['sheet'] = String(sheet);
            const page = el('div', 'dsw-pdfr-page');
            const head = el('div', 'dsw-pdfr-page-head');
            head.append(el('b', '', report.title), el('span', '', sheetLabel(sheet)));
            page.appendChild(head);
            for (const e of entries) {
                const w = el('div', 'dsw-pdfr-w');
                w.appendChild(el('b', 'dsw-pdfr-w-title', e.title));
                const block = report.blocks.get(e.key) || {kind: 'text', lines: ['not drawn']};
                if (block.kind === 'table') {
                    const t = el('table');
                    (block.rows || []).forEach((r, i) => {
                        const tr = el('tr', i < (block.head || 0) ? 'dsw-pdfr-h' : '');
                        r.forEach((c, j) => tr.appendChild(el('td', j >= (block.left || 1) ? 'dsw-pdfr-num' : '', c)));
                        t.appendChild(tr);
                    });
                    w.appendChild(t);
                } else if (block.kind === 'image') {
                    const img = el('img');
                    img.src = block.image || '';
                    img.style.width = Math.min(PAGE_W - 2 * MARGIN, (block.width || 1) * 0.75) + 'px';
                    w.appendChild(img);
                } else {
                    (block.lines || []).forEach(l => w.appendChild(el('div', '', l)));
                }
                page.appendChild(w);
            }
            const n = pages[s] || 1;
            box.append(el('b', '', sheetLabel(sheet) + ': ' + n + ' page' + (n === 1 ? '' : 's')), page);
            preview.appendChild(box);
        });
    };
    render();
    await report.read();
    if (!overlay.isConnected) {
        return;
    }
    ready = true;
    status.textContent = counts();
    print.disabled = false;
    print.onclick = () => status.textContent = report.pdf();
    renderPreview();
}

// --- the button in the header of DSW, on every dashboard and only there

function keepButton() {
    const onDashboard = !!document.querySelector('dsw-dashboard-screen');
    const bar = document.querySelector('dsw-header > div') as HTMLElement | null;
    let button = document.querySelector('.dsw-pdfr-open') as HTMLButtonElement | null;
    if (button && (!onDashboard || button.parentElement !== bar)) {
        button.remove();
        button = null;
    }
    // the window belongs to the dashboard it was opened on
    const open = document.querySelector('.dsw-pdfr-overlay') as HTMLElement | null;
    if (open && (!onDashboard || services()?.dbs.current.value !== open.dataset['path'])) {
        closeWindow();
    }
    if (onDashboard && bar && !button) {
        button = el('button', 'btn-round dsw-pdfr-open', 'PDF report');
        button.title = 'Put the widgets of this dashboard on sheets and print them as one PDF file';
        button.onclick = () => void openWindow();
        const after = bar.querySelector('.btn-share') || bar.querySelector('.btn-goto') || bar.querySelector('.breadcrumbs');
        if (after) {
            after.after(button);
        } else {
            bar.appendChild(button);
        }
    }
}

// DSW runs this file at its start and after each login: the button and its styles are set up once per page
if (!(window as any).dswPdfReport) {
    (window as any).dswPdfReport = true;
    const style = el('style', '', STYLE);
    style.id = 'dsw-pdfr-style';
    document.head.appendChild(style);
    setInterval(keepButton, 400);
}

@Component({
    selector: 'dsw-pdf-report',
    standalone: true,
    template: '<div class="dsw-pdfr-portlet"></div>',
    encapsulation: ViewEncapsulation.None
})
export class PdfReport extends BaseWidget implements AfterViewInit {
    static AddonInfo: IAddonInfo = {
        type: 'custom'
    };

    // no data source of its own: no MDX request, no "Widget without MDX"
    requestData() {
        this.hideLoading();
        this.clearError();
    }

    getMDX() {
        return '';
    }

    // as a widget on a dashboard: the same button as in the header
    ngAfterViewInit() {
        const root = (this.el.nativeElement as HTMLElement).querySelector('.dsw-pdfr-portlet');
        const button = el('button', 'btn-round', 'PDF report');
        button.onclick = () => void openWindow();
        root?.append(button);
    }
}
