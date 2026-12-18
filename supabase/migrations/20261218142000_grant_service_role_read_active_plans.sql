-- The manage-isp-users Edge Function uses the service_role client to look up active plans.
-- Grant only the read permission it needs; keep plan mutations restricted to platform-owner workflows.
GRANT SELECT ON TABLE public.plans TO service_role;
