const typepaths = {
  A: [
    200,
    60,
    `<path fill-rule="evenodd" d="M0 4H14L23.5 28.5L32.5 4H46L24.5 59L19 53.5L10.5 59L17 43ZM65 3C77.5 3 86.5 12 86.5 24S77.5 45 65 45S43.5 36 43.5 24S52.5 3 65 3ZM65 13.5C59.5 13.5 56.5 17.8 56.5 24S59.5 34.5 65 34.5S73.5 30.2 73.5 24S70.5 13.5 65 13.5ZM91 4H103V9.2Q107 3 115.5 3Q123.5 3 127 10Q132 3 140 3Q154 3 154 19V44H141V21Q141 14 135 14Q129 14 129 22V44H116V21Q116 14 110 14Q104 14 104 22V44H91ZM159 4H172V27Q172 34 179 34Q186.5 34 186.5 26V4H199.5V44H187V38.5Q182.5 45 174 45Q159 45 159 29Z"/>`,
  ],
  B: [
    178,
    68,
    `<path fill-rule="evenodd" d="M5 14Q12 3 19 3q6 0 7.2 8l3.2 26Q41 20 37 14c-2-2-4-3-3.6-6.8.7-6.6 11.1-6.7 11.1 2.6 0 9.9-13.4 29-20.8 38.4C16.7 57 10.3 65 4.6 65c-6 0-5.9-9.1-.4-9.4 3-.2 4.4 2.9 6.8 1.9 3.8-1.5 8.2-7.3 10.4-10.6L16.5 13Q15 5 6.7 15.3ZM58.3 46C35 46 43.3 3 67.4 3c23.4 0 14.4 43-9.1 43Zm-.1-2.9c11 0 20.2-37.4 9.7-37.4-11.1 0-20.2 37.4-9.7 37.4ZM82.3 7.6l15-4.7 1.1 1.2-4.6 15C97 13 104 3 111.2 3c7 0 6.2 7 2.8 16.2C120 9 126.4 3 131.6 3c6.4 0 6.9 5.3 4.8 11.7l-7.3 22.2q-2.3 9 7.1-2.4l1.8 1.4C132 44 128.5 46 124.2 46q-7.1 0-4.1-10.2l7.6-23.4c3-10.6-10.2-.1-15.5 15.1L107.1 45h-9l9-32.5c2.6-10.6-10.7.6-15.2 15.7L87 45h-9l9.6-33q1-3.6-5.8-2.2Zm59 0 14.4-4.1 1.5.8-9 30.1c-3.6 12.2 11 .7 16.4-17.6l3.6-12.4h9.1l-9.6 33c-1.9 6.3 3.9 1.3 7.1-3l1.7 1.6q-6.8 10-13.2 10-6.7 0-4.4-8.2l2.7-9C154 41 148.2 46 142.8 46q-7.8 0-4.7-11l6.3-21.5q1.1-4.1-3.6-3.7Z"/>`,
  ],
  C: [
    brand.wordmark.width,
    brand.wordmark.height,
    `<path fill="none" stroke="currentColor" stroke-width="${brand.wordmark.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" d="${brand.wordmark.path}"/>`,
  ],
};
function svg(viewBox, body, cls = "") {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="${cls}" viewBox="${viewBox}" fill="currentColor" aria-hidden="true">${body}</svg>`;
}
function wordmark(key, ink = "currentColor") {
  const [width, height, d] = typepaths[key];
  return svg(
    `0 0 ${width} ${height}`,
    `<g color="${ink}" fill="${ink}">${d}</g>`,
    "word",
  );
}
