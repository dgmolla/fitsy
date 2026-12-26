// Match the stored display name, including entities decoded by the pipeline.
// &amp; goes first so a doubly encoded reference such as &amp;#243; still decodes.
// A reference outside Unicode or naming a surrogate stays as written, since fromCodePoint would throw.
export function decodeMenuText(text: string): string;
export function decodeMenuText(text: string | null | undefined): string | null;
export function decodeMenuText(text: string | null | undefined): string | null {
  if (!text) return text ?? null;
  return text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#(?:(\d+)|x([0-9a-f]+));/gi, (reference: string, decimal?: string, hex?: string) => {
      const codePoint = decimal !== undefined ? Number(decimal) : parseInt(hex ?? '', 16);
      const valid = codePoint > 0 && codePoint <= 0x10ffff && (codePoint < 0xd800 || codePoint > 0xdfff);
      return valid ? String.fromCodePoint(codePoint) : reference;
    });
}
