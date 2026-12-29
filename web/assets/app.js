import {convertMargins, createCropEditor, cropEdges, cropRectangle, cropScale, rectangleMargins} from './crop.js';
import {icon} from './icons.js';
import {baseName, groups, multiTools, optionsForPages, pageSpec, pageTools, paperSizes, parsePages, qpdfTools, requiredPages, sequence, toolMap} from './tools.js';

const idleMinutes = 30;
const downloadUrlSeconds = 30;
const previewPagesPerBatch = 12;
const rasterLimits = {maxPixels: 16_000_000, maxDimension: 8192};

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const idleLimit = idleMinutes * 60_000;
const idleLabel = '闲置 ' + idleMinutes + ' 分钟';
const urlTimers = new Map();
let queue = [];
let marked = new Set();
let activeId = null;
let latest = [];
let undo = null;
let chosenTool = 'merge';
let nextId = 0;
let busy = false;
let lastActivity = Date.now();
let expireTimer;
let preview = null;
let pageStart = 0;
let pageBatch = previewPagesPerBatch;
let cropPage = 1;
let cropUnit = 'px';
let cropPreview = null;
let order = null;
let thumbnailJob = null;
let processor = null;
let exportTask = null;
let generation = 0;
let dragDepth = 0;

for (const element of document.querySelectorAll('[data-icon]')) element.append(icon(element.dataset.icon));
ui['expiry-label'].textContent = idleLabel + '自动清空';
ui.expiry.hidden = false;

function button(label, glyph, handler, disabled = false) {
  const control = document.createElement('button');
  control.type = 'button';
  control.className = 'icon-button';
  control.title = label;
  control.setAttribute('aria-label', label);
  control.disabled = disabled;
  control.append(icon(glyph));
  control.addEventListener('click', handler);
  return control;
}

for (const [name, items] of groups) {
  const options = document.createElement('optgroup');
  options.label = name;
  const section = document.createElement('section');
  section.className = 'tool-group';
  const label = document.createElement('h3');
  label.className = 'group-label';
  label.textContent = name;
  const buttons = document.createElement('div');
  buttons.className = 'group-buttons';
  for (const [id, title, glyph] of items) {
    options.append(new Option(title, id));
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'tool-button';
    control.dataset.tool = id;
    control.append(icon(glyph), title);
    control.addEventListener('click', () => selectTool(id));
    buttons.append(control);
  }
  section.append(label, buttons);
  ui.tools.append(section);
  ui['tool-select'].append(options);
}
ui['tool-select'].addEventListener('change', event => selectTool(event.target.value));

const toolButtons = [...ui.tools.querySelectorAll('button')];
const current = () => queue.find(file => file.id === activeId);
const multiInputs = kind => queue.filter(file => file.kind === kind && marked.has(file.id));

function operationInputs(id) {
  const selected = multiInputs(multiTools[id] ?? 'pdf');
  if (selected.length || multiTools[id]) return selected;
  const item = current();
  return item?.kind === 'pdf' ? [item] : [];
}

function sizeLabel(size) {
  if (size < 1024) return size + ' B';
  if (size < 1024 ** 2) return (size / 1024).toFixed(1) + ' KB';
  return (size / 1024 ** 2).toFixed(1) + ' MB';
}

function feedback(message = '', state = '') {
  ui.feedback.className = 'feedback' + (state ? ' ' + state : '');
  ui.feedback.textContent = message;
  ui.feedback.hidden = !message;
}

function selectTool(id) {
  if (busy || chosenTool === id) return;
  chosenTool = id;
  order = null;
  feedback();
  renderTool();
  renderPages();
  if (id === 'metadata' && preview?.doc && !preview.info) void loadMetadata(preview);
}

function renderTool() {
  const tool = toolMap.get(chosenTool);
  ui['tool-category'].textContent = tool.category;
  ui['tool-name'].textContent = tool.name;
  ui['tool-help'].textContent = tool.description;
  ui['tool-icon'].replaceChildren(icon(tool.icon));
  ui['tool-select'].value = chosenTool;
  for (const control of toolButtons) control.setAttribute('aria-current', String(control.dataset.tool === chosenTool));

  const fragment = document.createDocumentFragment();
  for (const [name, title, type, value, settings = {}] of tool.fields) {
    const label = document.createElement('label');
    label.className = settings.wide ? 'field wide' : 'field';
    const text = document.createElement('span');
    text.textContent = title;
    const input = document.createElement(type === 'select' ? 'select' : 'input');
    input.name = name;
    if (type === 'select') {
      for (const [key, description] of value) input.add(new Option(description, key));
    } else {
      input.type = type;
      input.value = value;
      for (const attribute of ['min', 'max', 'step', 'placeholder', 'maxLength', 'required']) {
        if (attribute in settings) input[attribute] = settings[attribute];
      }
      if (name === 'pages' && requiredPages.has(chosenTool)) input.required = true;
      if (type === 'number') input.required = true;
      if (type === 'password') input.autocomplete = chosenTool === 'protect' ? 'new-password' : 'off';
      if (name === 'pages' && chosenTool === 'reorder') input.placeholder = '例如 3,1-2,4';
    }
    label.append(text, input);
    fragment.append(label);
  }
  ui.fields.replaceChildren(fragment);
  if (chosenTool === 'crop') cropUnit = ui.operation.elements.unit.value;

  const info = preview?.entryId === activeId ? preview.info : null;
  if (chosenTool === 'metadata' && info) setMetadataFields(info);
  updateForm();
  if (chosenTool === 'crop' && preview?.entryId === activeId) syncTiles();
}

