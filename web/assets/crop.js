export const cropScale = 96 / 72;
export const cropEdges = ['top', 'right', 'bottom', 'left'];

const pixels = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2});
const horizontal = new Set(['left', 'right']);

export function convertMargins(margins, size, from, to) {
  if (from === to) return margins;
  return Object.fromEntries(cropEdges.map(edge => {
    const unit = (horizontal.has(edge) ? size.width : size.height) / 100;
    return [edge, from === 'percent' ? margins[edge] * unit : margins[edge] / unit];
  }));
}

export function cropRectangle(margins, size, unit) {
  if (cropEdges.some(edge => !Number.isFinite(margins[edge]) || margins[edge] < 0)) return null;
  const {top, right, bottom, left} = convertMargins(margins, size, unit, 'px');
  const width = size.width - left - right;
  const height = size.height - top - bottom;
  return width > 0 && height > 0 ? {x: left, y: top, width, height} : null;
}

export function rectangleMargins(rect, size, unit) {
  return convertMargins({
    top: rect.y,
    right: Math.max(0, size.width - rect.x - rect.width),
    bottom: Math.max(0, size.height - rect.y - rect.height),
    left: rect.x
  }, size, 'px', unit);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function createCropEditor(canvas, size, change, canEdit) {
  const stage = document.createElement('div');
  stage.className = 'crop-stage';
  const selection = document.createElement('div');
  selection.className = 'crop-selection';
  selection.setAttribute('aria-hidden', 'true');
  for (const edge of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) {
    const handle = document.createElement('span');
    handle.className = 'crop-handle';
    handle.dataset.edge = edge;
    selection.append(handle);
  }
  const dimensions = document.createElement('output');
  dimensions.className = 'crop-dimensions';
  stage.append(canvas, selection);

  let rectangle;
  let drag;

  function update(rect) {
    rectangle = rect;
    selection.hidden = !rect;
    const fullPage = rect && rect.width === size.width && rect.height === size.height;
    selection.classList.toggle('full-page', Boolean(fullPage));
    dimensions.classList.toggle('invalid', !rect);
    if (!rect) {
      dimensions.textContent = '选框超出预览页或尺寸无效';
      return;
    }
    selection.style.left = (rect.x / size.width * 100) + '%';
    selection.style.top = (rect.y / size.height * 100) + '%';
    selection.style.width = (rect.width / size.width * 100) + '%';
    selection.style.height = (rect.height / size.height * 100) + '%';
    const label = '宽 ' + pixels.format(rect.width) + ' × 高 ' + pixels.format(rect.height) + ' px';
    if (dimensions.value !== label) dimensions.value = label;
  }

  function point(event) {
    const bounds = stage.getBoundingClientRect();
    return {
      x: clamp((event.clientX - bounds.left) / bounds.width, 0, 1) * size.width,
      y: clamp((event.clientY - bounds.top) / bounds.height, 0, 1) * size.height
    };
  }

  stage.addEventListener('pointerdown', event => {
    if (!canEdit() || !event.isPrimary || event.button !== 0) return;
    const edge = event.target.dataset.edge || '';
    const inside = rectangle && selection.contains(event.target) && !selection.classList.contains('full-page');
    drag = {
      id: event.pointerId,
      start: point(event),
      original: rectangle,
      mode: edge ? 'resize' : inside ? 'move' : 'draw',
      edge
    };
    stage.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  stage.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id || !canEdit()) return;
    const current = point(event);
    const {start, original, mode, edge} = drag;
    const minWidth = Math.min(1, size.width, original?.width ?? size.width);
    const minHeight = Math.min(1, size.height, original?.height ?? size.height);
    if (mode === 'draw') {
      const width = Math.abs(current.x - start.x);
      const height = Math.abs(current.y - start.y);
      if (width >= minWidth && height >= minHeight) {
        change({x: Math.min(start.x, current.x), y: Math.min(start.y, current.y), width, height});
      }
      return;
    }
    const dx = current.x - start.x;
    const dy = current.y - start.y;
    if (mode === 'move') {
      change({
        ...original,
        x: clamp(original.x + dx, 0, Math.max(0, size.width - original.width)),
        y: clamp(original.y + dy, 0, Math.max(0, size.height - original.height))
      });
      return;
    }
    let {x, y} = original;
    let right = Math.min(size.width, x + original.width);
    let bottom = Math.min(size.height, y + original.height);
    if (edge.includes('w')) x = clamp(x + dx, 0, right - minWidth);
    if (edge.includes('n')) y = clamp(y + dy, 0, bottom - minHeight);
    if (edge.includes('e')) right = clamp(right + dx, x + minWidth, size.width);
    if (edge.includes('s')) bottom = clamp(bottom + dy, y + minHeight, size.height);
    change({x, y, width: right - x, height: bottom - y});
  });

  stage.addEventListener('lostpointercapture', event => {
    if (event.pointerId === drag?.id) drag = null;
  });

  return {stage, dimensions, update};
}
