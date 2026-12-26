// The QR code that brings a phone here.
import qrcode from "qrcode-generator";

/** One string of 0 and 1 per row, dark squares are 1. Still readable with 15 % of it covered or dirty. */
export function squares(text: string): string[] {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const all = Array.from({ length: code.getModuleCount() }, (_, i) => i);
  return all.map((y) => all.map((x) => (code.isDark(y, x) ? "1" : "0")).join(""));
}