function setMetadataFields(info) {
  for (const name of ['title', 'author', 'subject', 'keywords']) {
    const field = ui.operation.elements.namedItem(name);
    if (!field || field.dataset.touched) continue;
    const value = info[name.charAt(0).toUpperCase() + name.slice(1)];
    field.value = typeof value === 'string' ? value.slice(0, field.maxLength) : '';
  }
}

function updateForm() {
  const tool = toolMap.get(chosenTool);
  const inputs = operationInputs(chosenTool);
  let ready = false;
  let label;
  const kind = multiTools[chosenTool];
  const help = [];
  if (kind) {
    const count = inputs.length;
    ready = count >= (kind === 'pdf' ? 2 : 1);
    label = '已勾选 ' + count + (kind === 'pdf' ? ' 份 PDF' : ' 张图片');
    if (!ready) help.push(kind === 'pdf' ? '在工作区勾选至少两份 PDF。' : '在工作区勾选要转换的图片。');
  } else if (inputs.length) {
    const canRead = inputs.some(file => file.id !== activeId || (preview?.entryId === file.id && preview.doc));
    ready = canRead || chosenTool === 'unlock' || chosenTool === 'repair';
    label = marked.has(inputs[0].id) ? '已勾选 ' + inputs.length + ' 份 PDF'
      : preview?.doc ? '当前 PDF · ' + preview.doc.numPages + ' 页' : '当前 PDF';
    if (inputs.length > 1) help.push('每份 PDF 分别使用同一组参数。');
  } else {
    label = '请在工作区选择一份 PDF';
  }
  if (chosenTool === 'split' && ui.operation.elements.mode.value === 'range') {
    help.push('用分号隔开每份 PDF 的页码范围。');
  }
  if (pageTools.has(chosenTool)) {
    help.push(requiredPages.has(chosenTool) ? '填写页码，或勾选预览中的页面。' : '页码留空时应用到每份 PDF 的全部页面。');
  }
  if (chosenTool === 'crop') help.push('像素按 96 DPI 换算。选择的页面使用同一组边距。剪裁调整可见边界，框外的原始内容仍存在于 PDF 中。');
  if (chosenTool === 'text') help.push('扫描件需要先有 OCR 文本层。');

  for (const [name, , , , settings] of tool.fields) {
    const field = ui.operation.elements.namedItem(name);
    const visible = !settings?.when || ui.operation.elements.namedItem(settings.when[0]).value === settings.when[1];
    field.closest('label').hidden = !visible;
    field.disabled = busy || !visible;
  }
  ui['field-help'].textContent = help.join(' ');
  ui.operation.hidden = !queue.length;
  ui.scope.textContent = label;
  ui.run.textContent = busy ? '处理中…' : tool.action;
  ui.run.disabled = busy || !ready;
  ui['crop-preview-page'].disabled = busy;
  for (const check of ui.pages.querySelectorAll('.page-tile input')) check.disabled = busy;
  if (cropPreview) {
    cropPreview.checkbox.disabled = busy;
    cropPreview.reset.disabled = busy;
  }
}

function renderQueue() {
  const list = document.createDocumentFragment();
  queue.forEach((file, index) => {
    const row = document.createElement('li');
    row.className = 'file-row' + (activeId === file.id ? ' active' : '');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = marked.has(file.id);
    check.disabled = busy || file.kind === 'text';
    check.setAttribute('aria-label', '勾选 ' + file.name);
    check.addEventListener('change', () => {
      if (check.checked) marked.add(file.id);
      else marked.delete(file.id);
      updateForm();
    });
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'file-open';
    open.title = file.name;
    open.disabled = busy;
    open.setAttribute('aria-pressed', String(activeId === file.id));
    const name = document.createElement('strong');
    name.textContent = file.name;
    const details = document.createElement('small');
    details.textContent = (file.result ? '结果 · ' : '') + sizeLabel(file.blob.size);
    open.append(name, details);
    open.addEventListener('click', () => {
      if (activeId === file.id) return;
      activeId = file.id;
      feedback();
      refreshActive();
    });
    const actions = document.createElement('div');
    actions.className = 'file-actions';
    actions.append(
      button('下载 ' + file.name, 'download', () => downloadFile(file.blob, file.name), busy),
      button('移除 ' + file.name, 'close', () => removeFile(file.id), busy),
      button('上移 ' + file.name, 'up', () => moveFile(index, -1), busy || index === 0),
      button('下移 ' + file.name, 'down', () => moveFile(index, 1), busy || index === queue.length - 1)
    );
    row.append(check, open, actions);
    list.append(row);
  });
  ui.files.replaceChildren(list);
  ui.counter.textContent = queue.length;
  ui['queue-empty'].hidden = queue.length > 0;
  ui.clear.disabled = queue.length === 0;
  ui.undo.disabled = busy || !undo;
  ui.download.disabled = busy || latest.length === 0;
  ui['download-label'].textContent = latest.length > 1 ? '打包下载 (' + latest.length + ')' : '下载结果';
  ui.add.disabled = ui.choose.disabled = busy;
  ui['tool-select'].disabled = busy;
  for (const control of toolButtons) control.disabled = busy;
}

