import { getFontEmbedCSS, toCanvas } from "html-to-image";
import jsPDF from "jspdf";

/**
 * Analysis report → PDF (portrait A4). Each block ([data-report-block]) is captured as an image
 * and stacked top to bottom, starting a new page rather than slicing a block in two. Capturing
 * the rendered page (not re-typesetting it in jsPDF) keeps Arabic, French accents and the
 * charts exactly as they look on screen.
 */
export async function downloadReportPdf(container: HTMLElement, filename: string, lowBandwidth = false) {
  const blocks = Array.from(container.querySelectorAll<HTMLElement>("[data-report-block]")).filter(
    (el) => el.getBoundingClientRect().height > 0,
  );
  if (blocks.length === 0) return;

  const background = getComputedStyle(document.body).backgroundColor || "#ffffff";
  const fontEmbedCSS = await getFontEmbedCSS(container).catch(() => "");
  const options = {
    pixelRatio: lowBandwidth ? 1 : 1.6,
    backgroundColor: background,
    fontEmbedCSS,
    filter: (node: Node) => !(node instanceof HTMLElement && node.dataset.exportIgnore === "true"),
  };

  const pdf = new jsPDF("p", "pt", "a4");
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 40;
  const gap = 14;
  const contentWidth = pageWidth - margin * 2;
  const usable = pageHeight - margin * 2;
  const imgFormat = lowBandwidth ? "JPEG" : "PNG";
  let y = margin;

  for (const el of blocks) {
    const rect = el.getBoundingClientRect();
    let scale = contentWidth / Math.max(1, rect.width);
    let height = rect.height * scale;
    if (height > usable) {
      scale *= usable / height;
      height = usable;
    }
    if (y + height > pageHeight - margin && y > margin) {
      pdf.addPage();
      y = margin;
    }

    const canvas = await toCanvas(el, options);
    const data = lowBandwidth ? canvas.toDataURL("image/jpeg", 0.75) : canvas.toDataURL("image/png");
    pdf.addImage(data, imgFormat, margin, y, rect.width * scale, height);
    y += height + gap;
    await new Promise((r) => setTimeout(r, 0));
  }

  pdf.save(filename);
}
