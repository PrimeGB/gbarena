"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CopilotKit, useCopilotAction, useCopilotReadable } from "@copilotkit/react-core";
import { CopilotSidebar } from "@copilotkit/react-ui";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import "@copilotkit/react-ui/styles.css";

let cachedClient: SupabaseClient | null = null;

function authHeaders(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  if (!cachedClient) {
    cachedClient = createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true },
    });
  }
  return cachedClient;
}

function CopilotPageContext() {
  const pathname = usePathname();
  useCopilotReadable({
    description: "The page the staff member is currently viewing",
    value: pathname,
  });
  useCopilotAction({
    name: "navigateTo",
    description: "Navigate the current browser tab to a site path",
    parameters: [
      { name: "path", type: "string", description: "Site path, for example /staff/gb-ai" },
    ],
    handler: async ({ path }: { path: string }) => {
      if (typeof path === "string" && path.startsWith("/")) window.location.assign(path);
    },
  });
  return null;
}

export default function Providers({ children }: { children: ReactNode }) {
  return (
    <CopilotKit
      runtimeUrl="/api/copilotkit"
      headers={async () => {
        const client = authHeaders();
        if (!client) return {};
        const { data } = await client.auth.getSession();
        return data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
      }}
    >
      <CopilotPageContext />
      {children}
      <CopilotSidebar
        instructions="You are the GameBattles staff copilot. Use the registered tools for live site and database facts. Never claim actions you did not perform."
        defaultOpen={false}
      />
    </CopilotKit>
  );
}