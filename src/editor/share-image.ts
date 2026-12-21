import type { Layout } from '../course/course';
import type { LapCheck } from '../course/laps';
import { makeQr, QR_QUIET_MODULES } from '../course/qr';
import { cardPixels, qrCard } from '../course/qr-card';
import { jpegPdf } from '../course/pdf';
import {
  courseExtent, frameIn, PRINT_DEFAULTS, PRINT_DPIS, PRINT_MARGIN_RANGE, printColours, SHARE_SIZES, shareFacts, shareLayout, shareSize,
  type PictureColours, type PrintSettings, type Rect, type ShareSize,
} from '../course/share-image';
import { foldPanel } from './side-panel';
import { $, toast } from './dom';
import { download } from './share';
import type { EditorView } from './view';

// A picture of the course for social media (#75) or for printing on A4/A3
// paper (#198): the editor's own view (2D or 3D, as the user has turned it)
// framed to the picture's shape, with the course's length, size and QR code
// beside it. The settings sit in the side panel so the view stays usable
// behind them (#75 決定事項).

export interface ShareHost {
  /** The view on screen now. */
  readonly view: EditorView;
  readonly layout: Layout;
  readonly laps: LapCheck | null;
  /** The course's name, offered for the picture. */
  name(): Promise<string>;
  /** The page URL holding the latest course, for the QR code. */
  url(): Promise<string>;
  /** Names the saved file when the picture has no name. */
  readonly fileName: string;
}

/** Gap round the framed view inside the stage, px. */
const FRAME_MARGIN = 16;
/** How long the view settles before the preview is drawn again, ms. */
const PREVIEW_DELAY_MS = 250;
/** Remembers the chosen size. */
const SIZE_KEY = 'share.aspect';
/** Widest preview drawn, px: a picture for printing is only made in full when it is saved. */
const PREVIEW_WIDTH = 1200;
/** How well the picture in a PDF is kept, 0–1. provisional: sharp lines and QR code at a modest size (#198). */
const PDF_JPEG_QUALITY = 0.92;

/** Remembers the settings for printing (#198 詳細設定). */
const PRINT_KEY = 'share.print';
/** The black offered for the paper. */
const BLACK = '#000000';

/** On screen: the editor's own dark look; the course keeps the view's own background. */
const SCREEN: Omit<PictureColours, 'course'> & { course?: string } = { page: '#1b1d22', panel: '#24272e', text: '#e8eaed', muted: '#9aa0a6' };

const FONT = 'system-ui, sans-serif';
/** App name decided in #81, with the unofficial mark. */
const APP_NAME = 'Mini4WD Lab（非公式）';

/** Write `text` at (x, y) from the top left, no wider than `max`. */
function write(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string, max: number, bold = false): void {
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(text, x, y, max);
}

/** The QR code of `url` in a white square `size` px wide at (x, y); false when the URL is too long for one. */
function drawQr(ctx: CanvasRenderingContext2D, url: string, x: number, y: number, size: number): boolean {
  let qr;
  try {
    qr = makeQr(url);
  } catch {
    return false;
  }
  const card = qrCard(qr, 'plain');
  const scale = Math.max(1, Math.floor(size / (qr.size + 2 * QR_QUIET_MODULES)));
  const { width, height, rgba } = cardPixels(card, qr, scale);
  const tile = document.createElement('canvas');
  tile.width = width;
  tile.height = height;
  tile.getContext('2d')!.putImageData(new ImageData(rgba, width, height), 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, size, size);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tile, x, y, size, size);
  ctx.imageSmoothingEnabled = true;
  return true;
}

export class ShareImage {
  private size: ShareSize = 'landscape';
  private print: PrintSettings = { ...PRINT_DEFAULTS };
  private timer = 0;
  private panel = $('share-panel');
  private views = [$('view2d'), $('view3d')];