function refreshActive() {
  pageStart = 0;
  cropPage = 1;
  order = null;
  renderQueue();
  renderTool();
  void loadPreview(current());
}

function removeFile(id) {
  queue = queue.filter(file => file.id !== id);
  marked.delete(id);
  latest = latest.filter(item => item !== id);
  undo = null;
  if (activeId === id) {
    activeId = queue[0]?.id ?? null;
    refreshActive();
  } else {
    renderQueue();
    updateForm();
  }
  if (!queue.length) feedback();
}

function moveFile(index, offset) {
  const [file] = queue.splice(index, 1);
  queue.splice(index + offset, 0, file);
  undo = null;
  renderQueue();
}

function addFiles(incoming) {
  if (busy || !incoming.length) return;
  const entries = [];
  let skipped = 0;
  for (const file of incoming) {
    const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const image = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
    if (!file.size || (!pdf && !image)) {
      skipped++;
      continue;
    }
    entries.push({id: ++nextId, name: file.name, kind: pdf ? 'pdf' : 'image', blob: file});
  }
  if (entries.length) {
    undo = null;
    queue.push(...entries);
    for (const entry of entries) marked.add(entry.id);
    activeId ??= entries[0].id;
    touch();
    if (chosenTool === 'merge' && !queue.some(file => file.kind === 'pdf')) chosenTool = 'fromImages';
    if (preview?.entryId !== activeId) refreshActive();
    else {
      renderQueue();
      renderTool();
    }
  }
  feedback(skipped ? '已跳过 ' + skipped + ' 个空文件或不支持的文件。' : '', skipped ? 'error' : '');
}

function disposePreview() {
  thumbnailJob?.task?.cancel();
  thumbnailJob = null;
  cropPreview = null;
  const previous = preview;
  preview = null;
  if (previous?.url) URL.revokeObjectURL(previous.url);
  if (previous?.task) void previous.task.destroy().catch(() => {});
}

const pdfjsBase = new URL('../vendor/pdfjs/', import.meta.url).href;

async function pdfLibrary() {
  const pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pdfjsBase + 'pdf.worker.min.mjs';
  return pdfjs;
}

function createPdfTask(pdfjs, data) {
  return pdfjs.getDocument({
    data,
    isEvalSupported: false,
    iccUrl: pdfjsBase + 'iccs/',
    cMapUrl: pdfjsBase + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: pdfjsBase + 'standard_fonts/',
    wasmUrl: pdfjsBase + 'wasm/'
  });
}

async function loadPreview(file) {
  disposePreview();
  ui.empty.hidden = Boolean(file);
  ui.preview.hidden = !file;
  ui['page-nav'].hidden = true;
  ui.pages.replaceChildren();
  if (!file) return;
  ui['preview-name'].textContent = file.name;
  ui['preview-meta'].textContent = sizeLabel(file.blob.size);
  const view = {entryId: file.id};
  preview = view;
  updateForm();

  if (file.kind === 'image') {
    view.url = URL.createObjectURL(file.blob);
    const image = document.createElement('img');
    image.className = 'image-preview';
    image.alt = file.name;
    image.src = view.url;
    image.addEventListener('error', () => {
      if (preview === view) previewMessage('浏览器无法预览此图片。');
    });
    ui.pages.append(image);
    return;
  }
  if (file.kind === 'text') {
    previewMessage('TXT 文件可在工作区下载。');
    return;
  }
  previewMessage('正在读取 PDF…');
  try {
    const pdfjs = await pdfLibrary();
    if (preview !== view) return;
    const data = new Uint8Array(await file.blob.arrayBuffer());
    if (preview !== view) return;
    view.task = createPdfTask(pdfjs, data);
    view.doc = await view.task.promise;
    if (preview !== view) return;
    ui['preview-meta'].textContent = view.doc.numPages + ' 页 · ' + sizeLabel(file.blob.size);
    updateForm();
    renderPages();
    if (chosenTool === 'metadata') void loadMetadata(view);
  } catch (error) {
    if (preview !== view) return;
    const locked = error.name === 'PasswordException';
    previewMessage(locked ? 'PDF 需要打开密码' : '无法读取 PDF。可以尝试修复文件。', locked);
    void view.task?.destroy().catch(() => {});
    view.task = null;
    updateForm();
  }
}

async function loadMetadata(view) {
  try {
    const {info} = await view.doc.getMetadata();
    if (preview !== view) return;
    view.info = info;
    if (chosenTool === 'metadata') setMetadataFields(info);
  } catch {
    // A malformed metadata packet should not block editing the file.
  }
}

function previewMessage(message, unlock = false) {
  const paragraph = document.createElement('div');
  paragraph.className = 'preview-message';
  paragraph.textContent = message;
  if (unlock) {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'button secondary small';
    control.textContent = '解除密码';
    control.addEventListener('click', () => {
      selectTool('unlock');
      ui.operation.elements.password.focus();
    });
    paragraph.append(control);
  }
  ui.pages.replaceChildren(paragraph);
}

