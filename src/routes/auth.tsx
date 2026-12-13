import { createFileRoute, useNavigate, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { toast } from "sonner";
import { isOwnerEmail } from "@/lib/admin/owner";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "CineRadar Admin Sign In" },
      {
        name: "description",
        content: "Sign in to manage the CineRadar Telegram movie bot dashboard.",
      },
      { property: "og:title", content: "CineRadar Admin Sign In" },
      {
        property: "og:description",
        content: "Sign in to manage the CineRadar Telegram movie bot dashboard.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  ssr: false,
  beforeLoad: async () => {
    // Session lives in browser storage; never touch the client during SSR/prerender.
    if (typeof window === "undefined") return;
    try {
      const { data } = await supabase.auth.getUser();
      if (data.user) throw redirect({ to: "/admin" });
    } catch (e) {
      if (e && typeof e === "object" && "to" in (e as any)) throw e;
    }
  },
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      toast.error("Password zaroori hai");
      return;
    }
    // Same message for wrong email or wrong password, so the owner email isn't revealed.
    if (!isOwnerEmail(email)) {
      toast.error("Email ya password galat hai");
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw new Error("Email ya password galat hai");
      if (!isOwnerEmail(data.user?.email)) {
        await supabase.auth.signOut();
        throw new Error("Email ya password galat hai");
      }
      navigate({ to: "/admin" });
    } catch (err) {
      toast.error((err as Error).message || "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md p-6 space-y-6">
        <div className="text-center space-y-1">
          <h1 className="text-2xl font-bold">Super Admin</h1>
          <p className="text-sm text-muted-foreground">CineRadar AI control panel</p>
        </div>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={loading} className="w-full">
            {loading ? "..." : "Sign In"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
