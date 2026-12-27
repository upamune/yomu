import {
  HeadContent,
  Scripts,
  createRootRoute,
  Outlet,
} from "@tanstack/react-router";

import icon from "../mark.svg?inline";

import styles from "../styles.css?url";

export const Route = createRootRoute({
  notFoundComponent: () => (
    <main className="start">
      <a href="/">ライブラリを開く</a>
    </main>
  ),
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content: "width=device-width,initial-scale=1,viewport-fit=cover",
      },
      { name: "referrer", content: "no-referrer" },
      { title: "yomu  |  フィードリーダー" },
    ],
    links: [
      { href: styles, rel: "stylesheet" },
      { href: icon, rel: "icon", type: "image/svg+xml" },
    ],
  }),
  component: () => (
    <html lang="ja">
      <head>
        <HeadContent />
      </head>
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  ),
});