function selectedPages() {
  try {
    return new Set(parsePages(ui.operation.elements.pages?.value ?? '', preview.doc.numPages));
  } catch {
    return new Set();
  }
}

function syncTiles() {
  if (!preview?.doc) return;
  const selection = selectedPages();
  if (cropPreview) {
    const {number, size, editor, checkbox} = cropPreview;
    checkbox.checked = selection.has(number);
    editor.update(cropRectangle(readCropMargins(), size, cropUnit));
    return;
  }
  for (const tile of ui.pages.querySelectorAll('.page-tile')) {
    const page = Number(tile.dataset.page);
    const check = tile.querySelector('input');
    if (check) check.checked = selection.has(page);
  }
}

function readCropMargins() {
  return Object.fromEntries(cropEdges.map(edge => [edge, ui.operation.elements.namedItem(edge).valueAsNumber]));
}

function setCropMargins(margins) {
  for (const edge of cropEdges) {
    const field = ui.operation.elements.namedItem(edge);
    const value = margins[edge];
    field.value = Number.isFinite(value) ? String(Number(value.toFixed(6))) : '';
  }
  syncTiles();
}

function togglePage(number, checked) {
  const field = ui.operation.elements.pages;
  const pages = selectedPages();
  if (checked) pages.add(number);
  else pages.delete(number);
  field.value = pageSpec([...pages].sort((a, b) => a - b));
  syncTiles();
}

function updatePageBatch() {
  // The resolved grid lists each auto-fill column.
  const tracks = getComputedStyle(ui.pages).gridTemplateColumns;
  const columns = tracks.trim().split(/\s+/).length;
  const nextBatch = Math.ceil(previewPagesPerBatch / columns) * columns;
  if (pageBatch === nextBatch) return false;
  pageBatch = nextBatch;
  pageStart -= pageStart % pageBatch;
  return true;
}

function renderPages() {
  const doc = preview?.doc;
  if (!doc) return;
  thumbnailJob?.task?.cancel();
  cropPreview = null;
  const job = {doc};
  thumbnailJob = job;
  const crop = chosenTool === 'crop';
  ui['crop-preview-page'].hidden = !crop;
  ui.previous.setAttribute('aria-label', crop ? '上一页' : '上一组页面');
  ui.next.setAttribute('aria-label', crop ? '下一页' : '下一组页面');
  if (crop) {
    const pageInput = ui['crop-preview-page'];
    pageInput.value = cropPage;
    pageInput.max = doc.numPages;
    ui['page-nav'].hidden = doc.numPages <= 1;
    ui['page-span'].textContent = '/ ' + doc.numPages + ' 页';
    ui.previous.disabled = cropPage === 1;
    ui.next.disabled = cropPage === doc.numPages;
    previewMessage('正在绘制剪裁预览…');
    void renderCropPage(job, cropPage);
    return;
  }
  updatePageBatch();
  const allPages = chosenTool === 'reorder' && order ? order : null;
  const total = doc.numPages;
  const end = Math.min(pageStart + pageBatch, total);
  const entries = [];
  const fragment = document.createDocumentFragment();
  for (let index = pageStart; index < end; index++) {
    const number = allPages ? allPages[index] : index + 1;
    const tile = document.createElement('div');
    tile.className = 'page-tile';
    tile.dataset.page = number;
    const figure = document.createElement('figure');
    figure.className = 'page-figure';
    const caption = document.createElement('div');
    caption.className = 'page-caption';
    if (pageTools.has(chosenTool)) {
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.disabled = busy;
      checkbox.id = 'page-' + number;
      checkbox.addEventListener('change', () => togglePage(number, checkbox.checked));
      caption.append(checkbox);
    }
    const label = document.createElement('label');
    label.htmlFor = 'page-' + number;
    label.textContent = '第 ' + number + ' 页';
    caption.append(label);
    tile.append(figure, caption);
    if (chosenTool === 'reorder') enablePageDrag(tile, index, total);
    fragment.append(tile);
    entries.push({number, figure});
  }
  ui.pages.replaceChildren(fragment);
  ui['page-nav'].hidden = total <= pageBatch;
  ui['page-span'].textContent = (pageStart + 1) + '–' + end + ' / ' + total + ' 页';
  ui.previous.disabled = pageStart === 0;
  ui.next.disabled = end >= total;
  syncTiles();
  void renderThumbnails(job, entries);
}

