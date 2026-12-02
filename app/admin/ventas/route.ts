export function GET(request: Request) {
  const target = new URL(request.url);
  target.pathname = "/admin/ventas/index.html";
  return new Response(null, {
    status: 307,
    headers: {
      Location: target.pathname + target.search,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
