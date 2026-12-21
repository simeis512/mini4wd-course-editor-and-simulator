// A one-page PDF holding one JPEG picture over the whole page (#198), so the
// course prints at the paper's own size without the print dialog scaling it.

/** Points (1/72 inch) in a millimetre. */
const PT_PER_MM = 72 / 25.4;

const pt = (mm: number) => Number((mm * PT_PER_MM).toFixed(2));

/**
 * The PDF of a page `paper` mm across × down, filled by the JPEG `jpeg`
 * of `width` × `height` pixels.
 */
export function jpegPdf(jpeg: Uint8Array, width: number, height: number, paper: { w: number; h: number }): Uint8Array<ArrayBuffer> {
  const [pw, ph] = [pt(paper.w), pt(paper.h)];
  const draw = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
  const text = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const add = (chunk: string | Uint8Array) => {
    const bytes = typeof chunk === 'string' ? text.encode(chunk) : chunk;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (body: string, stream?: Uint8Array) => {
    offsets.push(length);
    add(`${offsets.length} 0 obj\n${body}\n`);
    if (stream) {
      add('stream\n');
      add(stream);
      add('\nendstream\n');
    }
    add('endobj\n');
  };

  // The binary comment tells programs the file holds more than text.
  add('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  object(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  object(`<< /Length ${draw.length} >>`, text.encode(draw));
  const xref = length;
  add(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const o of offsets) add(`${String(o).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
