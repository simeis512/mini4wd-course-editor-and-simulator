import { describe, expect, it } from 'vitest';
import { jpegPdf } from './pdf';

const latin1 = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');

describe('jpegPdf', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0x01, 0x02, 0xff, 0xd9]);
  const pdf = latin1(jpegPdf(jpeg, 3508, 2480, { w: 297, h: 210 }));

  it('is one A4 page, in points', () => {
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdf).toContain('/MediaBox [0 0 841.89 595.28]');
    expect(pdf).toContain('/Count 1');
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('holds the picture as it is, at its own pixel size', () => {
    expect(pdf).toContain('/Width 3508 /Height 2480');
    expect(pdf).toContain(`/Length 6 >>\nstream\n${latin1(jpeg)}\nendstream`);
  });

  it('points the cross-reference table at each object', () => {
    const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((o, i) => expect(pdf.slice(o, o + 8)).toBe(`${i + 1} 0 obj\n`));
  });
});
