const encoder = new TextEncoder();

async function hash(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function travelSeconds(key: string, origin: string, destination: string) {
  const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "routes.duration",
    },
    body: JSON.stringify({
      origin: { address: origin },
      destination: { address: destination },
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_AWARE",
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Routes API HTTP " + response.status);
  const data = await response.json();
  const duration = data.routes?.[0]?.duration;
  if (typeof duration !== "string" || !/^\d+(\.\d+)?s$/.test(duration)) throw new Error("No route duration");
  const seconds = Math.ceil(Number(duration.slice(0, -1)));
  if (seconds < 1 || seconds > 86400) throw new Error("Route duration outside supported range");
  return seconds;
}

async function rpc(name: string, args = {}) {
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const response = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + serviceKey,
      apikey: serviceKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(name + " HTTP " + response.status);
  return response.status === 204 ? null : response.json();
}

type Job = { id: string; departed_at: string; origin: string; destination: string };

Deno.serve(async (request) => {
  const token = request.headers.get("x-eta-worker");
  if (request.method !== "POST" || !token || !/^[a-f0-9]{64}$/.test(token)) {
    return new Response(null, { status: 404 });
  }
  try {
    if (!await rpc("authorize_departure_eta_worker", { p_hash: await hash(token) })) {
      return new Response(null, { status: 404 });
    }
    const key = Deno.env.get("GOOGLE_ROUTES_API_KEY");
    if (!key) return Response.json({ error: "Google Routes key missing" }, { status: 503 });
    const jobs: Job[] = await rpc("claim_departure_eta_jobs");
    const outcomes = await Promise.allSettled(jobs.map(async (job) => {
      const seconds = await travelSeconds(key, job.origin, job.destination);
      await rpc("finish_departure_eta", { p_id: job.id, p_departed_at: job.departed_at, p_seconds: seconds });
    }));
    const failures = outcomes.flatMap((item) => item.status === "rejected" ? [String(item.reason)] : []);
    if (failures.length) console.error(failures);
    return Response.json({ processed: jobs.length, failed: failures.length });
  } catch (error) {
    console.error(String(error));
    return Response.json({ error: "ETA worker failed" }, { status: 502 });
  }
});
