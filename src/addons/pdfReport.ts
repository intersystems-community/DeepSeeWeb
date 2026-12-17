import {AfterViewInit, Component, ViewEncapsulation} from '@angular/core';
import {BaseWidget} from '../app/components/widgets/base-widget.class';
import {IAddonInfo} from '../app/services/dsw.types';

// "PDF report", an addon of DeepSeeWeb (DSW): put on any dashboard, it lists the other widgets of the dashboard; each
// widget goes on Sheet 1, on Sheet 2 or is not printed, in the order of the list. The button "PDF" prints the sheets
// as one PDF file, made in the browser: a page per sheet (more if a sheet does not fit), the dashboard title, each
// widget with its title, pivot tables as text (what DSW shows: labels and formatted cells), charts as pictures, the
// date and the page number at the bottom. The arrangement is kept in the DSW widget settings of the dashboard, the
// same storage that keeps the place and size of its widgets. The PDF is written by jsPDF (MIT license), which the
// built file carries (window.jspdf): no request leaves the page.
// Build: npm run build:addons, then put jsPDF into the built file (Addons.md, "8. PDF report").

interface IEntry {
    key: string;
    title: string;
    sheet: number;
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

const SHEETS = [{value: 1, label: 'Sheet 1'}, {value: 2, label: 'Sheet 2'}, {value: 0, label: 'Not printed'}];
// A4 portrait in points
const PAGE_W = 595.28, PAGE_H = 841.89, MARGIN = 40, BOTTOM = PAGE_H - 50;
const FONT = 9, MIN_FONT = 6.5, PAD = 4, HEAD_W = 80;

@Component({
    selector: 'dsw-pdf-report',
    standalone: true,
    template: '<div class="pdfr"></div>',
    // the list is built in code, not by the template: the styles are global, under the addon's own tag
    encapsulation: ViewEncapsulation.None,
    styles: [`
        dsw-pdf-report { display: block; height: 100%; overflow: auto; padding: 6px 10px; font-size: 13px; }
        dsw-pdf-report .pdfr-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
        dsw-pdf-report .pdfr-print { padding: 3px 14px; font-weight: 600; cursor: pointer; }
        dsw-pdf-report .pdfr-status { color: #555; font-size: 12px; }
        dsw-pdf-report table { border-collapse: collapse; width: 100%; }
        dsw-pdf-report td { padding: 2px 4px; border-bottom: 1px solid #e4e4e4; white-space: nowrap; }
        dsw-pdf-report td.pdfr-title { white-space: normal; }
        dsw-pdf-report tr.pdfr-off td.pdfr-title { color: #999; }
        dsw-pdf-report button.pdfr-up, dsw-pdf-report button.pdfr-down { padding: 0 5px; margin-right: 2px; cursor: pointer; }
        dsw-pdf-report select.pdfr-sheet { font-size: 12px; width: auto; min-width: 105px; }
    `]
})
export class PdfReport extends BaseWidget implements AfterViewInit {
    static AddonInfo: IAddonInfo = {
        type: 'custom'
    };
    private entries: IEntry[] = [];
    private status = '';

    // no data source of its own: no MDX request, no "Widget without MDX"
    requestData() {
        this.hideLoading();
        this.clearError();
    }

    getMDX() {
        return '';
    }

    ngAfterViewInit() {
        this.load();
        this.render();
    }

    // --- the widgets of the dashboard and their arrangement

    // the other widgets of the dashboard in the order DSW shows them, with their grid item (same order as the list)
    private widgets(): { key: string, title: string, el: HTMLElement | null }[] {
        const list = this.dbs.getWidgets() || [];
        const items = Array.from(document.querySelectorAll('gridster-item')) as HTMLElement[];
        const titleOf = (el: HTMLElement) => (el.querySelector('.title-text')?.textContent || '').trim();
        const used = new Set<HTMLElement>();
        return list.map((w, i) => {
            const title = (w.title || w.name || '').trim();
            let el: HTMLElement | null = items.length === list.length ? items[i] : null;
            if (!el) {
                el = items.find(it => !used.has(it) && titleOf(it) === title) || null;
            }
            if (el) {
                used.add(el);
            }
            return {key: w.name || ('#' + i), title, el};
        }).filter(w => w.key !== this.widget.name);
    }

    private settings(): any {
        return (this.ss.getWidgetsSettings(this.widget.dashboard) || {})[this.widget.name]?.pdfReport || {};
    }

    // the saved order and sheets; a widget the arrangement does not know yet goes last, on Sheet 1
    private load() {
        const saved = this.settings();
        const order: string[] = saved.order || [];
        const sheets = saved.sheets || {};
        const pos = (key: string, i: number) => order.indexOf(key) === -1 ? order.length + i : order.indexOf(key);
        this.entries = this.widgets()
            .map((w, i) => ({key: w.key, title: w.title, sheet: sheets[w.key] === undefined ? 1 : Number(sheets[w.key]), pos: pos(w.key, i)}))
            .sort((a, b) => a.pos - b.pos)
            .map(({key, title, sheet}) => ({key, title, sheet}));
    }

    // kept by DSW with the other settings of the dashboard's widgets (the browser's storage of DSW)
    private save() {
        const all = this.ss.getWidgetsSettings(this.widget.dashboard) || {};
        const own = all[this.widget.name] || {};
        own.pdfReport = {
            order: this.entries.map(e => e.key),
            sheets: this.entries.reduce((m, e) => (m[e.key] = e.sheet, m), {} as { [key: string]: number })
        };
        all[this.widget.name] = own;
        this.ss.setWidgetsSettings(all, this.widget.dashboard);
    }

