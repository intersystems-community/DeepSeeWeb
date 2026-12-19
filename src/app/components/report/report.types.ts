/**
 * Report Studio data model.
 * A report is an ordered list of pages; every page holds an ordered list of blocks
 * (IRIS BI widgets taken from one or several dashboards, or free text notes).
 */

export type PaperSize = 'a4' | 'letter';
export type Orientation = 'portrait' | 'landscape';
export type BlockSize = 's' | 'm' | 'l' | 'xl';
export type BlockKind = 'widget' | 'note';

export interface IReportBlock {
  id: string;
  kind: BlockKind;
  title: string;
  size: BlockSize;
  /** 1 = half width (only on two column pages), 2 = full width */
  span: 1 | 2;
  // Widget blocks
  dashboard?: string;
  dashboardTitle?: string;
  widget?: string;
  widgetType?: string;
  // Note blocks
  text?: string;
}

export interface IReportPage {
  id: string;
  title: string;
  columns: 1 | 2;
  blocks: IReportBlock[];
}

export interface IReport {
  id: string;
  namespace: string;
  title: string;
  subtitle: string;
  author: string;
  paper: PaperSize;
  orientation: Orientation;
  cover: boolean;
  pageNumbers: boolean;
  showDate: boolean;
  accent: string;
  pages: IReportPage[];
  created: number;
  updated: number;
}

/** Widget that can be placed on a page */
export interface ICatalogWidget {
  dashboard: string;
  dashboardTitle: string;
  name: string;
  title: string;
  type: string;
  subtype: string;
}

/** Paper sizes in CSS pixels (96 dpi) and millimetres */
export const PAPER: Record<PaperSize, { w: number; h: number; mmW: number; mmH: number; label: string }> = {
  a4: {w: 794, h: 1123, mmW: 210, mmH: 297, label: 'A4'},
  letter: {w: 816, h: 1056, mmW: 215.9, mmH: 279.4, label: 'Letter'}
};

/** Page geometry shared by the editor, the snapshot renderer and the PDF writer */
export const PAGE_MARGIN = 56;
export const PAGE_HEADER = 74;
export const PAGE_FOOTER = 40;
export const BLOCK_GAP = 20;
export const BLOCK_TITLE = 34;

export const BLOCK_HEIGHTS: Record<Exclude<BlockSize, 'xl'>, number> = {
  s: 190,
  m: 290,
  l: 430
};

export const ACCENTS = [
  {name: 'Graphite', value: '#111827'},
  {name: 'Cobalt', value: '#1a5cff'},
  {name: 'Lagoon', value: '#0e8a7d'},
  {name: 'Saffron', value: '#d97706'},
  {name: 'Garnet', value: '#c2344d'},
  {name: 'Iris', value: '#6d4aff'}
];
