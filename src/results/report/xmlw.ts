// A tiny XML writer: escapes text and attributes, indents, keeps attribute order as written.
import { escapeXml } from '../format';

export class XmlWriter {
  private out: string[] = [];
  private stack: string[] = [];
  constructor(private indent = '  ') {}

  raw(s: string): this { this.out.push(s); return this; }
  private pad(): string { return this.indent.repeat(this.stack.length); }
  private attrs(a?: Record<string, string | number | boolean | undefined>): string {
    if (!a) return '';
    return Object.entries(a).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${escapeXml(String(v))}"`).join('');
  }
  open(name: string, a?: Record<string, string | number | boolean | undefined>): this {
    this.out.push(`${this.pad()}<${name}${this.attrs(a)}>\n`);
    this.stack.push(name);
    return this;
  }
  close(): this {
    const n = this.stack.pop();
    this.out.push(`${this.pad()}</${n}>\n`);
    return this;
  }
  leaf(name: string, a?: Record<string, string | number | boolean | undefined>, text?: string): this {
    if (text === undefined) this.out.push(`${this.pad()}<${name}${this.attrs(a)}/>\n`);
    else this.out.push(`${this.pad()}<${name}${this.attrs(a)}>${escapeXml(text)}</${name}>\n`);
    return this;
  }
  toString(): string { while (this.stack.length) this.close(); return this.out.join(''); }
}