    private move(i: number, by: number) {
        const j = i + by;
        if (j < 0 || j >= this.entries.length) {
            return;
        }
        [this.entries[i], this.entries[j]] = [this.entries[j], this.entries[i]];
        this.save();
        this.render();
    }

    private render() {
        const root = (this.el.nativeElement as HTMLElement).querySelector('.pdfr') as HTMLElement;
        if (!root) {
            return;
        }
        root.innerHTML = '';
        const bar = document.createElement('div');
        bar.className = 'pdfr-bar';
        const print = document.createElement('button');
        print.className = 'pdfr-print';
        print.textContent = 'PDF';
        print.title = 'Print the sheets as one PDF file';
        print.onclick = () => void this.makePdf();
        const status = document.createElement('span');
        status.className = 'pdfr-status';
        const counts = [1, 2].map(s => this.entries.filter(e => e.sheet === s).length);
        status.textContent = this.status || `Sheet 1: ${counts[0]} widgets, Sheet 2: ${counts[1]}`;
        bar.append(print, status);
        root.appendChild(bar);

        const table = document.createElement('table');
        this.entries.forEach((e, i) => {
            const tr = document.createElement('tr');
            tr.className = 'pdfr-row' + (e.sheet ? '' : ' pdfr-off');
            tr.dataset['key'] = e.key;
            const arrows = document.createElement('td');
            const up = document.createElement('button');
            up.className = 'pdfr-up';
            up.textContent = '\u25B2';
            up.title = 'Earlier in the PDF';
            up.disabled = i === 0;
            up.onclick = () => this.move(i, -1);
            const down = document.createElement('button');
            down.className = 'pdfr-down';
            down.textContent = '\u25BC';
            down.title = 'Later in the PDF';
            down.disabled = i === this.entries.length - 1;
            down.onclick = () => this.move(i, 1);
            arrows.append(up, down);
            const title = document.createElement('td');
            title.className = 'pdfr-title';
            title.textContent = e.title;
            const cell = document.createElement('td');
            const select = document.createElement('select');
            select.className = 'pdfr-sheet';
            SHEETS.forEach(s => {
                const o = document.createElement('option');
                o.value = String(s.value);
                o.textContent = s.label;
                select.appendChild(o);
            });
            select.value = String(e.sheet);
            select.onchange = () => {
                e.sheet = Number(select.value);
                this.status = '';
                this.save();
                this.render();
            };
            cell.appendChild(select);
            tr.append(arrows, title, cell);
            table.appendChild(tr);
        });
        root.appendChild(table);
    }

    // --- what a widget shows, as the PDF prints it

    // a table element as a grid of text, the cells it spans filled with "" (rowspan, colspan)
    private grid(table: Element | null): string[][] {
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
    private pivot(el: HTMLElement): IBlock {
        const top = this.grid(el.querySelector('.lpt-topHeader table'));
        const left = this.grid(el.querySelector('.lpt-leftHeader table'));
        const data = this.grid(el.querySelector('.lpt-tableBlock table'));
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
    private async picture(svg: SVGSVGElement): Promise<IBlock | null> {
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
        const canvas = document.createElement('canvas');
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

    // a widget's content: its pivot table, its chart, another table, or its text
    private async content(el: HTMLElement | null): Promise<IBlock> {
        if (!el) {
            return {kind: 'text', lines: ['(not on the screen)']};
        }
        const lpt = el.querySelector('.lpt') as HTMLElement;
        if (lpt) {
            return this.pivot(lpt);
        }
        const svg = el.querySelector('svg.highcharts-root') as SVGSVGElement;
        if (svg) {
            try {
                const block = await this.picture(svg);
                if (block) {
                    return block;
                }
            } catch (e) {
                // the picture failed: the chart's title stays with a line below
            }
            return {kind: 'text', lines: ['(chart: see DeepSeeWeb)']};
        }
        const table = el.querySelector('table');
        if (table) {
            const rows = this.grid(table);
            return {kind: 'table', rows, head: 0, left: 1};
        }
        const header = el.querySelector('dsw-widget-header, .header');
        const lines = (el.innerText || '').split('\n').map(s => s.trim()).filter(s => s && s !== (header?.textContent || '').trim());
        return {kind: 'text', lines: lines.length ? lines.slice(0, 60) : ['(empty)']};
    }

    // --- the PDF

    private async makePdf() {
        const lib = (window as any).jspdf;
        if (!lib || !lib.jsPDF) {
            this.status = 'jsPDF is not loaded';
            this.render();
            return;
        }
        this.load();
        const els = new Map(this.widgets().map(w => [w.key, w.el]));
        const sheets = [1, 2].map(s => this.entries.filter(e => e.sheet === s)).filter(l => l.length);
        if (!sheets.length) {
            this.status = 'Nothing to print: every widget is "Not printed"';
            this.render();
            return;
        }
        const doc = new lib.jsPDF({unit: 'pt', format: 'a4', orientation: 'portrait', compress: false});
        const dashboard = this.dbs.dashboard?.value?.info?.title || String(this.widget.dashboard || '').split('/').pop()?.replace(/\.dashboard$/, '') || 'Dashboard';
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
        for (let s = 0; s < sheets.length; s++) {
            const label = SHEETS.find(x => x.value === sheets[s][0].sheet)?.label || '';
            if (s > 0) {
                doc.addPage();
            }
            head(label, false);
            for (const e of sheets[s]) {
                const block = await this.content(els.get(e.key) || null);
                const newPage = () => {
                    doc.addPage();
                    head(label, true);
                };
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
        }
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
        doc.save(file);
        this.status = `PDF: ${pages} page${pages === 1 ? '' : 's'}, ${printed} widgets on ${sheets.length} sheet${sheets.length === 1 ? '' : 's'}`;
        this.render();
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