async function renderCropPage(job, number) {
  let page;
  try {
    page = await job.doc.getPage(number);
    if (thumbnailJob !== job) return;
    const {width, height} = page.getViewport({scale: cropScale});
    const size = {width, height};
    const {maxPixels, maxDimension} = rasterLimits;
    const scale = Math.min(2, 1000 / width, 750 / height,
      Math.sqrt(maxPixels / (width * height)), maxDimension / Math.max(width, height));
    const viewport = page.getViewport({scale: cropScale * scale});
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    canvas.setAttribute('aria-label', '第 ' + number + ' 页剪裁预览');
    job.task = page.render({canvas, viewport});
    await job.task.promise;
    if (thumbnailJob !== job) return;

    const editor = createCropEditor(canvas, size,
      rect => setCropMargins(rectangleMargins(rect, size, cropUnit)),
      () => !busy && thumbnailJob === job);
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.addEventListener('change', () => togglePage(number, checkbox.checked));
    const label = document.createElement('label');
    label.className = 'crop-page-label';
    label.append(checkbox, '勾选第 ' + number + ' 页');
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'button quiet small';
    reset.textContent = '重置选框';
    reset.addEventListener('click', () => setCropMargins({top: 0, right: 0, bottom: 0, left: 0}));
    const controls = document.createElement('div');
    controls.className = 'crop-controls';
    controls.append(label, editor.dimensions, reset);
    const surface = document.createElement('div');
    surface.className = 'crop-preview';
    surface.append(controls, editor.stage);
    ui.pages.replaceChildren(surface);
    cropPreview = {editor, number, size, checkbox, reset};
    checkbox.disabled = reset.disabled = busy;
    syncTiles();
  } catch {
    if (thumbnailJob === job) previewMessage('无法绘制此页。仍可在下方输入剪裁边距。');
  } finally {
    job.task = null;
    page?.cleanup();
  }
}

function enablePageDrag(tile, targetIndex, count) {
  tile.draggable = true;
  tile.addEventListener('dragstart', event => {
    if (busy) return event.preventDefault();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/x-pdf-page', String(targetIndex));
  });
  tile.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('text/x-pdf-page')) return;
    event.preventDefault();
    tile.classList.add('is-target');
  });
  tile.addEventListener('dragleave', () => tile.classList.remove('is-target'));
  tile.addEventListener('drop', event => {
    const source = event.dataTransfer.getData('text/x-pdf-page');
    if (!source || busy) return;
    event.preventDefault();
    const from = Number(source);
    if (!Number.isInteger(from) || from < 0 || from >= count || from === targetIndex) return;
    order ??= sequence(count);
    const [moved] = order.splice(from, 1);
    order.splice(targetIndex, 0, moved);
    ui.operation.elements.pages.value = pageSpec(order);
    renderPages();
  });
}

async function renderThumbnails(job, entries) {
  for (const {number, figure} of entries) {
    if (thumbnailJob !== job) return;
    let page;
    try {
      page = await job.doc.getPage(number);
      if (thumbnailJob !== job) return;
      const normal = page.getViewport({scale: 1});
      const viewport = page.getViewport({scale: Math.min(150 / normal.width, 146 / normal.height)});
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      job.task = page.render({canvas, viewport});
      await job.task.promise;
      if (thumbnailJob !== job) return;
      const sheet = document.createElement('div');
      sheet.className = 'page-sheet';
      sheet.append(canvas);
      figure.append(sheet);
    } catch {
      if (thumbnailJob !== job) return;
      const fallback = document.createElement('span');
      fallback.textContent = '无法预览';
      figure.append(fallback);
    } finally {
      job.task = null;
      page?.cleanup();
    }
  }
}

function downloadFile(blob, name) {
  touch();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  urlTimers.set(url, setTimeout(() => releaseUrl(url), downloadUrlSeconds * 1000));
}

function releaseUrl(url) {
  clearTimeout(urlTimers.get(url));
  urlTimers.delete(url);
  URL.revokeObjectURL(url);
}

