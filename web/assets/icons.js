const shapes = {
  document: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6m-6 4h6',
  shield: 'M12 22s7-4 7-10V5l-7-3-7 3v7c0 6 7 10 7 10z M9 12l2 2 4-4',
  upload: 'M5 16v4h14v-4 M12 4v12 M7 9l5-5 5 5',
  plus: 'M12 5v14 M5 12h14',
  layers: 'M12 3l9 5-9 5-9-5z M3 12l9 5 9-5 M3 16l9 5 9-5',
  undo: 'M9 6l-5 5 5 5 M4 11h10a5 5 0 0 1 5 5v3',
  download: 'M5 16v4h14v-4 M12 4v11 M7 10l5 5 5-5',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 6v6l4 2',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12 M18 6L6 18',
  merge: 'M5 3v4l7 6v8 M19 3v4l-7 6 M8 17l4 4 4-4',
  split: 'M12 3v8l-7 6v4 M12 11l7 6v4 M16 18l3 3 3-3 M2 18l3 3 3-3',
  extract: 'M10 3H5v18h14v-6 M11 12l8-8 M13 4h6v6',
  trash: 'M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
  reorder: 'M7 20V4 M4 7l3-3 3 3 M17 4v16m-3-3l3 3 3-3',
  rotate: 'M4 10a8 8 0 1 1 2 8 M4 4v6h6',
  crop: 'M6 3v15h15 M3 6h15v15',
  compress: 'M4 4l6 6 M4 10h6V4 M20 20l-6-6 M14 20v-6h6',
  stamp: 'M7 14h10l3 4H4z M9 14l.5-4A3.5 3.5 0 1 1 5 0l.5 4 M5 21h14',
  number: 'M10 4L7 20 M17 4l-3 16 M5 9h15 M4 15h15',
  repair: 'M14 6l4 4 M4 20l3-1 13-13-3-3L4 16z M4 4v4m-2-2h4 M19 15v4m-2-2h4',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
  unlock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 7.5-2 M12 14v3',
  clean: 'M4 16l9-11 6 5-9 11H7z M8 12l6 5 M10 21h10',
  image: 'M3 4h18v16H3z M3 16l5-5 5 5 3-3 5 5 M16 8h.01',
  text: 'M5 7V4h14v3 M12 4v16 M8 20h8',
  check: 'M5 12l4 4L19 6'
};

export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.65');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', shapes[name]);
  svg.append(path);
  return svg;
}
