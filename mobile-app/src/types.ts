export type AppRole = 'owner' | 'admin' | 'intake' | 'field';

export type AppProfile = {
  id: string;
  display_name?: string | null;
  platform_role?: string | null;
};

export type AppMember = {
  id: string;
  isp_id: string;
  role: Exclude<AppRole, 'owner'>;
  is_active: boolean;
};

export type AppSessionContext = {
  userId: string;
  email: string;
  displayName: string;
  role: AppRole;
  ispId: string | null;
  ispName: string;
  planCode: string | null;
  financeEnabled: boolean;
  inventoryEnabled: boolean;
  customPermissions: boolean;
  permissions: Record<string, boolean>;
  subscriptionStatus: string | null;
};
