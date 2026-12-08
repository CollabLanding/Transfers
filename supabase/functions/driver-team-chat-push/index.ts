import webpush from "npm:web-push@3.6.7";

Deno.serve(async (request) => {
  const secret = request.headers.get("x-driver-push-secret");
  if (request.method !== "POST" || !secret || !/^[a-f0-9]{64}$/.test(secret)) {
    return new Response(null, { status: 401 });
  }
  const payload = await request.json().catch(() => null);
  if (!payload || !/^\d+$/.test(payload.messageId)) return new Response(null, { status: 400 });
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  async function delivery(endpoint?: string) {
    return fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/driver_push_delivery_for_message", {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: "Bearer " + serviceKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_secret: secret, p_message_id: payload.messageId, p_endpoint: endpoint ?? null }),
    });
  }

  const config = await delivery();
  if (!config.ok) return new Response(null, { status: 502 });
  const settings = await config.json();
  if (!settings) return new Response(null, { status: 401 });


  await Promise.all(settings.subscriptions.map(async (subscription: webpush.PushSubscription) => {
    try {
      // Restrict destinations even if an invalid subscription was stored.
      const endpoint = new URL(subscription.endpoint);
      if (endpoint.protocol !== "https:" || endpoint.port || endpoint.username || endpoint.password ||
        !/^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com)$/.test(endpoint.hostname)) return;
      await webpush.sendNotification(subscription, JSON.stringify({ messageId: payload.messageId }), {
        TTL: 300,
        timeout: 10000,
        vapidDetails: {
          subject: "https://collablanding.github.io/Transfers/",
          publicKey: settings.publicKey,
          privateKey: settings.privateKey,
        },
      });
    } catch (error) {
      const code = (error as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await delivery(subscription.endpoint);
      else console.warn("Driver push failed", code ?? "network");
    }
  }));
  return new Response(null, { status: 204 });
});
