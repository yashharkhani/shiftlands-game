// Icons: one path string per icon, 24 x 24 box, stroked. The same data feeds inline SVG (DOM) and Path2D (canvas maps).
const o = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0`;
export const ICON: Record<string, string> = {
  car: `M2.5 16.5v-4l2.6-1.3 2.2-3.7h7.6l3 3.7 3.6 1.3v4h-2M9.5 16.5h5M5 16.5H2.5${o(7.2, 16.7, 2)}${o(16.8, 16.7, 2)}`,
  bike: `${o(5.5, 16, 3.5)}${o(18.5, 16, 3.5)}M5.5 16l4-6.5h5.5l3.5 6.5M9.5 9.5L8.5 7h-2.5M14.5 9.5l1-3h3`,
  boat: 'M2.5 15h19l-3.2 5H5.7zM12 3v12M12 4l6.5 9H12',
  jet: 'M12 2l2 7 8 5v2.2l-8-2.2-.6 5 2.6 2v1.3L12 21l-4 1.5v-1.3l2.6-2-.6-5-8 2.2V14l8-5z',
  delivery: 'M3.5 7.5L12 3.5l8.5 4v9L12 20.5l-8.5-4zM3.5 7.5L12 11.5l8.5-4M12 11.5v9',
  race: 'M5 21V3.5M5 4.5h13.5l-2.6 3.8 2.6 3.7H5',
  'time-trial': `${o(12, 13.5, 7.8)}M12 13.5V8.5M9.5 2.5h5M18.5 6l1.4-1.4`,
  'air-rings': `${o(12, 12, 9)}${o(12, 12, 4.5)}`,
  'boat-slalom': 'M3 20.5h18M5 20.5l2.8-13 2.8 13M13.4 20.5l2.8-13 2.8 13',
  explore: `${o(12, 12, 9)}M15.8 8.2l-2.1 5.5-5.5 2.1 2.1-5.5z`,
  stunt: 'M13.5 2L5 13.5h6l-1 8.5 9-12h-6.2z',
  multi: 'M4 8h14.5M15.5 4.5L19 8l-3.5 3.5M20 16H5.5M8.5 12.5L5 16l3.5 3.5',
  town: 'M3 20.5v-9l5-4 5 4v9M13 20.5v-7l4-3 4 3v7M2 20.5h20M7 20.5v-4h2.5v4',
  dock: `${o(12, 5, 2)}M12 7v14M6 13.5a6 6 0 0 0 12 0M8.5 11H15.5M4.5 13.5H7.5M16.5 13.5h3`,
  airstrip: 'M9 21.5L10.4 2.5h3.2L15 21.5M12 5.5v2.5M12 10.5v2.5M12 15.5v2.5',
  peak: 'M2 20.5l7.3-13 4.2 7.3 2.8-4.3 5.7 10zM9.3 7.5l-2 3.7',
  landmark: `M12 21.5s-6.5-6-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 15.5 12 21.5 12 21.5z${o(12, 10.2, 2.2)}`,
  map: 'M3 6.5l6-2.3 6 2.3 6-2.3v13.3l-6 2.3-6-2.3-6 2.3zM9 4.2v13.3M15 6.5v13.3',
  close: 'M5.5 5.5l13 13M18.5 5.5l-13 13',
  pause: 'M8.5 5v14M15.5 5v14',
  check: 'M4.5 12.5l5 5 10-11',
  lock: 'M6 11h12v9.5H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  back: 'M14.5 5l-7 7 7 7M8 12h12',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  locate: `${o(12, 12, 4)}M12 2v4.5M12 17.5V22M2 12h4.5M17.5 12H22`,
  gear: `${o(12, 12, 3.2)}M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1`,
  bolt: 'M13.5 2L5 13.5h6l-1 8.5 9-12h-6.2z',
  book: 'M4 4.5h6a2.5 2.5 0 0 1 2 1v14a2.5 2.5 0 0 0-2-1H4zM20 4.5h-6a2.5 2.5 0 0 0-2 1v14a2.5 2.5 0 0 1 2-1h6z',
  taxi: 'M2.5 17v-4.5l2.6-1.2 2.2-3.8h9.4l2.2 3.8 2.6 1.2V17h-2M8 17h8M5.5 17H4M9.5 7.5V5h5v2.5M7 14.5h2M15 14.5h2',
  rescue: `${o(12, 12, 8.5)}${o(12, 12, 3.8)}M6 6l3.3 3.3M18 6l-3.3 3.3M6 18l3.3-3.3M18 18l-3.3-3.3`,
  survey: `M3.5 8h4l1.5-2.5h6L16.5 8h4v11h-17z${o(12, 13.2, 3.6)}`,
};
export const STAR = 'M12 2.8l2.8 5.8 6.4.9-4.6 4.5 1.1 6.3L12 17.2 6.3 20.3l1.1-6.3L2.8 9.5l6.4-.9z';
export function svg(name: string, cls = ''): string {
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${ICON[name] ?? ICON.landmark}"/></svg>`;
}
const cache: Record<string, Path2D> = {};
export function path2d(name: string): Path2D { return cache[name] ??= new Path2D(ICON[name] ?? ICON.landmark); }
export const MISSION_NAMES: Record<string, string> = { delivery: 'Delivery', race: 'Race', 'time-trial': 'Time trial', 'air-rings': 'Air rings', 'boat-slalom': 'Slalom', explore: 'Explore', stunt: 'Stunts', multi: 'Multi-form', rescue: 'Rescue', survey: 'Survey', taxi: 'Taxi' };
export const FORM_NAMES: Record<string, string> = { car: 'Car', bike: 'Bike', boat: 'Boat', jet: 'Jet', any: 'Any vehicle' };