  constructor(private host: ShareHost) {
    try {
      const kept = localStorage.getItem(SIZE_KEY);
      if (SHARE_SIZES.some((a) => a.id === kept)) this.size = kept as ShareSize;
      const print = JSON.parse(localStorage.getItem(PRINT_KEY) ?? '{}') as Partial<PrintSettings>;
      if (PRINT_DPIS.includes(print.dpi as number)) this.print.dpi = print.dpi!;
      if (typeof print.margin === 'number') this.print.margin = print.margin;
      if (typeof print.background === 'string' && /^#[0-9a-f]{6}$/i.test(print.background)) this.print.background = print.background;
    } catch {
      // Storage blocked: start landscape.
    }
    $('share').addEventListener('click', () => (this.isOpen ? this.close() : void this.open()));
    $('share-close').addEventListener('click', () => this.close());
    $('share-fit').addEventListener('click', () => this.host.view.fit());
    $('share-save').addEventListener('click', () => void this.save('png'));
    $('share-save-pdf').addEventListener('click', () => void this.save('pdf'));
    for (const a of SHARE_SIZES) $(`share-${a.id}`).addEventListener('click', () => this.setSize(a.id));
    for (const id of ['share-name', 'share-facts', 'share-qr']) $(id).addEventListener('input', () => this.later());
    this.printForm();
    new ResizeObserver(() => this.isOpen && this.frame()).observe($('stage'));
  }

  /** The detailed settings for printing: resolution, margin and the paper's colour. */
  private printForm(): void {
    const dpi = $<HTMLSelectElement>('share-dpi');
    for (const d of PRINT_DPIS) dpi.add(new Option(`${d} dpi`, String(d)));
    const margin = $<HTMLInputElement>('share-margin');
    Object.assign(margin, { min: String(PRINT_MARGIN_RANGE.min), max: String(PRINT_MARGIN_RANGE.max) });
    const custom = $<HTMLInputElement>('share-bg-colour');
    const show = () => {
      const { background } = this.print;
      dpi.value = String(this.print.dpi);
      margin.value = String(this.print.margin);
      const kind = background === PRINT_DEFAULTS.background ? 'white' : background === BLACK ? 'black' : 'custom';
      $<HTMLInputElement>(`share-bg-${kind}`).checked = true;
      if (kind === 'custom') custom.value = background;
    };
    const change = (next: Partial<PrintSettings>) => {
      this.print = { ...this.print, ...next };
      try {
        localStorage.setItem(PRINT_KEY, JSON.stringify(this.print));
      } catch {
        // Storage blocked: the settings last until the page is closed.
      }
      show();
      this.later();
    };
    dpi.addEventListener('change', () => change({ dpi: Number(dpi.value) }));
    margin.addEventListener('change', () => {
      const mm = Number(margin.value);
      change({ margin: Number.isFinite(mm) ? Math.min(Math.max(Math.round(mm), PRINT_MARGIN_RANGE.min), PRINT_MARGIN_RANGE.max) : PRINT_DEFAULTS.margin });
    });
    $('share-bg-white').addEventListener('change', () => change({ background: PRINT_DEFAULTS.background }));
    $('share-bg-black').addEventListener('change', () => change({ background: BLACK }));
    $('share-bg-custom').addEventListener('change', () => change({ background: custom.value }));
    custom.addEventListener('input', () => change({ background: custom.value }));
    show();
  }

  get isOpen(): boolean {
    return !this.panel.hidden;
  }

  private async open(): Promise<void> {
    this.panel.hidden = false;
    // Its settings are in the side panel.
    foldPanel(false);
    $('palette-section').hidden = true;
    $('share').setAttribute('aria-pressed', 'true');
    $<HTMLInputElement>('share-name').value = await this.host.name();
    this.setSize(this.size);
  }

  close(): void {
    this.panel.hidden = true;
    $('palette-section').hidden = false;
    $('share').setAttribute('aria-pressed', 'false');
    $('stage').classList.remove('framing');
    for (const v of this.views) v.removeAttribute('style');
  }

  private setSize(size: ShareSize): void {
    this.size = size;
    try {
      localStorage.setItem(SIZE_KEY, size);
    } catch {
      // Storage blocked: the choice lasts until the page is closed.
    }
    for (const a of SHARE_SIZES) $(`share-${a.id}`).setAttribute('aria-pressed', String(a.id === size));
    // A PDF has the paper's size, so it is offered for printing only, as are the settings for paper.
    $('share-save-pdf').hidden = $('share-print-options').hidden = !shareSize(size).paper;
    this.frame();
    // Once the views have their new shape, frame the course in it.
    requestAnimationFrame(() => this.host.view.fit());
  }

  /** Shape the views to the course's part of the picture, so what is on screen is what is saved. */
  private frame(): void {
    const stage = $('stage');
    const { course } = shareLayout(this.size, 1, this.print);
    const f: Rect = frameIn(stage.clientWidth, stage.clientHeight, course.w / course.h, FRAME_MARGIN);
    stage.classList.add('framing');
    for (const v of this.views) Object.assign(v.style, { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px` });
    this.later();
  }

  /** The view moved or a setting changed: draw the preview again once it settles. */
  later(): void {
    if (!this.isOpen) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.preview(), PREVIEW_DELAY_MS);
  }

  private async preview(): Promise<void> {
    const picture = await this.compose(Math.min(1, PREVIEW_WIDTH / shareLayout(this.size, 1, this.print).width));
    const canvas = $<HTMLCanvasElement>('share-preview');
    canvas.width = picture.width;
    canvas.height = picture.height;
    canvas.getContext('2d')!.drawImage(picture, 0, 0);
  }

  /** The picture, shrunk by `scale` (as for the preview). */
  private async compose(scale = 1): Promise<HTMLCanvasElement> {
    const { width, height, course, info, unit: u } = shareLayout(this.size, scale, this.print);
    const colours = shareSize(this.size).paper ? printColours(this.print.background) : SCREEN;
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = colours.page;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(this.host.view.snapshot(Math.round(course.w), Math.round(course.h), colours.course), course.x, course.y);
    ctx.fillStyle = colours.panel;
    ctx.fillRect(info.x, info.y, info.w, info.h);

    const pad = 56 * u;
    const landscape = info.x > course.x;
    const withQr = $<HTMLInputElement>('share-qr').checked;
    // The QR code: at the foot of the band (landscape) or on its right (portrait).
    const label = 40 * u;
    const qrSize = Math.round(landscape ? info.w - 2 * pad : info.h - 2 * pad - label);
    const qrAt = landscape
      ? { x: info.x + pad, y: info.y + info.h - pad - label - qrSize }
      : { x: info.x + info.w - pad - qrSize, y: info.y + pad };
    const textWidth = landscape || !withQr ? info.w - 2 * pad : qrAt.x - info.x - 2 * pad;
    if (withQr) {
      if (drawQr(ctx, await this.host.url(), qrAt.x, qrAt.y, qrSize)) {
        write(ctx, '読み取るとこのコースを開けます', qrAt.x, qrAt.y + qrSize + 12 * u, 22 * u, colours.muted, qrSize);
      } else {
        toast('コースが大きすぎて、QRコードに入りません');
      }
    }

    let y = info.y + pad;
    const name = $<HTMLInputElement>('share-name').value.trim();
    if (name) {
      write(ctx, name, info.x + pad, y, 52 * u, colours.text, textWidth, true);
      y += 88 * u;
    }
    if ($<HTMLInputElement>('share-facts').checked) {
      const { layout, laps } = this.host;
      for (const fact of shareFacts(laps, courseExtent(layout), layout.pieces.length)) {
        write(ctx, fact.label, info.x + pad, y, 24 * u, colours.muted, textWidth);
        write(ctx, fact.value, info.x + pad, y + 32 * u, 44 * u, colours.text, textWidth, true);
        y += 100 * u;
      }
    }
    write(ctx, APP_NAME, info.x + pad, info.y + info.h - (landscape && withQr ? 36 * u : pad), 20 * u, colours.muted, textWidth);
    return out;
  }

  private async save(kind: 'png' | 'pdf'): Promise<void> {
    const size = shareSize(this.size);
    if (size.paper) toast('画像を作っています…');
    const picture = await this.compose();
    const name = $<HTMLInputElement>('share-name').value.trim() || this.host.fileName;
    const suffix = size.paper ? size.id : size.id === 'landscape' ? '16x9' : '9x16';
    const file = `${name}-${suffix}.${kind}`;
    const failed = () => toast('画像を作れませんでした');
    if (kind === 'png') {
      picture.toBlob((blob) => (blob ? download(blob, file) : failed()));
      return;
    }
    picture.toBlob(
      (blob) => {
        if (!blob) return failed();
        void blob.arrayBuffer().then((jpeg) => {
          const pdf = jpegPdf(new Uint8Array(jpeg), picture.width, picture.height, size.paper!);
          download(new Blob([pdf], { type: 'application/pdf' }), file);
        });
      },
      'image/jpeg',
      PDF_JPEG_QUALITY,
    );
  }
}
