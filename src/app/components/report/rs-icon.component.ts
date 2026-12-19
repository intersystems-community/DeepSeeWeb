import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';

/** Stroke icons drawn on a 24px grid (1.75px stroke), used only by Report Studio */
const PATHS: Record<string, string> = {
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  print: 'M7 9V4h10v5M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 14h10v6H7z',
  bar: 'M5 20V11M10 20V5M15 20v-7M20 20V9',
  line: 'M3 17l5-6 4 3 5-7 4 4',
  pie: 'M12 3a9 9 0 1 0 9 9h-9zM15 3.5A9 9 0 0 1 20.5 9H15z',
  table: 'M4 5h16v14H4zM4 10h16M4 15h16M10 5v14',
  kpi: 'M4 16a8 8 0 0 1 16 0M12 16l4-5',
  map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14',
  text: 'M5 6h14M5 11h14M5 16h9',
  chart: 'M4 4v16h16M8 15l3-4 3 2 4-6',
  note: 'M5 4h10l4 4v12H5zM15 4v4h4M8 12h8M8 16h5',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  columns1: 'M5 4h14v16H5z',
  columns2: 'M4 4h7v16H4zM13 4h7v16h-7z',
  half: 'M4 6h7v12H4zM13 6h7v12h-7z',
  full: 'M4 6h16v12H4z',
  refresh: 'M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  alert: 'M12 9v4M12 17h.01M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  file: 'M6 3h9l5 5v13H6zM14 3v6h6',
  folder: 'M3 6h6l2 2h10v11H3z',
  chevron: 'M8 10l4 4 4-4',
  portrait: 'M7 3h10v18H7z',
  landscape: 'M3 7h18v10H3z',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  upload: 'M12 20V9M7 14l5-5 5 5M5 4h14',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  wand: 'M15 4V2M15 10V8M11 6h2M17 6h2M4 20L14 10',
  keyboard: 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10'
};

@Component({
  selector: 'rs-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 24 24" [attr.width]="size()" [attr.height]="size()" aria-hidden="true"
         fill="none" stroke="currentColor" [attr.stroke-width]="stroke()" stroke-linecap="round" stroke-linejoin="round">
      <path [attr.d]="d()"></path>
    </svg>`,
  styles: [':host{display:inline-flex;line-height:0;flex:none}']
})
export class RsIconComponent {
  name = input.required<string>();
  size = input(18);
  stroke = input(1.75);
  d = computed(() => PATHS[this.name()] || PATHS['chart']);
}
