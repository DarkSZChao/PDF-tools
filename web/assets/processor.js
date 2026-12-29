const pdfType = 'application/pdf';

self.onmessage = async ({data: job}) => {
  try {
    const result = job.engine === 'qpdf' ? await runQpdf(job) : await runPdfLib(job);
    self.postMessage(result);
  } catch (error) {
    const message = /encrypted/i.test(error.message) ? '请先解除 PDF 密码保护。' : error.message;
    self.postMessage({error: message || '处理失败。'});
  }
};

async function runQpdf({id, files, options, pageCount}) {
  const {needsPageCount, optionsForPages} = await import('./tools.js');
  importScripts('../vendor/qpdf/qpdf.js');
  const errors = [];
  const lines = [];
  const printError = console.error;
  const print = console.log;
  let qpdf;
  // This Emscripten build binds the console handlers when it initializes.
  console.error = message => errors.push(String(message));
  console.log = message => lines.push(String(message));
  try {
    qpdf = await Module({locateFile: file => '../vendor/qpdf/' + file});
  } finally {
    console.error = printError;
    console.log = print;
  }
  const fs = qpdf.FS;
  const blobs = files.map((data, index) => ({name: index + '.pdf', data}));
  fs.mkdir('/input');
  fs.mount(qpdf.WORKERFS, {blobs}, '/input');
  const sources = blobs.map(({name}) => '/input/' + name);
  const input = sources[0];
  const output = '/output.pdf';

  function call(args) {
    errors.length = 0;
    lines.length = 0;
    const status = qpdf.callMain(args);
    if (status !== 0 && status !== 3) {
      const detail = errors.join('\n');
      if (/password/i.test(detail)) {
        throw new Error(id === 'unlock' ? '密码不正确。请检查后重试。' : '请先解除工作区中文件的密码保护。');
      }
      throw new Error('PDF 处理失败。' + (detail ? ' ' + detail.slice(0, 360) : ''));
    }
    return status;
  }

  function write(args) {
    const status = call([...args, output]);
    const blob = new Blob([fs.readFile(output)], {type: pdfType});
    fs.unlink(output);
    return {blob, warning: status === 3};
  }

  if (needsPageCount(id)) {
    if (!pageCount) {
      call([input, '--show-npages']);
      pageCount = Number(lines.join('\n').trim());
    }
    options = optionsForPages(id, options, pageCount);
  }

  const pageSelection = range => [input, '--pages', '.', range, '--'];
  switch (id) {
    case 'merge':
      return toResult(write([input, '--pages', '.', ...sources.slice(1), '--']));
    case 'split': {
      const parts = [];
      let warning = false;
      for (const [index, group] of options.groups.entries()) {
        const part = write(pageSelection(group));
        parts.push(part.blob);
        warning ||= part.warning;
        self.postMessage({progress: '已拆分 ' + (index + 1) + ' / ' + options.groups.length});
      }
      return {parts, warning};
    }
    case 'extract':
    case 'reorder':
    case 'remove':
      return toResult(write(pageSelection(options.spec)));
    case 'rotate':
      return toResult(write([input, '--rotate=+' + options.angle + (options.spec ? ':' + options.spec : '')]));
    case 'compress': {
      const args = [input, '--recompress-flate', '--compression-level=9', '--object-streams=generate'];
      if (options.quality !== 'lossless') args.push('--optimize-images', '--jpeg-quality=' + options.quality);
      const result = write(args);
      return result.blob.size < files[0].size
        ? toResult(result)
        : {parts: [files[0]], sameSize: true};
    }
    case 'protect': {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const owner = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      return toResult(write([input, '--encrypt', '--user-password=' + options.password, '--owner-password=' + owner, '--bits=256', '--']));
    }
    case 'unlock':
      return toResult(write([input, '--password=' + options.password, '--decrypt']));
    case 'flatten':
      return toResult(write([input, '--generate-appearances', '--flatten-annotations=all']));
    case 'repair':
      return toResult(write([input]));
    default:
      throw new Error('未知操作。');
  }
}

function toResult({blob, warning}) {
  return {parts: [blob], warning};
}

function visibleBox(page) {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const left = Math.max(media.x, crop.x);
  const bottom = Math.max(media.y, crop.y);
  const right = Math.min(media.x + media.width, crop.x + crop.width);
  const top = Math.min(media.y + media.height, crop.y + crop.height);
  return right > left && top > bottom
    ? {x: left, y: bottom, width: right - left, height: top - bottom}
    : media;
}

