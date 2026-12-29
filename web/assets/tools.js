const pageRange = ['pages', '页码', 'text', '', { placeholder: '例如 1,3-5', wide: true }];
const positions = [['bottom-center', '底部居中'], ['bottom-right', '右下角'], ['bottom-left', '左下角'], ['top-center', '顶部居中'], ['top-right', '右上角'], ['top-left', '左上角']];
export const paperSizes = new Map([
  ['A4', [210, 297]], ['A3', [297, 420]], ['A5', [148, 210]], ['A6', [105, 148]],
  ['A2', [420, 594]], ['A1', [594, 841]], ['A0', [841, 1189]],
  ['Letter', [215.9, 279.4]], ['Legal', [215.9, 355.6]], ['Tabloid', [279.4, 431.8]]
]);
const paperOptions = [...paperSizes.keys()].map(name => [name, name]);
paperOptions.push(['custom', '自定义']);
const customPaperField = {when: ['paper', 'custom']};

export const groups = [
  ['页面整理', [
    ['merge', '合并 PDF', 'merge', '按工作区顺序将勾选的 PDF 合为一份。', '合并文件'],
    ['split', '拆分 PDF', 'split', '按固定页数或自定范围拆成多个 PDF。', '拆分文件', [
      ['mode', '拆分方式', 'select', [['fixed', '每隔指定页数'], ['range', '自定页码范围']]],
      ['size', '每份页数', 'number', 1, { min: 1, when: ['mode', 'fixed'] }],
      ['ranges', '每份的页码范围', 'text', '', { placeholder: '例如 1-3;4-6;7,9', wide: true, when: ['mode', 'range'] }]
    ]],
    ['extract', '提取页面', 'extract', '从当前 PDF 提取指定页面，生成一份新文件。', '提取页面', [pageRange]],
    ['remove', '删除页面', 'trash', '从当前 PDF 移除指定页面。', '删除页面', [pageRange]],
    ['reorder', '重新排序', 'reorder', '拖动缩略图或输入新顺序。可用倒序范围，例如 4-1。', '保存顺序', [pageRange]],
    ['rotate', '旋转页面', 'rotate', '旋转指定页面或整个文件。', '旋转页面', [
      ['angle', '方向', 'select', [['90', '顺时针 90°'], ['270', '逆时针 90°'], ['180', '180°']]],
      pageRange
    ]],
    ['crop', '剪裁页面', 'crop', '拖画选框，拖动边角调整大小，或在下方输入四边边距。', '剪裁页面', [
      ['unit', '边距单位', 'select', [['px', '像素 (px)'], ['percent', '百分比 (%)']]],
      ['top', '上边距', 'number', 0, { min: 0, step: 'any' }],
      ['right', '右边距', 'number', 0, { min: 0, step: 'any' }],
      ['bottom', '下边距', 'number', 0, { min: 0, step: 'any' }],
      ['left', '左边距', 'number', 0, { min: 0, step: 'any' }],
      pageRange
    ]],
    ['resize', '统一页面大小', 'document', '将选定页统一为同一纸张尺寸，内容等比缩放并居中。', '统一页面大小', [
      ['paper', '纸张尺寸', 'select', paperOptions],
      ['orientation', '方向', 'select', [['portrait', '竖向'], ['landscape', '横向']]],
      ['scaling', '内容缩放', 'select', [['fit', '等比适应'], ['shrink', '仅缩小']]],
      ['unit', '尺寸单位', 'select', [['mm', '毫米 (mm)'], ['in', '英寸 (in)']], customPaperField],
      ['shortSide', '短边', 'number', 210, {min: 0, step: 'any', ...customPaperField}],
      ['longSide', '长边', 'number', 297, {min: 0, step: 'any', ...customPaperField}],
      pageRange
    ]]
  ]],
  ['编辑与优化', [
    ['compress', '压缩 PDF', 'compress', '优化 PDF 结构，也可重压图片。保留文字和矢量内容。', '压缩文件', [
      ['quality', '压缩级别', 'select', [['lossless', '无损压缩'], ['82', '均衡 · 图片质量 82%'], ['55', '较小 · 图片质量 55%'], ['35', '最小 · 图片质量 35%']]]
    ]],
    ['watermark', '添加水印', 'stamp', '在选定页面中央叠加半透明文字。', '添加水印', [
      ['text', '水印文字', 'text', '', { maxLength: 100, required: true, wide: true, placeholder: '例如 仅供内部使用' }],
      ['opacity', '不透明度 %', 'number', 25, { min: 5, max: 100 }],
      ['tilt', '角度', 'select', [['35', '斜向 35°'], ['0', '水平']]],
      pageRange
    ]],
    ['number', '添加页码', 'number', '按物理页序为指定页面添加页码。', '添加页码', [
      ['start', '起始页码', 'number', 1, { min: 0, max: 999999 }],
      ['position', '位置', 'select', positions],
      pageRange
    ]],
    ['metadata', '编辑文档信息', 'document', '修改 PDF 的标题、作者、主题和关键词。', '保存信息', [
      ['title', '标题', 'text', '', { maxLength: 320, wide: true }],
      ['author', '作者', 'text', '', { maxLength: 320 }],
      ['subject', '主题', 'text', '', { maxLength: 320 }],
      ['keywords', '关键词', 'text', '', { maxLength: 320 }]
    ]],
    ['flatten', '展平 PDF', 'layers', '将有外观的批注和表单合入页面。', '展平文件'],
    ['repair', '修复 PDF', 'repair', '尝试重建损坏的 PDF 结构。可先处理无法预览的文件。', '尝试修复']
  ]],
  ['密码与隐私', [
    ['protect', '加密 PDF', 'lock', '用 AES-256 和打开密码保护当前 PDF。', '加密文件', [
      ['password', '打开密码', 'password', '', { required: true, maxLength: 64 }],
      ['confirm', '确认密码', 'password', '', { required: true, maxLength: 64 }]
    ]],
    ['unlock', '解除密码', 'unlock', '输入现有密码，生成可继续编辑的 PDF。', '解除密码', [
      ['password', '现有密码', 'password', '', { maxLength: 127 }]
    ]],
    ['strip', '清除元数据', 'clean', '移除文档属性和主要 XMP 元数据。', '清除元数据']
  ]],
  ['格式转换', [
    ['fromImages', '图片转 PDF', 'image', '按工作区顺序将勾选的图片合为一份 PDF。', '生成 PDF', [
      ['paper', '纸张', 'select', [['image', '随图片大小'], ['a4', 'A4 · 自动方向']]]
    ]],
    ['toImages', 'PDF 转图片', 'image', '将指定页面导出为 PNG 或 JPG。', '导出图片', [
      ['format', '格式', 'select', [['png', 'PNG'], ['jpg', 'JPG']]],
      ['dpi', '分辨率', 'select', [['144', '144 DPI'], ['96', '96 DPI'], ['216', '216 DPI']]],
      pageRange
    ]],
    ['text', '提取 PDF 文字', 'text', '把现有文本层导出为 TXT。', '导出文字', [pageRange]]
  ]]
];

