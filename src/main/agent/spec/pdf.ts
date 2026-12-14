// A minimal PDF text extractor: inflate each content stream (FlateDecode or none), read its text operators
// (Tj, TJ, ', ") and its positioning (Td, TD, Tm, T*), and lay the text out as lines. A move along the line
// separates cells (a tab), a move down starts a new line. Enough for spec tables in datasheets made from Word or
// Excel; fonts with two-byte encodings (CID) are reported, not guessed.
import { inflateSync } from 'node:zlib';

function streams(buf: Buffer): Buffer[] {
  const s = buf.toString('latin1');
  const out: Buffer[] = [];
  const re = /(?<!end)stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf('endstream', start);
    if (end < 0) break;
    const dict = s.slice(Math.max(0, s.lastIndexOf('<<', m.index)), m.index);
    let data = buf.subarray(start, end);
    if (/\/FlateDecode/.test(dict)) {
      try { data = inflateSync(data); } catch { try { data = inflateSync(data.subarray(0, data.length - 1)); } catch { re.lastIndex = end; continue; } }
    } else if (/\/Filter/.test(dict)) { re.lastIndex = end; continue; }
    out.push(data);
    re.lastIndex = end;
  }
  return out;
}

type Tok = { t: 'str'; v: string } | { t: 'num'; v: number } | { t: 'op'; v: string } | { t: 'arr'; v: Tok[] };

function lex(src: string): Tok[] {
  const stack: Tok[][] = [[]];
  const push = (x: Tok) => stack[stack.length - 1].push(x);
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '(') {
      let depth = 1;
      let v = '';
      for (i++; i < src.length && depth > 0; i++) {
        const d = src[i];
        if (d === '\\') {
          const e = src[++i];
          const map: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
          if (/[0-7]/.test(e)) { let o = e; while (o.length < 3 && /[0-7]/.test(src[i + 1])) o += src[++i]; v += String.fromCharCode(parseInt(o, 8)); }
          else if (e === '\n' || e === '\r') { /* line continuation */ }
          else v += map[e] ?? e;
        } else if (d === '(') { depth++; v += d; }
        else if (d === ')') { depth--; if (depth > 0) v += d; }
        else v += d;
      }
      i--;
      push({ t: 'str', v });
    } else if (c === '<' && src[i + 1] !== '<') {
      const end = src.indexOf('>', i);
      const hex = src.slice(i + 1, end).replace(/\s/g, '');
      let v = '';
      for (let k = 0; k < hex.length; k += 2) v += String.fromCharCode(parseInt((hex.slice(k, k + 2) + '0').slice(0, 2), 16));
      push({ t: 'str', v });
      i = end;
    } else if (c === '[') stack.push([]);
    else if (c === ']') { const a = stack.pop() ?? []; push({ t: 'arr', v: a }); }
    else if (/[-+.\d]/.test(c)) {
      const m = /^[-+]?(\d+\.?\d*|\.\d+)/.exec(src.slice(i, i + 32));
      if (m) { push({ t: 'num', v: Number(m[0]) }); i += m[0].length - 1; }
    } else if (/[A-Za-z'"*]/.test(c)) {
      const m = /^[A-Za-z'"*]+/.exec(src.slice(i, i + 16))!;
      push({ t: 'op', v: m[0] });
      i += m[0].length - 1;
    } else if (c === '/') {
      const m = /^\/[^\s/<>[\]()]*/.exec(src.slice(i, i + 128))!;
      i += m[0].length - 1;
    } else if (c === '%') {
      while (i < src.length && src[i] !== '\n') i++;
    }
  }
  return stack[0];
}

/** Text lines of a PDF, in content order. Cells on a line are separated by tabs. */
export function pdfLines(buf: Buffer, warnings: string[] = []): { text: string; page: number }[] {
  if (buf.toString('latin1', 0, 5) !== '%PDF-') throw new Error('This is not a PDF file.');
  const lines: { text: string; page: number }[] = [];
  let page = 0;
  let twoByte = false;
  for (const data of streams(buf)) {
    const src = data.toString('latin1');
    if (!/\bBT\b/.test(src) || !/T[jJ]|'/.test(src)) continue;
    page++;
    let line = '';
    let lineY = 0;
    let y = 0;
    let leading = 0;
    let moved = false;
    const nums: unknown[] = [];
    const flush = () => { if (line.trim()) lines.push({ text: line.replace(/[ \t]+$/, ''), page }); line = ''; };
    // Text on a new baseline starts a new line; a move along the same baseline starts a new cell.
    const show = (s: string) => {
      if (/\x00/.test(s)) twoByte = true;
      if (line && Math.abs(y - lineY) > 0.5) flush();
      else if (line && moved) line += '\t';
      line += s.replace(/\x00/g, '');
      lineY = y;
      moved = false;
    };
    const nextLine = () => { y -= leading; moved = true; };
    for (const tok of lex(src)) {
      if (tok.t !== 'op') { nums.push(tok.t === 'arr' ? tok.v : tok.v); continue; }
      const args = nums.splice(0);
      switch (tok.v) {
        case 'BT': y = 0; moved = true; break;
        case 'TL': leading = Number(args[0]) || 0; break;
        case 'Td': y += Number(args[1]) || 0; moved = true; break;
        case 'TD': leading = -(Number(args[1]) || 0); y += Number(args[1]) || 0; moved = true; break;
        case 'Tm': y = Number(args[5]) || 0; moved = true; break;
        case 'T*': nextLine(); break;
        case 'Tj': if (typeof args[0] === 'string') show(args[0]); break;
        case "'": case '"': nextLine(); if (typeof args[args.length - 1] === 'string') show(args[args.length - 1] as string); break;
        case 'TJ': {
          for (const part of (args[0] as Tok[]) ?? []) {
            if (part.t === 'str') show(part.v);
            else if (part.t === 'num' && part.v < -200) line += ' ';
          }
          break;
        }
        default: break;
      }
    }
    flush();
  }
  if (twoByte) warnings.push('Some text in this PDF uses a two-byte font encoding and may read wrong. Check the rows against the PDF.');
  if (!lines.length) warnings.push('No text was found in this PDF (it may be scanned images).');
  return lines;
}
