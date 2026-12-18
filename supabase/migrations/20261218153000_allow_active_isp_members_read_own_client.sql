-- Allow every active member to read only their own ISP's client profile.
-- This is required by the portal bootstrap for intake/field/staff roles.
DROP POLICY IF EXISTS clients_select_tenant ON public.clients;
CREATE POLICY clients_select_tenant
ON public.clients
FOR SELECT
TO authenticated
USING (
  (SELECT private.is_platform_owner())
  OR EXISTS (
    SELECT 1
    FROM public.isp_members AS m
    WHERE m.isp_id = clients.isp_id
      AND m.user_id = (SELECT auth.uid())
      AND m.is_active = true
  )
);
