import { borderlessTable, spaceColumns } from "./borderless-table.js";
import type { CV, Mat } from "@techstark/opencv-js";
import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import type { PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { expandAnalyticsTable } from "./analytics-facts.js";
import { tableToData } from "./build-index-document.js";

export interface TableGrid {
  borderless?: boolean;
  rows: number;
  columns: number;
  cells: number;
}

export function gridMismatch(grid: TableGrid, tables: unknown[]) {
  if (!tables.length) return true;
  if (tables.length !== 1) return false;
  const table = tables[0] as { format?: string; content?: string } | null;
  if (table?.format !== "html" || typeof table.content !== "string") return false;
  try {
    const rows = expandAnalyticsTable(tableToData(table.content));
    if (grid.borderless) {
      // Numeric bands exclude titles and section labels. Compare only data rows.
      const data = rows.map(row => row.filter(cell => cell?.isOrigin && /^\p{Nd}+$/u.test(cell.text.trim())).length);
      return data.filter(n => n >= grid.columns).length < grid.rows;
    }
    return rows.length !== grid.rows || rows[0].length !== grid.columns ||
      rows.flat().filter(cell => cell?.isOrigin).length !== grid.cells;
  } catch {
    return true;
  }
}

// Count bands of ink across a rectified mask. Outer borders are implicit.
function divisions(mask: Mat, vertical: boolean) {
  const { rows, cols, data } = mask;
  const length = vertical ? rows : cols;
  const size = vertical ? cols : rows;
  let last = 0, count = 1;
  for (let i = 1; i < size - 4; i++) {
    let ink = 0;
    for (let j = 0; j < length; j++) {
      if (data[vertical ? j * cols + i : i * cols + j]) ink++;
    }
    if (ink < length * 0.55) continue;
    if (i - last > 4) count++;
    last = i;
  }
  return count;
}

function detectGrid(cv: CV, gray: Mat, mask: Mat) {
  const contours = new cv.MatVector(), hierarchy = new cv.Mat();
  const polygon = new cv.Mat(), rectified = new cv.Mat();
  try {
    cv.adaptiveThreshold(gray, mask, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, 31, 7);
    cv.findContours(mask, contours, hierarchy, cv.RETR_CCOMP, cv.CHAIN_APPROX_SIMPLE);
    const area = gray.rows * gray.cols;
    let found;
    for (let i = 0; i < contours.size(); i++) {
      const first = hierarchy.data32S[4 * i + 2];
      if (first < 0) continue;
      const contour = contours.get(i);
      try {
        const outer = cv.contourArea(contour);
        if (outer < area * 0.05) continue;
        cv.approxPolyDP(contour, polygon, cv.arcLength(contour, true) * 0.015, true);
        if (polygon.rows !== 4 || !cv.isContourConvex(polygon)) continue;

        // Enclosed regions are physical cells, including merged ones.
        let cells = 0, coverage = 0;
        for (let j = first; j >= 0; j = hierarchy.data32S[4 * j]) {
          const cell = contours.get(j);
          const size = cv.contourArea(cell);
          cell.delete();
          if (size > 60) { cells++; coverage += size; }
        }
        if (cells < 4 || coverage < outer * 0.7) continue;

        const points = Array.from({ length: 4 }, (_, p) => ({
          x: polygon.data32S[2 * p], y: polygon.data32S[2 * p + 1],
        })).sort((a, b) => a.y - b.y);
        const byX = (a: { x: number }, b: { x: number }) => a.x - b.x;
        const [a, b] = points.slice(0, 2).sort(byX);
        const [d, c] = points.slice(2).sort(byX);
        const width = Math.round((b.x - a.x + c.x - d.x) / 2);
        const height = Math.round((d.y - a.y + c.y - b.y) / 2);
        const tilt = Math.max(Math.abs(a.y - b.y) / width, Math.abs(c.y - d.y) / width,
          Math.abs(a.x - d.x) / height, Math.abs(b.x - c.x) / height);
        if (width < 40 || height < 40 || tilt > 0.25) continue;
        const from = cv.matFromArray(4, 1, cv.CV_32FC2, [a, b, c, d].flatMap(p => [p.x, p.y]));
        const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, width, 0, width, height, 0, height]);
        const transform = cv.getPerspectiveTransform(from, to);
        try {
          cv.warpPerspective(mask, rectified, transform, new cv.Size(width, height), cv.INTER_NEAREST);
          const rows = divisions(rectified, false), columns = divisions(rectified, true);
          if (rows < 2 || columns < 2 || cells > rows * columns || cells < rows * columns * 0.7) continue;
          if (found) return; // Multiple tables have no reliable mapping to the OCR order.
          found = { grid: { rows, columns, cells }, height,
            matrix: tilt > 0.009 ? Array.from(transform.data64F) : undefined };
        } finally {
          transform.delete(); from.delete(); to.delete();
        }
      } finally { contour.delete(); }
    }
    return found;
  } finally {
    polygon.delete(); rectified.delete(); contours.delete(); hierarchy.delete();
  }
}