async function zipResults(results, token) {
  const {Zip, ZipPassThrough} = await import('../vendor/fflate/browser.js');
  const chunks = [];
  let zipError;
  const zip = new Zip((error, data) => {
    if (error) zipError = error;
    else chunks.push(data);
  });
  const names = new Set();
  for (const {name, blob} of results) {
    let uniqueName = name.replace(/[\\/]/g, '_');
    const stem = baseName(uniqueName);
    const extension = uniqueName.slice(stem.length);
    let number = 2;
    while (names.has(uniqueName)) uniqueName = stem + '-' + number++ + extension;
    names.add(uniqueName);
    const file = new ZipPassThrough(uniqueName);
    zip.add(file);
    const reader = blob.stream().getReader();
    try {
      while (generation === token) {
        if (zipError) throw zipError;
        const {done, value} = await reader.read();
        file.push(value ?? new Uint8Array(0), done);
        if (done) break;
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
    if (generation !== token) return null;
  }
  zip.end();
  if (zipError) throw zipError;
  return new Blob(chunks, {type: 'application/zip'});
}

async function downloadLatest() {
  const files = latest.map(id => queue.find(file => file.id === id)).filter(Boolean);
  if (files.length === 1) {
    downloadFile(files[0].blob, files[0].name);
    return;
  }
  if (!files.length || busy) return;
  const token = generation;
  setBusy(true, '正在打包下载…');
  try {
    const blob = await zipResults(files, token);
    if (blob && token === generation) {
      downloadFile(blob, 'pdf-results.zip');
      feedback('打包完成。');
    }
  } catch {
    if (token === generation) feedback('无法打包，可逐个下载文件。', 'error');
  } finally {
    if (token === generation) setBusy(false);
  }
}

function touch() {
  lastActivity = Date.now();
  if (queue.length && !expireTimer) expireTimer = setTimeout(checkExpiry, idleLimit);
}

function checkExpiry() {
  clearTimeout(expireTimer);
  expireTimer = null;
  if (!queue.length || busy) return;
  const remaining = idleLimit - (Date.now() - lastActivity);
  if (remaining <= 0) clearWorkspace('工作区' + idleLabel + '，文件已清空。');
  else expireTimer = setTimeout(checkExpiry, remaining);
}

function clearWorkspace(message) {
  generation++;
  processor?.cancel();
  processor = null;
  if (exportTask) void exportTask.destroy().catch(() => {});
  exportTask = null;
  clearTimeout(expireTimer);
  expireTimer = null;
  for (const url of urlTimers.keys()) releaseUrl(url);
  queue = [];
  marked.clear();
  latest = [];
  undo = null;
  activeId = null;
  busy = false;
  ui['file-input'].value = '';
  refreshActive();
  feedback(message);
}

function setBusy(value, message) {
  busy = value;
  if (message) feedback(message, 'busy');
  if (!value) touch();
  renderQueue();
  updateForm();
}

function makeOptions(id) {
  const values = Object.fromEntries(new FormData(ui.operation));
  if (id === 'crop') {
    values.margins = readCropMargins();
    values.pixelScale = cropScale;
    if (values.unit === 'percent' && !cropRectangle(values.margins, {width: 100, height: 100}, 'px')) {
      throw new Error('上下、左右的剪裁比例之和必须各小于 100%。');
    }
  }
  if (id === 'resize') {
    const custom = values.paper === 'custom';
    const dimensions = custom
      ? [Number(values.shortSide), Number(values.longSide)]
      : paperSizes.get(values.paper);
    const pointsPerUnit = custom && values.unit === 'in' ? 72 : 72 / 25.4;
    const [shortSide, longSide] = dimensions.map(side => side * pointsPerUnit);
    if (!(shortSide > 0 && longSide >= shortSide && Number.isFinite(longSide))) {
      throw new Error('请输入有效的纸张尺寸，短边应小于或等于长边。');
    }
    values.size = values.orientation === 'landscape' ? [longSide, shortSide] : [shortSide, longSide];
  }
  if (id === 'watermark' && !values.text.trim()) throw new Error('请填写水印文字。');
  if (id === 'protect') {
    if (values.password !== values.confirm) throw new Error('两次输入的密码不一致。');
    if (new TextEncoder().encode(values.password).length > 127 || values.password.includes('\u0000')) {
      throw new Error('密码不能超过 127 字节或包含空字符。');
    }
    delete values.confirm;
  }
  if (id === 'unlock' && values.password.includes('\u0000')) throw new Error('密码包含空字符。');
  return values;
}

function makeStamp(text) {
  const value = text.trim();
  if (!value) throw new Error('请填写水印文字。');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const font = '700 74px Inter, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  context.font = font;
  canvas.width = Math.min(rasterLimits.maxDimension, Math.ceil(context.measureText(value).width + 16));
  canvas.height = 100;
  context.font = font;
  context.fillStyle = '#294b3c';
  context.textBaseline = 'middle';
  context.fillText(value, 8, 49, canvas.width - 16);
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('无法生成水印。')), 'image/png'
  ));
}

async function runInWorker(id, files, options, token, report) {
  if (id === 'watermark' && !options.stamp) options.stamp = await makeStamp(options.text);
  if (token !== generation) return null;
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./processor.js', import.meta.url));
    const finish = (callback, value) => {
      worker.terminate();
      if (processor?.worker === worker) processor = null;
      callback(value);
    };
    processor = {worker, cancel: () => finish(reject, new DOMException('已清空文件。', 'AbortError'))};
    worker.onmessage = ({data}) => {
      if (data.progress) {
        report(data.progress + '…');
        return;
      }
      if (data.error) finish(reject, new Error(data.error));
      else finish(resolve, data);
    };
    worker.onerror = () => finish(reject, new Error('处理组件无法运行。请刷新后重试。'));
    worker.onmessageerror = () => finish(reject, new Error('无法读取处理结果。'));
    try {
      worker.postMessage({
        id,
        engine: qpdfTools.has(id) ? 'qpdf' : 'pdf-lib',
        files: files.map(file => file.blob),
        options,
        pageCount: preview?.entryId === files[0].id ? preview.doc?.numPages : undefined,
        raster: rasterLimits
      });
    } catch (error) {
      finish(reject, error);
    }
  });
}

async function renderExports(id, doc, options, token, report) {
  const outputs = [];
  const text = [];
  const canvas = id === 'toImages' ? document.createElement('canvas') : null;
  const mime = options.format === 'jpg' ? 'image/jpeg' : 'image/png';
  try {
    for (const [index, number] of options.pages.entries()) {
      if (token !== generation) return null;
      report('正在导出 ' + (index + 1) + ' / ' + options.pages.length + ' 页…');
      const page = await doc.getPage(number);
      try {
        if (id === 'text') {
          const {items} = await page.getTextContent({disableNormalization: false});
          text.push(items.filter(item => 'str' in item).map(item => item.str + (item.hasEOL ? '\n' : '')).join('').trim());
        } else {
          const normal = page.getViewport({scale: 1});
          const {maxPixels, maxDimension} = rasterLimits;
          const scale = Math.min(
            Number(options.dpi) / 72,
            Math.sqrt(maxPixels / (normal.width * normal.height)),
            maxDimension / Math.max(normal.width, normal.height)
          );
          const viewport = page.getViewport({scale});
          canvas.width = Math.max(1, Math.ceil(viewport.width));
          canvas.height = Math.max(1, Math.ceil(viewport.height));
          await page.render({canvas, viewport, background: '#fff'}).promise;
          const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, .9));
          if (!blob) throw new Error('浏览器无法导出第 ' + number + ' 页。');
          outputs.push(blob);
        }
      } finally {
        page.cleanup();
      }
    }
    if (id === 'text') {
      if (!text.some(Boolean)) throw new Error('选定页面没有可提取的文字。');
      outputs.push(new Blob([text.join('\n\n')], {type: 'text/plain;charset=utf-8'}));
    }
    return {parts: outputs, pages: options.pages};
  } finally {
    if (canvas) canvas.width = canvas.height = 1;
  }
}

