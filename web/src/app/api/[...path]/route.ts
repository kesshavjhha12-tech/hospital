import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function resolveServerBase(): string {
  return (
    process.env.SERVER_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    "http://127.0.0.1:8000"
  );
}

async function proxyToServer(
  request: NextRequest,
  context: { params: { path: string[] } }
) {
  const base = resolveServerBase();
  const segments = context.params.path || [];
  const target = new URL(`/api/${segments.join("/")}`, base);
  target.search = request.nextUrl.search;

  const headers = new Headers();
  const forwardKeys = [
    "content-type",
    "authorization",
    "x-saathi-token",
    "x-saathi-role",
    "x-saathi-actor",
  ];
  for (const key of forwardKeys) {
    const val = request.headers.get(key);
    if (val) headers.set(key, val);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody ? await request.arrayBuffer() : undefined;

  const upstream = await fetch(target.toString(), {
    method,
    headers,
    body,
    cache: "no-store",
  });

  const respHeaders = new Headers();
  const ct = upstream.headers.get("content-type");
  if (ct) respHeaders.set("content-type", ct);

  const payload = await upstream.arrayBuffer();
  return new NextResponse(payload, {
    status: upstream.status,
    headers: respHeaders,
  });
}

export const GET = proxyToServer;
export const POST = proxyToServer;
export const PUT = proxyToServer;
export const PATCH = proxyToServer;
export const DELETE = proxyToServer;
