export async function onRequestGet(context) {
  const { env } = context;

  const supabaseUrl = (env.SUPABASE_URL || "").trim();
  const supabaseAnonKey = (env.SUPABASE_ANON_KEY || "").trim();
  const supabaseSchema = (env.SUPABASE_SCHEMA || "gadmin_data").trim();
  const gasEndpointUrl = (env.GAS_ENDPOINT_URL || "").trim();

  if (!supabaseUrl || !supabaseAnonKey || !gasEndpointUrl) {
    return new Response(
      JSON.stringify({
        status: "error",
        message: "Konfigurasi pelayan tidak lengkap. Sila semak SUPABASE_URL, SUPABASE_ANON_KEY, dan GAS_ENDPOINT_URL pada Cloudflare Pages Variables and Secrets."
      }),
      {
        status: 500,
        headers: {
          "Content-Type": "application/json;charset=utf-8",
          "Cache-Control": "no-store, no-cache, must-revalidate"
        }
      }
    );
  }

  return new Response(
    JSON.stringify({
      SUPABASE_URL: supabaseUrl,
      SUPABASE_ANON_KEY: supabaseAnonKey,
      SUPABASE_SCHEMA: supabaseSchema,
      GAS_ENDPOINT_URL: gasEndpointUrl
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json;charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate"
      }
    }
  );
}