function visibleFrame(page) {
  const {x, y, width: w, height: h} = visibleBox(page);
  const rotation = (page.getRotation().angle % 360 + 360) % 360;
  if (rotation === 90) return {width: h, height: w, rotation, point: (u, v) => ({x: x + w - v, y: y + u})};
  if (rotation === 180) return {width: w, height: h, rotation, point: (u, v) => ({x: x + w - u, y: y + h - v})};
  if (rotation === 270) return {width: h, height: w, rotation, point: (u, v) => ({x: x + v, y: y + h - u})};
  return {width: w, height: h, rotation: 0, point: (u, v) => ({x: x + u, y: y + v})};
}

function pageUserUnit(page) {
  const {PDFName, PDFNumber} = PDFLib;
  const number = page.node.lookup(PDFName.of('UserUnit'));
  const unit = number instanceof PDFNumber ? number.asNumber() : 1;
  return unit > 0 && Number.isFinite(unit) ? unit : 1;
}

function resizePage(page, number, {size, scaling}) {
  const {PDFArray, PDFName, PDFStream, pushGraphicsState, scale, rectangle, clip, endPath} = PDFLib;
  const {x, y, width, height} = visibleBox(page);
  const swapped = Math.abs(page.getRotation().angle % 180) === 90;
  const [paperWidth, paperHeight] = swapped ? [size[1], size[0]] : size;
  if (!(width > 0 && height > 0)) throw new Error('第 ' + number + ' 页的页面尺寸无效。');
  const fit = Math.min(paperWidth / width, paperHeight / height);
  const factor = scaling === 'shrink' ? Math.min(fit, pageUserUnit(page)) : fit;
  const left = (x + width / 2) * factor - paperWidth / 2;
  const bottom = (y + height / 2) * factor - paperHeight / 2;
  if (!(factor > 0) || ![left, bottom, left + paperWidth, bottom + paperHeight].every(Number.isFinite)) {
    throw new Error('第 ' + number + ' 页无法换算到所选尺寸。');
  }

  const context = page.doc.context;
  const contents = page.node.Contents();
  if (contents instanceof PDFArray || contents instanceof PDFStream) {
    const entries = [];
    if (contents instanceof PDFArray) {
      for (let index = 0; index < contents.size(); index++) entries.push(contents.get(index));
    } else {
      entries.push(page.node.get(PDFName.Contents));
    }
    // Keep the existing content streams and the original visible area.
    const prefix = context.register(context.contentStream([
      pushGraphicsState(), scale(factor, factor), rectangle(x, y, width, height), clip(), endPath()
    ]));
    page.node.set(PDFName.Contents, context.obj([prefix, ...entries, context.getPopGraphicsStateContentStream()]));
  }

  if (factor !== 1) page.scaleAnnotations(factor, factor);
  page.node.delete(PDFName.of('UserUnit'));
  page.setMediaBox(left, bottom, paperWidth, paperHeight);
  page.setCropBox(left, bottom, paperWidth, paperHeight);
  for (const name of ['BleedBox', 'TrimBox', 'ArtBox']) {
    const key = PDFName.of(name);
    if (page.node.has(key)) page.node.set(key, page.node.MediaBox().clone());
  }
}