async function exportFile(id, file, options, token, report) {
  let task;
  try {
    let doc = preview?.entryId === file.id ? preview.doc : null;
    if (!doc) {
      const pdfjs = await pdfLibrary();
      if (token !== generation) return null;
      const data = new Uint8Array(await file.blob.arrayBuffer());
      if (token !== generation) return null;
      task = createPdfTask(pdfjs, data);
      exportTask = task;
      doc = await task.promise;
    }
    return await renderExports(id, doc, optionsForPages(id, options, doc.numPages), token, report);
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('请先解除 PDF 密码保护。');
    throw error;
  } finally {
    if (task && exportTask === task) {
      exportTask = null;
      await task.destroy().catch(() => {});
    }
  }
}

const suffixes = {
  extract: 'ext', remove: 'rm', reorder: 'sort', rotate: 'rot',
  crop: 'crop', resize: 'resize', compress: 'comp', watermark: 'wm', number: 'num', metadata: 'meta',
  flatten: 'flat', repair: 'fix', protect: 'lock', unlock: 'unlock', strip: 'clean'
};
const isExport = id => id === 'toImages' || id === 'text';

function resultFiles(id, source, result, options) {
  const stem = baseName(source.name);
  const names = {
    merge: 'merged.pdf',
    fromImages: 'images.pdf',
    text: stem + '.txt'
  };
  return result.parts.map((blob, index) => {
    const kind = id === 'toImages' ? 'image' : id === 'text' ? 'text' : 'pdf';
    let name = names[id];
    if (id === 'toImages') name = stem + '-p' + result.pages[index] + '.' + options.format;
    if (id === 'split') name = stem + '-split-' + (index + 1) + '.pdf';
    name ??= stem + '-' + suffixes[id] + '.pdf';
    return {id: ++nextId, name, kind, blob, result: true};
  });
}

function applyResults(id, completed, options) {
  const replacements = new Map();
  const nextMarked = new Set(marked);
  const downloads = [];
  let firstOutput = null;
  let activeOutput = null;
  let generated = 0;

  for (const {inputs, result} of completed) {
    const [source] = inputs;
    if (result.sameSize) {
      downloads.push(source.id);
      continue;
    }
    const files = resultFiles(id, source, result, options);
    generated += files.length;
    if (isExport(id)) {
      replacements.set(source.id, [source, ...files]);
    } else {
      for (const file of inputs) {
        replacements.set(file.id, []);
        nextMarked.delete(file.id);
        if (file.id === activeId) activeOutput = files[0].id;
      }
      replacements.set(source.id, files);
      firstOutput ??= files[0].id;
    }
    for (const file of files) {
      if (file.kind !== 'text') nextMarked.add(file.id);
      downloads.push(file.id);
    }
  }

  if (replacements.size) {
    undo = {queue, marked, activeId, latest};
    queue = queue.flatMap(file => replacements.get(file.id) ?? [file]);
    marked = nextMarked;
    activeId = activeOutput ?? firstOutput ?? activeId;
    latest = downloads;
    refreshActive();
  } else {
    latest = downloads;
    renderQueue();
  }
  return generated;
}

function reportResults(id, completed, failures, generated) {
  const total = completed.length + failures.length;
  if (total === 1 && failures.length) {
    feedback(failures[0].message, 'error');
    return;
  }
  if (total === 1 && id === 'compress') {
    const {inputs, result} = completed[0];
    if (result.sameSize) {
      feedback('没有找到更小的版本，当前文件已可下载。');
    } else {
      const before = inputs[0].blob.size;
      const after = result.parts[0].size;
      const percent = ((1 - after / before) * 100).toFixed(1);
      feedback('压缩完成。' + sizeLabel(before) + ' → ' + sizeLabel(after) + '，减少 ' + percent + '%。');
    }
    return;
  }

  let summary = '处理完成，已生成 ' + generated + ' 个文件。';
  if (failures.length) {
    summary += ' ' + failures.length + ' 份未能处理。\n' + failures
      .map(({name, message}) => name + ' · ' + message).join('\n');
  }
  const kept = completed.filter(({result}) => result.sameSize).length;
  if (kept) summary += '\n' + kept + ' 份已保留原大小，可一起下载。';
  if (completed.some(({result}) => result.warning)) summary += '\n引擎报告了 PDF 结构警告，请核对结果。';
  feedback(summary, failures.length ? 'error' : '');
}

