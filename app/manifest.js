export default function manifest() {
  return {
    name: "ANGEL DETAILING",
    short_name: "ANGEL DETAILING",
    description:
      "Система учета и управления Angel Detailing: записи клиентов, финансы и склад.",
    start_url: "/",
    display: "standalone",
    background_color: "#080d18",
    theme_color: "#080d18",
    icons: [
      {
        src: "/angel-app-icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any maskable",
      },
      {
        src: "/angel-app-icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any maskable",
      },
    ],
  };
}
