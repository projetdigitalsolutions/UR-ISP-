-- Allow all active members to read the subscription for their own ISP.
-- The portal uses this status to decide whether ISP features are enabled.
DROP POLICY IF EXISTS subscriptions_read_tenant ON public.subscriptions;
CREATE POLICY subscriptions_read_tenant
ON public.subscriptions
FOR SELECT
TO authenticated
USING (
  (SELECT private.is_platform_owner())
  OR EXISTS (
    SELECT 1
    FROM public.isp_members AS m
    WHERE m.isp_id = subscriptions.isp_id
      AND m.user_id = (SELECT auth.uid())
      AND m.is_active = true
  )
);