export const toolMap = new Map(groups.flatMap(([category, tools]) => tools.map(
  ([id, name, icon, description, action, fields = []]) => [id, { category, name, icon, description, action, fields }]
)));

export const pageTools = new Set(['extract', 'remove', 'rotate', 'crop', 'resize', 'watermark', 'number', 'toImages', 'text']);
export const requiredPages = new Set(['extract', 'remove', 'reorder']);
export const multiTools = Object.freeze({merge: 'pdf', fromImages: 'image'});
export const qpdfTools = new Set(['merge', 'split', 'extract', 'remove', 'reorder', 'rotate', 'compress', 'protect', 'unlock', 'repair', 'flatten']);
export const needsPageCount = id => pageTools.has(id) || id === 'split' || id === 'reorder';

export function sequence(count) {
  return Array.from({length: count}, (_, index) => index + 1);
}

export function parsePages(value, count) {
  const source = value.trim().replaceAll('，', ',').replace(/[–—－]/g, '-');
  if (!source) return [];
  const pages = new Set();
  for (const piece of source.split(',')) {
    const match = piece.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) throw new Error('页码格式有误。可填写 1,3-5。');
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (Math.min(first, last) < 1 || Math.max(first, last) > count) {
      throw new Error(`页码超出范围（1–${count}）。`);
    }
    const step = first <= last ? 1 : -1;
    for (let page = first; page !== last + step; page += step) pages.add(page);
  }
  return [...pages];
}

export function pageSpec(pages) {
  const ranges = [];
  for (let i = 0; i < pages.length; i++) {
    const first = pages[i];
    let last = first;
    const step = pages[i + 1] > first ? 1 : -1;
    while (pages[i + 1] === last + step) last = pages[++i];
    ranges.push(first === last ? String(first) : `${first}-${last}`);
  }
  return ranges.join(',');
}

export function baseName(name) {
  return name.replace(/\.[^.]+$/, '') || '文件';
}

export function optionsForPages(id, values, count) {
  if (!needsPageCount(id)) return values;
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('无法读取 PDF 页数。');

  if (id === 'split') {
    if (values.mode === 'fixed') {
      const size = Number(values.size);
      if (!Number.isSafeInteger(size) || size < 1) throw new Error('每份页数必须是正整数。');
      const groups = [];
      for (let start = 1; start <= count; start += size) {
        const end = Math.min(count, start + size - 1);
        groups.push(start === end ? String(start) : start + '-' + end);
      }
      return {...values, groups};
    }
    const groups = values.ranges.split(/[;；]/).map(range => pageSpec(parsePages(range, count)));
    if (groups.some(range => !range)) throw new Error('请填写每份文件的页码范围。');
    return {...values, groups};
  }

  const pages = parsePages(values.pages, count);
  if (requiredPages.has(id) && !pages.length) throw new Error('请填写页码。');
  if (id === 'reorder' && pages.length !== count) throw new Error('请在新顺序中包含全部页面。');
  if (id === 'remove') {
    const excluded = new Set(pages);
    const spec = pageSpec(sequence(count).filter(page => !excluded.has(page)));
    if (!spec) throw new Error('至少保留一页。');
    return {...values, spec};
  }
  return {...values, spec: pageSpec(pages), pages: pages.length ? pages : sequence(count)};
}
