import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Server clients must not save sessions or start background refresh timers.
const SERVER_AUTH_OPTIONS = { persistSession: false, autoRefreshToken: false };

/**
 * Creates a per-request Supabase client that propagates the user's JWT.
 * This allows Row Level Security (RLS) to function correctly in server-side API routes.
 */
export async function getServerSupabase(accessToken?: string) {
    const supabaseUrl = process.env.SUPABASE_URL || "";
    const supabaseKey = process.env.SUPABASE_ANON_KEY || "";

    if (accessToken) {
        return createClient(supabaseUrl, supabaseKey, {
            auth: SERVER_AUTH_OPTIONS,
            global: {
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                },
            },
        });
    }

    return createClient(supabaseUrl, supabaseKey, { auth: SERVER_AUTH_OPTIONS });
}

/**
 * Creates a client for one sign-in request. The client remembers the session it
 * receives, so never share it between requests.
 */
export function createSignInSupabase(): SupabaseClient {
    return createClient(
        process.env.SUPABASE_URL || "",
        process.env.SUPABASE_ANON_KEY || "",
        { auth: SERVER_AUTH_OPTIONS },
    );
}

let authVerifierClient: SupabaseClient | null = null;

export function getAuthVerifierSupabase(): SupabaseClient {
    if (!authVerifierClient) {
        authVerifierClient = createClient(
            process.env.SUPABASE_URL || "",
            process.env.SUPABASE_ANON_KEY || "",
            { auth: SERVER_AUTH_OPTIONS },
        );
    }
    return authVerifierClient;
}