// Fit all four page corners, including text outside the table, on the output.
function fitPage(matrix: number[], width: number, height: number, scale: number) {
  const [a, b, c, d, e, f, g, h] = matrix;
  const corners = [[0, 0], [width, 0], [width, height], [0, height]].map(([x, y]) => {
    const z = g * x + h * y + 1;
    return { x: (a * x + b * y + c) / z, y: (d * x + e * y + f) / z, z };
  });
  if (corners.some(p => p.z < 0.65 || p.z > 1.5)) return;
  const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const outWidth = Math.max(...xs) - left, outHeight = Math.max(...ys) - top;
  if (outWidth > width * 1.5 || outHeight > height * 1.5) return;
  const zoom = Math.min(scale, 3600 / Math.max(outWidth, outHeight));
  return {
    width: Math.ceil(outWidth * zoom), height: Math.ceil(outHeight * zoom),
    matrix: [
      (a - left * g) * zoom / scale, (b - left * h) * zoom / scale, (c - left) * zoom,
      (d - top * g) * zoom / scale, (e - top * h) * zoom / scale, (f - top) * zoom,
      g / scale, h / scale, 1,
    ],
  };
}

async function render(page: PDFPageProxy, maxSide: number) {
  const { width, height } = page.getViewport({ scale: 1 });
  const scale = Math.min(300 / 72, maxSide / Math.max(width, height));
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise;
  return sharp(canvas.data(), { raw: { width: canvas.width, height: canvas.height, channels: 4 } });
}

export async function prepareTableScan(source: Uint8Array | PDFPageProxy) {
  const image = source instanceof Uint8Array
    ? sharp(source).autoOrient().flatten({ background: "white" })
    : await render(source, 1500);
  const metadata = await image.metadata();
  const side = Math.max(metadata.width, metadata.height);
  if (Math.min(metadata.width, metadata.height) < 100) return;
  const { data: pixels, info: { width, height } } = await image.clone().greyscale()
    .resize(1500, 1500, { fit: "inside", withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  const cv = await (await import("@techstark/opencv-js")).default;
  const gray = cv.matFromArray(height, width, cv.CV_8UC1, pixels);
  const mask = new cv.Mat();
  try {
    const detection = detectGrid(cv, gray, mask);
    if (!detection) {
      const layout = borderlessTable(pixels, width);
      if (!layout) return;
      const full = source instanceof Uint8Array
        ? image.resize(3500, 3500, { fit: "inside", withoutEnlargement: true })
        : await render(source, 3500);
      return { grid: layout.grid, png: await spaceColumns(full, layout) };
    }
    const { grid, matrix } = detection;
    const upscale = side < 1400 && detection.height / grid.rows < 40;
    const contrast = cv.mean(gray)[0] - cv.mean(gray, mask)[0];
    cv.medianBlur(gray, mask, 3);
    cv.absdiff(gray, mask, mask);
    const noisy = cv.mean(mask)[0] > 5;
    const faded = contrast < 100;
    if (!matrix && !upscale && !noisy && !faded) return { grid };

    // Thresholding is for geometry only. Preserve fine Arabic dots in OCR input.
    let output = source instanceof Uint8Array ? image : await render(source, 3500);
    if (!upscale) output.resize(3500, 3500, { fit: "inside", withoutEnlargement: true });
    let targetWidth = width;
    if (matrix) {
      const raw = await output.greyscale().raw().toBuffer({ resolveWithObject: true });
      const warp = fitPage(matrix, width, height, raw.info.width / width);
      if (!warp) return { grid };
      targetWidth = warp.width;
      const src = cv.matFromArray(raw.info.height, raw.info.width, cv.CV_8UC1, raw.data);
      const transform = cv.matFromArray(3, 3, cv.CV_64F, warp.matrix);
      try {
        cv.warpPerspective(src, gray, transform, new cv.Size(warp.width, warp.height),
          cv.INTER_CUBIC, cv.BORDER_CONSTANT, new cv.Scalar(255));
        output = sharp(Buffer.from(gray.data), { raw: { width: gray.cols, height: gray.rows, channels: 1 } });
      } finally { src.delete(); transform.delete(); }
    }
    if (upscale) output.resize(2 * targetWidth);
    if (noisy) output.blur(0.65);
    if (faded) output.normalise({ lower: 0.5, upper: 99 });
    if (upscale || (faded && !noisy)) output.sharpen({ sigma: 0.8 });
    return { grid, png: await output.greyscale().png().toBuffer() };
  } finally { gray.delete(); mask.delete(); }
}
