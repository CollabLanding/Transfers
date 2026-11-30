const encoder = new TextEncoder();

async function hash(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type Point = { latitude: number; longitude: number };
type Waypoint = { address: string } | { location: { latLng: Point; heading?: number } };

async function routeEstimate(key: string, origin: Waypoint, destination: string, live: boolean) {
  const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": live ? "routes.duration,routes.legs.endLocation" : "routes.duration",
    },
    body: JSON.stringify({
      origin,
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
  return { seconds, endpoint: data.routes?.[0]?.legs?.at(-1)?.endLocation?.latLng as Point | undefined };
}

let revealToken: { value: string; expires: number } | undefined;

async function getVehicleFix(vehicle: string) {
  if (!revealToken || revealToken.expires <= Date.now()) {
    const response = await fetch("https://login.us.vzconnect.com/oauth/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: Deno.env.get("VERIZON_CLIENT_ID") || "",
        client_secret: Deno.env.get("VERIZON_CLIENT_SECRET") || "",
        audience: "https://api.us.vzconnect.com/integration",
      }),
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error("Reveal authentication HTTP " + response.status);
    const token = await response.json();
    if (typeof token.access_token !== "string") throw new Error("Reveal token missing");
    revealToken = { value: token.access_token, expires: Date.now() + Math.max(0, Number(token.expires_in || 0) - 60) * 1000 };
  }
  const response = await fetch("https://api.us.vzconnect.com/rad/v1/vehicles/" + encodeURIComponent(vehicle) + "/location", {
    headers: { Authorization: "Bearer " + revealToken.value },
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  if (response.status === 401) revealToken = undefined;
  if (!response.ok) throw new Error("Reveal location HTTP " + response.status);
  const fix = await response.json();
  const timestamp = String(fix.UpdateUTC || "");
  const updated = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp : timestamp + "Z");
  const age = Date.now() - updated;
  if (fix.IsPrivate || !Number.isFinite(fix.Latitude) || !Number.isFinite(fix.Longitude)
    || (fix.Latitude === 0 && fix.Longitude === 0) || !(age >= -60000 && age <= 300000)) return null;
  const point = { latitude: fix.Latitude, longitude: fix.Longitude };
  const heading = fix.Speed > 0 && Number.isInteger(fix.Direction) && fix.Direction >= 0 && fix.Direction <= 360
    ? fix.Direction % 360 : undefined;
  return { point, heading };
}

function hasArrived(point: Point, job: Job) {
  if (job.destination_lat == null || job.destination_lng == null) return false;
  const rad = Math.PI / 180;
  const lat = point.latitude * rad;
  const destination = job.destination_lat * rad;
  const h = Math.sin((destination - lat) / 2) ** 2
    + Math.cos(lat) * Math.cos(destination) * Math.sin((job.destination_lng - point.longitude) * rad / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h))) <= 150;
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

type Job = {
  id: string; departed_at: string; origin: string; destination: string;
  vehicle_number: string | null; destination_lat: number | null; destination_lng: number | null;
};

async function finishLive(job: Job, eta: string | null, endpoint?: Point, arrived = false) {
  await rpc("finish_live_transfer_eta", {
    p_id: job.id, p_departed_at: job.departed_at, p_eta: eta,
    p_lat: endpoint?.latitude ?? null, p_lng: endpoint?.longitude ?? null, p_arrived: arrived,
  });
}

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
    const jobs: Job[] = await rpc("claim_transfer_eta_jobs");
    const fixes = new Map<string, ReturnType<typeof getVehicleFix>>();
    const outcomes = await Promise.allSettled(jobs.map(async (job) => {
      if (!job.vehicle_number) {
        const { seconds } = await routeEstimate(key, { address: job.origin }, job.destination, false);
        await rpc("finish_departure_eta", { p_id: job.id, p_departed_at: job.departed_at, p_seconds: seconds });
        return;
      }
      if (!fixes.has(job.vehicle_number)) fixes.set(job.vehicle_number, getVehicleFix(job.vehicle_number));
      const fix = await fixes.get(job.vehicle_number);
      if (!fix) return;
      if (hasArrived(fix.point, job)) {
        await finishLive(job, null, undefined, true);
        return;
      }
      if (!await rpc("live_transfer_eta_is_current", { p_id: job.id, p_departed_at: job.departed_at })) return;
      const estimateTime = Date.now();
      const { seconds, endpoint } = await routeEstimate(key, {
        location: { latLng: fix.point, heading: fix.heading },
      }, job.destination, true);
      await finishLive(job, new Date(estimateTime + seconds * 1000).toISOString(), endpoint);
    }));
    const failures = outcomes.flatMap((item) => item.status === "rejected" ? [String(item.reason)] : []);
    if (failures.length) console.error(failures);
    return Response.json({ processed: jobs.length, failed: failures.length });
  } catch (error) {
    console.error(String(error));
    return Response.json({ error: "ETA worker failed" }, { status: 502 });
  }
});