async function runPdfLib({id, files, options, raster}) {
  const {needsPageCount, optionsForPages} = await import('./tools.js');
  importScripts('../vendor/pdflib/pdf-lib.min.js');
  const {PDFDocument, PDFName, PDFRef, StandardFonts, degrees, rgb} = PDFLib;
  const result = id === 'fromImages'
    ? await PDFDocument.create()
    : await PDFDocument.load(await files[0].arrayBuffer(), {updateMetadata: false});
  if (needsPageCount(id)) options = optionsForPages(id, options, result.getPageCount());

  switch (id) {
    case 'crop':
      for (const number of options.pages) {
        const page = result.getPage(number - 1);
        const {width, height, point} = visibleFrame(page);
        const pixelSize = 1 / (options.pixelScale * pageUserUnit(page));
        const horizontal = options.unit === 'percent' ? width / 100 : pixelSize;
        const vertical = options.unit === 'percent' ? height / 100 : pixelSize;
        const left = options.margins.left * horizontal;
        const right = width - options.margins.right * horizontal;
        const bottom = options.margins.bottom * vertical;
        const top = height - options.margins.top * vertical;
        if (!(right > left && top > bottom)) {
          throw new Error('第 ' + number + ' 页的剪裁范围超出页面或没有剩余区域。');
        }
        const first = point(left, bottom);
        const last = point(right, top);
        page.setCropBox(Math.min(first.x, last.x), Math.min(first.y, last.y), Math.abs(first.x - last.x), Math.abs(first.y - last.y));
      }
      break;
    case 'resize':
      for (const number of options.pages) resizePage(result.getPage(number - 1), number, options);
      break;
    case 'watermark': {
      const image = await result.embedPng(await options.stamp.arrayBuffer());
      const angle = Number(options.tilt);
      const radians = angle * Math.PI / 180;
      for (const number of options.pages) {
        const page = result.getPage(number - 1);
        const {width, height, rotation, point} = visibleFrame(page);
        const scale = Math.min(width * .66 / image.width, height * .14 / image.height);
        const stampW = image.width * scale;
        const stampH = image.height * scale;
        const origin = point(
          (width - stampW * Math.cos(radians) + stampH * Math.sin(radians)) / 2,
          (height - stampW * Math.sin(radians) - stampH * Math.cos(radians)) / 2
        );
        page.drawImage(image, {...origin, width: stampW, height: stampH, opacity: options.opacity / 100, rotate: degrees(rotation + angle)});
      }
      break;
    }
    case 'number': {
      const font = await result.embedFont(StandardFonts.Helvetica);
      const [vertical, horizontal] = options.position.split('-');
      for (const number of options.pages) {
        const page = result.getPage(number - 1);
        const {width, height, rotation, point} = visibleFrame(page);
        const text = String(Number(options.start) + number - 1);
        const size = Math.min(11, height / 10, width / 9);
        const textWidth = font.widthOfTextAtSize(text, size);
        const pad = size * 1.35;
        const left = {left: pad, right: width - textWidth - pad, center: (width - textWidth) / 2}[horizontal];
        const origin = point(Math.max(0, left), vertical === 'top' ? height - pad - size : pad);
        page.drawText(text, {...origin, font, size, color: rgb(.16, .2, .18), rotate: degrees(rotation)});
      }
      break;
    }
    case 'metadata':
      result.setTitle(options.title);
      result.setAuthor(options.author);
      result.setSubject(options.subject);
      result.setKeywords([options.keywords]);
      result.catalog.delete(PDFName.of('Metadata'));
      break;
    case 'strip': {
      const info = result.context.trailerInfo.Info;
      const metadata = result.catalog.get(PDFName.of('Metadata'));
      if (info instanceof PDFRef) result.context.delete(info);
      if (metadata instanceof PDFRef) result.context.delete(metadata);
      delete result.context.trailerInfo.Info;
      result.catalog.delete(PDFName.of('Metadata'));
      break;
    }
    case 'fromImages':
      for (const [index, file] of files.entries()) {
        self.postMessage({progress: '正在转换图片 ' + (index + 1) + ' / ' + files.length});
        await addImage(result, file, options.paper, raster);
      }
      break;
    default:
      throw new Error('未知操作。');
  }

  return {parts: [new Blob([await result.save({updateFieldAppearances: false})], {type: pdfType})]};
}

async function addImage(result, file, paper, {maxPixels, maxDimension}) {
  // Decode even JPEGs when converting so the browser honors EXIF orientation.
  const bitmap = await createImageBitmap(file);
  let canvas;
  try {
    const ratio = Math.min(1, Math.sqrt(maxPixels / (bitmap.width * bitmap.height)), maxDimension / Math.max(bitmap.width, bitmap.height));
    canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * ratio)), Math.max(1, Math.round(bitmap.height * ratio)));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }

  const jpeg = file.type === 'image/jpeg';
  let bytes;
  try {
    bytes = await (await canvas.convertToBlob({type: jpeg ? 'image/jpeg' : 'image/png', quality: .94})).arrayBuffer();
  } finally {
    canvas.width = canvas.height = 1;
  }
  const image = jpeg ? await result.embedJpg(bytes) : await result.embedPng(bytes);
  const [width, height] = paper === 'a4'
    ? (image.width > image.height ? [841.89, 595.28] : [595.28, 841.89])
    : [image.width * .75, image.height * .75];
  const page = result.addPage([width, height]);
  const size = image.scaleToFit(width, height);
  page.drawImage(image, {...size, x: (width - size.width) / 2, y: (height - size.height) / 2});
}
