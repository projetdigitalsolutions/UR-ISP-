import { createClient } from "npm:@supabase/supabase-js@2.120.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return reply({ error: "Server environment is not configured" }, 500);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return reply({ error: "Missing authorization" }, 401);

  const callerClient = createClient(url, anon, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient = createClient(url, service, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await callerClient.auth.getUser();
  if (authError || !authData.user) return reply({ error: "Invalid session" }, 401);
  const caller = authData.user;

  const { data: profile, error: profileError } = await adminClient
    .from("profiles").select("platform_role").eq("id", caller.id).maybeSingle();
  if (profileError) {
    console.error("Owner role lookup failed:", profileError.message);
    return reply({ error: "Could not verify your platform role", details: profileError.message }, 500);
  }
  if (!profile) {
    console.error("No profile row for authenticated user:", caller.id);
    return reply({ error: "Your user profile was not found. Please contact the platform owner." }, 403);
  }
  const isOwner = profile.platform_role === "owner";

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply({ error: "Invalid JSON" }, 400); }
  const action = body.action;

  try {
    if (action === "create_isp") {
      if (!isOwner) return reply({ error: "Owner access required" }, 403);
      const ispId = String(body.isp_id || "").trim();
      const ispName = String(body.isp_name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const displayName = String(body.display_name || "").trim();
      const planCode = String(body.plan_code || "STARTER").trim().toUpperCase();
      if (!ispId || !ispName || !email || password.length < 8 || !displayName)
        return reply({ error: "Required fields missing; password must be at least 8 characters" }, 400);

      const { data: activePlans, error: planErr } = await adminClient.from("plans")
        .select("id,plan_code,plan_name,is_active").eq("is_active", true);
      if (planErr) {
        console.error("Plan lookup failed:", planErr.message);
        return reply({ error: "Could not load active plans", details: planErr.message }, 500);
      }
      const plan = (activePlans || []).find((p: { plan_code: string }) =>
        String(p.plan_code || "").trim().toUpperCase() === planCode
      );
      if (!plan) {
        console.error("Requested plan unavailable:", { requested: planCode, active: (activePlans || []).map((p: { plan_code: string }) => p.plan_code) });
        return reply({ error: "Selected plan does not exist or is inactive", requested_plan: planCode, available_active_plans: (activePlans || []).map((p: { plan_code: string }) => p.plan_code) }, 400);
      }

      const caps: Record<string, number> = { STARTER: 4, GROWTH: 15, ENTERPRISE: 0, PRO: 0 };
      const { error: clientErr } = await adminClient.from("clients").insert({
        isp_id: ispId, isp_name: ispName, contact_phone: String(body.contact_phone || ""),
        plan_assigned: planCode, max_users_plan: caps[planCode] ?? 4,
      });
      if (clientErr) return reply({ error: clientErr.message }, 400);

      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { display_name: displayName },
      });
      if (createErr || !created.user) {
        await adminClient.from("clients").delete().eq("isp_id", ispId);
        return reply({ error: createErr?.message || "Could not create Auth user" }, 400);
      }

      const uid = created.user.id;
      const { error: profErr } = await adminClient.from("profiles").upsert({
        id: uid, display_name: displayName, platform_role: "user",
      });
      const { error: memberErr } = await adminClient.from("isp_members").insert({
        isp_id: ispId, user_id: uid, role: "admin", is_active: true,
      });
      const { error: subErr } = await adminClient.from("subscriptions").insert({
        isp_id: ispId, plan_id: plan.id, status: "active", starts_at: new Date().toISOString(),
      });
      const { error: walletErr } = await adminClient.from("credit_wallets")
        .upsert({ isp_id: ispId, balance: 0 }, { onConflict: "isp_id" });

      if (profErr || memberErr || subErr || walletErr) {
        await adminClient.auth.admin.deleteUser(uid);
        await adminClient.from("clients").delete().eq("isp_id", ispId);
        return reply({ error: profErr?.message || memberErr?.message || subErr?.message || walletErr?.message || "Account setup failed" }, 400);
      }
      return reply({ ok: true, isp_id: ispId, admin_user_id: uid });
    }

    if (action === "list_members") {
      const ispId = String(body.isp_id || "").trim();
      if (!ispId) return reply({ error: "ISP ID is required" }, 400);
      const { data: callerMember } = await adminClient.from("isp_members").select("id,role,is_active").eq("user_id", caller.id).eq("isp_id", ispId).maybeSingle();
      if (!isOwner && (!callerMember || callerMember.role !== "admin" || !callerMember.is_active)) return reply({ error: "ISP Admin access required" }, 403);
      const { data: members, error: membersErr } = await adminClient.from("isp_members").select("id,user_id,role,is_active").eq("isp_id", ispId).order("created_at");
      if (membersErr) return reply({ error: membersErr.message }, 500);
      const result = await Promise.all((members || []).map(async (m: any) => {
        const [{ data: profile }, { data: authUser }] = await Promise.all([
          adminClient.from("profiles").select("display_name").eq("id", m.user_id).maybeSingle(),
          adminClient.auth.admin.getUserById(m.user_id),
        ]);
        return { ...m, email: authUser?.user?.email || "", display_name: profile?.display_name || "" };
      }));
      return reply({ members: result });
    }

    if (action === "reset_password") {
      const targetUserId = String(body.user_id || "").trim();
      const password = String(body.password || "");
      const ispId = String(body.isp_id || "").trim();
      if (!targetUserId || !ispId || password.length < 8) return reply({ error: "User, ISP and a password of at least 8 characters are required" }, 400);
      const { data: callerMember } = await adminClient.from("isp_members").select("id,role,is_active").eq("user_id", caller.id).eq("isp_id", ispId).maybeSingle();
      const { data: targetMember } = await adminClient.from("isp_members").select("id,role,is_active").eq("user_id", targetUserId).eq("isp_id", ispId).maybeSingle();
      if (!targetMember) return reply({ error: "Target user does not belong to this ISP" }, 404);
      if (!isOwner && (!callerMember || callerMember.role !== "admin" || !callerMember.is_active || targetMember.role === "admin")) return reply({ error: "Only the platform Owner can reset an ISP Admin password" }, 403);
      const { error: updateErr } = await adminClient.auth.admin.updateUserById(targetUserId, { password });
      if (updateErr) return reply({ error: updateErr.message }, 400);
      return reply({ ok: true });
    }

    if (action === "update_admin_email") {
      if (!isOwner) return reply({ error: "Owner access required" }, 403);
      const targetUserId = String(body.user_id || "").trim();
      const ispId = String(body.isp_id || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      if (!targetUserId || !ispId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return reply({ error: "A valid email address is required" }, 400);
      const { data: targetMember } = await adminClient.from("isp_members")
        .select("role").eq("user_id", targetUserId).eq("isp_id", ispId).maybeSingle();
      if (!targetMember || targetMember.role !== "admin")
        return reply({ error: "Target is not an Admin account in this ISP" }, 404);
      const { error: updateErr } = await adminClient.auth.admin.updateUserById(targetUserId, {
        email, email_confirm: true,
      });
      if (updateErr) return reply({ error: updateErr.message }, 400);
      return reply({ ok: true, email });
    }

    if (action === "list_isp_admins") {
      if (!isOwner) return reply({ error: "Owner access required" }, 403);
      const { data: clients, error: clientsErr } = await adminClient.from("clients").select("isp_id,isp_name,plan_assigned").order("isp_name");
      if (clientsErr) return reply({ error: clientsErr.message }, 500);
      const result = await Promise.all((clients || []).map(async (client: any) => {
        const { data: admins } = await adminClient.from("isp_members").select("user_id,is_active").eq("isp_id", client.isp_id).eq("role", "admin");
        const accounts = await Promise.all((admins || []).map(async (m: any) => {
          const [{ data: profile }, { data: authUser }] = await Promise.all([
            adminClient.from("profiles").select("display_name").eq("id", m.user_id).maybeSingle(),
            adminClient.auth.admin.getUserById(m.user_id),
          ]);
          return { user_id: m.user_id, email: authUser?.user?.email || "", display_name: profile?.display_name || "", is_active: m.is_active };
        }));
        return { ...client, admins: accounts };
      }));
      return reply({ clients: result });
    }

    if (action === "create_member") {
      const ispId = String(body.isp_id || "").trim();
      const role = String(body.role || "");
      if (!["intake", "field"].includes(role))
        return reply({ error: "Only Intake or Field base roles can be created by ISP Admin" }, 400);
      const allowedPermissionKeys = new Set([
        "customers.view","customers.create","customers.update",
        "tickets.view","tickets.create","tickets.update",
        "inventory.view","inventory.consume","inventory.manage",
        "finance.view","finance.manage","reports.view",
        "tickets.approve","tickets.rework",
        "service_invoices.view","service_invoices.manage",
      ]);
      const requestedPermissions = Array.isArray(body.custom_permissions)
        ? body.custom_permissions.map((key) => String(key))
        : null;
      if (requestedPermissions && requestedPermissions.some((key) => !allowedPermissionKeys.has(key)))
        return reply({ error: "One or more permission keys are not allowed" }, 400);

      const { data: callerMember } = await adminClient.from("isp_members")
        .select("id,isp_id,role,is_active").eq("user_id", caller.id).eq("isp_id", ispId).maybeSingle();
      if (!isOwner && (!callerMember || callerMember.role !== "admin" || !callerMember.is_active))
        return reply({ error: "ISP Admin access required" }, 403);

      const { data: client } = await adminClient.from("clients")
        .select("max_users_plan,plan_assigned").eq("isp_id", ispId).single();
      if (!client) return reply({ error: "ISP not found" }, 404);

      const { data: sub } = await adminClient.from("subscriptions").select("status")
        .eq("isp_id", ispId).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (!isOwner && sub?.status !== "active" && sub?.status !== "trialing")
        return reply({ error: "Subscription is not active" }, 403);

      const { count } = await adminClient.from("isp_members").select("*", { count: "exact", head: true })
        .eq("isp_id", ispId).eq("is_active", true);
      if (Number(client.max_users_plan) > 0 && Number(count || 0) >= Number(client.max_users_plan))
        return reply({ error: "Plan user limit reached" }, 403);

      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const displayName = String(body.display_name || "").trim();
      if (!email || password.length < 8 || !displayName)
        return reply({ error: "Email, display name and password (8+ chars) are required" }, 400);

      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { display_name: displayName },
      });
      if (createErr || !created.user) return reply({ error: createErr?.message || "Could not create user" }, 400);

      const uid = created.user.id;
      const { error: profileErr } = await adminClient.from("profiles").upsert({
        id: uid, display_name: displayName, platform_role: "user",
      });
      const { data: member, error: memberErr } = await adminClient.from("isp_members")
        .insert({ isp_id: ispId, user_id: uid, role, is_active: true }).select("id").single();
      if (profileErr || memberErr) {
        await adminClient.auth.admin.deleteUser(uid);
        return reply({ error: profileErr?.message || memberErr?.message }, 400);
      }

      const defaults: Record<string, string[]> = {
        intake: ["customers.view","customers.create","customers.update","tickets.view","tickets.create","tickets.update","inventory.view"],
        field: ["tickets.view","tickets.update"],
      };
      const selectedPermissions = requestedPermissions ?? defaults[role];
      const inventoryPermissions = body.inventory_permissions && typeof body.inventory_permissions === "object"
        ? body.inventory_permissions as Record<string, unknown>
        : { view: role === "intake", edit: false };
      if (typeof inventoryPermissions.view !== "boolean" || typeof inventoryPermissions.edit !== "boolean")
        return reply({ error: "Inventory View and Edit permissions must be true or false" }, 400);
      const grants = selectedPermissions
        .filter((permission_key) => permission_key !== "inventory.view" && permission_key !== "inventory.manage")
        .map(permission_key => ({ member_id: member.id, permission_key, is_allowed: true }));
      grants.push(
        { member_id: member.id, permission_key: "inventory.view", is_allowed: inventoryPermissions.view },
        { member_id: member.id, permission_key: "inventory.manage", is_allowed: inventoryPermissions.edit },
      );
      const { error: permErr } = await adminClient.from("staff_permissions").insert(grants);
      if (permErr) {
        await adminClient.auth.admin.deleteUser(uid);
        return reply({ error: permErr.message }, 400);
      }
      return reply({ ok: true, user_id: uid, role });
    }

    if (action === "begin_owner_impersonation") {
      if (!isOwner) return reply({ error: "Platform Owner access required" }, 403);
      const ispId = String(body.isp_id || "").trim();
      const targetUserId = String(body.user_id || "").trim();
      if (!ispId || !targetUserId) return reply({ error: "ISP and Admin account are required" }, 400);

      const { data: targetMember, error: memberErr } = await adminClient
        .from("isp_members").select("id,user_id,role,is_active")
        .eq("isp_id", ispId).eq("user_id", targetUserId).maybeSingle();
      if (memberErr) return reply({ error: memberErr.message }, 500);
      if (!targetMember || targetMember.role !== "admin" || !targetMember.is_active)
        return reply({ error: "Active ISP Admin account not found for this ISP" }, 403);

      const { data: targetAuth, error: targetErr } = await adminClient.auth.admin.getUserById(targetUserId);
      if (targetErr || !targetAuth.user?.email)
        return reply({ error: "Could not verify the ISP Admin login account" }, 404);

      const { data: linkData, error: linkErr } = await adminClient.auth.admin.generateLink({
        type: "magiclink",
        email: targetAuth.user.email,
      });
      const tokenHash = linkData?.properties?.hashed_token;
      if (linkErr || !tokenHash)
        return reply({ error: linkErr?.message || "Could not create a secure one-time Admin session" }, 500);

      const { data: audit, error: auditErr } = await adminClient
        .from("owner_impersonation_logs").insert({
          owner_user_id: caller.id,
          isp_id: ispId,
          target_user_id: targetUserId,
          user_agent: req.headers.get("user-agent") || null,
        }).select("id").single();
      if (auditErr || !audit?.id) {
        console.error("Could not write impersonation audit:", auditErr?.message);
        return reply({ error: "Could not create the required audit record; login was not started" }, 500);
      }
      return reply({ ok: true, token_hash: tokenHash, log_id: audit.id, isp_id: ispId, target_user_id: targetUserId });
    }

    if (action === "end_owner_impersonation") {
      if (!isOwner) return reply({ error: "Platform Owner access required" }, 403);
      const logId = String(body.log_id || "").trim();
      if (!logId) return reply({ error: "Audit log ID is required" }, 400);
      const { data: audit, error: auditErr } = await adminClient
        .from("owner_impersonation_logs")
        .update({ status: "ended", ended_at: new Date().toISOString() })
        .eq("id", logId).eq("owner_user_id", caller.id).eq("status", "active")
        .select("id").maybeSingle();
      if (auditErr) return reply({ error: auditErr.message }, 500);
      if (!audit) return reply({ error: "Active impersonation audit record was not found" }, 404);
      return reply({ ok: true });
    }



    if (action === "owner_isp_destructive_action") {
      if (!isOwner) return reply({ error: "Platform Owner access required" }, 403);
      const ispId = String(body.isp_id || "").trim();
      const backupId = String(body.backup_id || "").trim();
      const operation = String(body.operation || "").trim();
      const ownerPassword = String(body.owner_password || "");
      if (!ispId || !backupId || !["reset", "delete"].includes(operation) || !ownerPassword) {
        return reply({ error: "ISP, verified backup, valid operation and Owner password are required" }, 400);
      }
      const ownerEmail = String(caller.email || "").trim();
      if (!ownerEmail) return reply({ error: "Owner login email could not be verified" }, 403);
      const passwordClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: passwordAuth, error: passwordErr } = await passwordClient.auth.signInWithPassword({
        email: ownerEmail, password: ownerPassword,
      });
      if (passwordErr || passwordAuth.user?.id !== caller.id) {
        return reply({ error: "Owner password မှားနေပါသည်။ Password ကို ပြန်စစ်ပါ။" }, 403);
      }
      const { data: result, error: rpcErr } = await adminClient.rpc("owner_isp_destructive_action", {
        p_isp_id: ispId,
        p_backup_id: backupId,
        p_action: operation,
        p_owner_user_id: caller.id,
      });
      if (rpcErr) return reply({ error: rpcErr.message }, 400);
      const userIds = Array.isArray(result?.user_ids_to_delete) ? result.user_ids_to_delete : [];
      const authDeleteErrors: string[] = [];
      for (const userId of userIds) {
        const { error } = await adminClient.auth.admin.deleteUser(String(userId));
        if (error) authDeleteErrors.push(String(userId) + ": " + error.message);
      }
      return reply({ ...result, auth_delete_errors: authDeleteErrors });
    }

    if (action === "owner_export_isp_backup_data") {
      if (!isOwner) return reply({ error: "Platform Owner access required" }, 403);
      const ispId = String(body.isp_id || "").trim();
      const table = String(body.table || "").trim();
      const allowedTables = new Set(["google_sheet_backup_isps", "google_sheet_backup_queue", "report_order_lot_debits"]);
      if (!ispId || !allowedTables.has(table)) return reply({ error: "Invalid ISP or backup table" }, 400);
      let rows: unknown[] = [];
      if (table === "report_order_lot_debits") {
        const { data: orders, error: ordersErr } = await adminClient.from("report_orders").select("id").eq("isp_id", ispId);
        if (ordersErr) return reply({ error: "Could not load ISP report orders", details: ordersErr.message }, 500);
        const ids = (orders || []).map((r: { id: string }) => r.id);
        for (let i = 0; i < ids.length; i += 200) {
          const { data, error } = await adminClient.from("report_order_lot_debits").select("*").in("report_order_id", ids.slice(i, i + 200));
          if (error) return reply({ error: "Could not export ISP report credit debits", details: error.message }, 500);
          rows.push(...(data || []));
        }
      } else {
        for (let offset = 0; ; offset += 1000) {
          const { data, error } = await adminClient.from(table).select("*").eq("isp_id", ispId).range(offset, offset + 999);
          if (error) return reply({ error: "Could not export protected ISP backup data", details: error.message }, 500);
          rows.push(...(data || []));
          if (!data || data.length < 1000) break;
        }
      }
      return reply({ ok: true, rows });
    }

    return reply({ error: "Unsupported action" }, 400);
  } catch (e) {
    console.error("manage-isp-users failed:", e);
    return reply({ error: e instanceof Error ? e.message : "Unexpected server error" }, 500);
  }
});