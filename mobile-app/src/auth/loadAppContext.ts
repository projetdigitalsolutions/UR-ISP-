import { supabase } from '../lib/supabase';
import type { AppMember, AppProfile, AppRole, AppSessionContext } from '../types';

const intakeDefaults = [
  'customers.view', 'tickets.view', 'tickets.create', 'tickets.update',
  'inventory.view', 'service_invoices.view', 'service_invoices.manage',
];
const fieldDefaults = ['tickets.view', 'tickets.update'];

export async function loadAppContext(user: { id: string; email?: string }): Promise<AppSessionContext> {
  const { data: profile, error: profileError } = await supabase
    .from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (profileError) throw profileError;

  const typedProfile = profile as AppProfile | null;
  const isOwner = typedProfile?.platform_role === 'owner';
  const displayName = typedProfile?.display_name || user.email || 'UR ISP User';

  if (isOwner) {
    return {
      userId: user.id, email: user.email || '', displayName, role: 'owner',
      ispId: null, ispName: 'Platform', planCode: null,
      financeEnabled: true, inventoryEnabled: true, customPermissions: true,
      permissions: {}, subscriptionStatus: 'OWNER ACCESS',
    };
  }

  const { data: members, error: memberError } = await supabase
    .from('isp_members').select('*').eq('user_id', user.id).eq('is_active', true).limit(1);
  if (memberError) throw memberError;
  const member = (members?.[0] || null) as AppMember | null;
  if (!member) throw new Error('ဒီအကောင့်မှာ Active ISP Membership မရှိပါ။ Owner/Admin ကို ဆက်သွယ်ပါ။');

  const { data: client, error: clientError } = await supabase
    .from('clients').select('*').eq('isp_id', member.isp_id).single();
  if (clientError) throw clientError;

  const { data: subscription } = await supabase
    .from('subscriptions').select('*,plans(*)').eq('isp_id', member.isp_id)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();

  const plan = subscription?.plans as { plan_code?: string } | null;
  const rawCode = String(plan?.plan_code || client?.plan_assigned || 'STARTER').toUpperCase();
  const planCode = rawCode === 'FREE' || rawCode === 'FREE PLAN' ? 'STARTER' : rawCode === 'PRO' ? 'ENTERPRISE' : rawCode;

  const { data: entitlement, error: entitlementError } = await supabase
    .from('plan_entitlements').select('*').eq('plan_code', planCode).maybeSingle();
  if (entitlementError) throw entitlementError;

  const financeEnabled = !!entitlement?.finance_enabled;
  const inventoryEnabled = !!entitlement?.inventory_enabled;
  const customPermissions = !!entitlement?.custom_permissions_enabled;

  const { data: permissionRows, error: permissionError } = await supabase
    .from('staff_permissions').select('permission_key,is_allowed').eq('member_id', member.id);
  if (permissionError) throw permissionError;

  let permissions: Record<string, boolean> = {};
  if (member.role === 'admin') {
    permissions = { '*': true };
  } else if (customPermissions) {
    permissions = Object.fromEntries((permissionRows || []).map((p: { permission_key: string; is_allowed: boolean }) => [p.permission_key, p.is_allowed]));
  } else {
    const defaults = member.role === 'intake' ? intakeDefaults : fieldDefaults;
    permissions = Object.fromEntries(defaults.map((key) => [key, true]));
  }

  const role: AppRole = member.role;
  return {
    userId: user.id, email: user.email || '', displayName, role,
    ispId: member.isp_id, ispName: client?.isp_name || member.isp_id,
    planCode, financeEnabled, inventoryEnabled, customPermissions, permissions,
    subscriptionStatus: subscription?.status || 'NO SUBSCRIPTION',
  };
}