async function execute(event) {
  event.preventDefault();
  if (busy || ui.run.disabled) return;
  const id = chosenTool;
  const inputs = operationInputs(id);
  if (!inputs.length) return;
  const jobs = multiTools[id] ? [inputs] : inputs.map(file => [file]);
  const token = generation;
  let options;
  try {
    options = makeOptions(id);
  } catch (error) {
    feedback(error.message, 'error');
    return;
  }
  const action = '正在' + toolMap.get(id).action + '…';
  const completed = [];
  const failures = [];
  setBusy(true, action);
  try {
    for (const [index, files] of jobs.entries()) {
      const name = files[0].name;
      const position = jobs.length > 1 ? '(' + (index + 1) + '/' + jobs.length + ') ' + name + ' · ' : '';
      const report = message => {
        if (token === generation) feedback(position + message, 'busy');
      };
      report(action);
      try {
        const result = isExport(id)
          ? await exportFile(id, files[0], options, token, report)
          : await runInWorker(id, files, options, token, report);
        if (token !== generation) return;
        if (result) completed.push({inputs: files, result});
      } catch (error) {
        if (token !== generation) return;
        failures.push({name, message: error.message || '处理失败。'});
      }
    }
    const generated = completed.length ? applyResults(id, completed, options) : 0;
    reportResults(id, completed, failures, generated);
  } catch (error) {
    if (generation === token) feedback(error.message || '处理失败。', 'error');
  } finally {
    if (generation === token) setBusy(false);
  }
}

ui.choose.addEventListener('click', () => ui['file-input'].click());
ui.add.addEventListener('click', () => ui['file-input'].click());
ui['file-input'].addEventListener('change', event => {
  const files = [...event.target.files];
  event.target.value = '';
  addFiles(files);
});
ui.operation.addEventListener('input', event => {
  event.target.dataset.touched = 'true';
  if (chosenTool === 'crop' && event.target.name === 'unit') {
    const next = event.target.value;
    const margins = cropPreview && convertMargins(readCropMargins(), cropPreview.size, cropUnit, next);
    cropUnit = next;
    if (margins) setCropMargins(margins);
  }
  if (chosenTool === 'resize' && event.target.name === 'unit') {
    const factor = event.target.value === 'in' ? 1 / 25.4 : 25.4;
    for (const side of ['shortSide', 'longSide']) {
      const field = ui.operation.elements.namedItem(side);
      if (Number.isFinite(field.valueAsNumber)) field.value = Number((field.valueAsNumber * factor).toFixed(6));
    }
  }
  updateForm();
  syncTiles();
});
ui.operation.addEventListener('change', event => {
  if (chosenTool !== 'reorder' || event.target.name !== 'pages' || !preview?.doc) return;
  const count = preview.doc.numPages;
  try {
    const pages = parsePages(event.target.value, count);
    order = pages.length === count ? pages : null;
    renderPages();
  } catch {
    order = null;
    renderPages();
  }
});
ui.operation.addEventListener('submit', execute);
ui.clear.addEventListener('click', () => clearWorkspace('工作区已清空。'));
ui.undo.addEventListener('click', () => {
  if (!undo || busy) return;
  ({queue, marked, latest, activeId} = undo);
  undo = null;
  refreshActive();
  feedback('已撤销上一步操作。');
});
ui.download.addEventListener('click', downloadLatest);
function changePreviewPage(direction) {
  if (busy || !preview?.doc) return;
  if (chosenTool === 'crop') cropPage += direction;
  else {
    updatePageBatch();
    const lastStart = Math.floor((preview.doc.numPages - 1) / pageBatch) * pageBatch;
    pageStart = Math.min(lastStart, Math.max(0, pageStart + direction * pageBatch));
  }
  renderPages();
}

ui.previous.addEventListener('click', () => changePreviewPage(-1));
ui.next.addEventListener('click', () => changePreviewPage(1));
ui['crop-preview-page'].addEventListener('keydown', event => {
  if (event.key === 'Enter') event.target.blur();
});
ui['crop-preview-page'].addEventListener('change', event => {
  const field = event.target;
  const value = field.valueAsNumber;
  if (!field.checkValidity() || !Number.isInteger(value)) {
    field.value = cropPage;
    return;
  }
  if (value === cropPage) return;
  cropPage = value;
  renderPages();
});

const hasFiles = event => event.dataTransfer?.types.includes('Files');
document.addEventListener('dragenter', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  if (!busy && ++dragDepth === 1) document.body.classList.add('dragging');
});
document.addEventListener('dragover', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
});
document.addEventListener('dragleave', event => {
  if (hasFiles(event) && dragDepth > 0 && --dragDepth === 0) document.body.classList.remove('dragging');
});
document.addEventListener('drop', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  addFiles([...event.dataTransfer.files]);
});

function onInteraction() {
  if (!queue.length) return;
  if (Date.now() - lastActivity >= idleLimit && !busy) checkExpiry();
  else touch();
}

document.addEventListener('pointerdown', onInteraction, {capture: true, passive: true});
document.addEventListener('keydown', onInteraction, {capture: true});
document.addEventListener('visibilitychange', checkExpiry);
window.addEventListener('pagehide', () => clearWorkspace());

const previewResize = new ResizeObserver(() => requestAnimationFrame(() => {
  if (preview?.doc && chosenTool !== 'crop' && updatePageBatch()) renderPages();
}));
previewResize.observe(ui.pages);

renderQueue();
renderTool();
