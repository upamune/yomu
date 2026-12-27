const typepaths = {
  A: [
    brand.wordmark.width,
    brand.wordmark.height,
    `<path fill-rule="evenodd" d="${brand.wordmark.path}"/>`,
  ],
  B: [
    178,
    68,
    `<path fill-rule="evenodd" d="M5 14Q12 3 19 3q6 0 7.2 8l3.2 26Q41 20 37 14c-2-2-4-3-3.6-6.8.7-6.6 11.1-6.7 11.1 2.6 0 9.9-13.4 29-20.8 38.4C16.7 57 10.3 65 4.6 65c-6 0-5.9-9.1-.4-9.4 3-.2 4.4 2.9 6.8 1.9 3.8-1.5 8.2-7.3 10.4-10.6L16.5 13Q15 5 6.7 15.3ZM58.3 46C35 46 43.3 3 67.4 3c23.4 0 14.4 43-9.1 43Zm-.1-2.9c11 0 20.2-37.4 9.7-37.4-11.1 0-20.2 37.4-9.7 37.4ZM82.3 7.6l15-4.7 1.1 1.2-4.6 15C97 13 104 3 111.2 3c7 0 6.2 7 2.8 16.2C120 9 126.4 3 131.6 3c6.4 0 6.9 5.3 4.8 11.7l-7.3 22.2q-2.3 9 7.1-2.4l1.8 1.4C132 44 128.5 46 124.2 46q-7.1 0-4.1-10.2l7.6-23.4c3-10.6-10.2-.1-15.5 15.1L107.1 45h-9l9-32.5c2.6-10.6-10.7.6-15.2 15.7L87 45h-9l9.6-33q1-3.6-5.8-2.2Zm59 0 14.4-4.1 1.5.8-9 30.1c-3.6 12.2 11 .7 16.4-17.6l3.6-12.4h9.1l-9.6 33c-1.9 6.3 3.9 1.3 7.1-3l1.7 1.6q-6.8 10-13.2 10-6.7 0-4.4-8.2l2.7-9C154 41 148.2 46 142.8 46q-7.8 0-4.7-11l6.3-21.5q1.1-4.1-3.6-3.7Z"/>`,
  ],
  C: [
    202,
    63,
    `<g fill="none" stroke="currentColor" stroke-width="11" stroke-linecap="round" stroke-linejoin="round">
  <path d="M7 9v15c0 20 28 20 28 0V9m0 14v13q0 21-21 21"/>
  <circle cx="67" cy="24" r="16"/>
  <path d="M99 40V21c0-17.7 24-17.7 24 0v19-19c0-17.7 24-17.7 24 0v19M165 9v16c0 20.3 30 20.3 30 0V9"/></g>`,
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
