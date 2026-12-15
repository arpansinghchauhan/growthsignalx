/** Hindi text is stored and compared as Unicode NFC (ENGINEERING_STANDARDS §5). */
export function toNfc(text: string): string {
  return text.normalize('NFC');
}
