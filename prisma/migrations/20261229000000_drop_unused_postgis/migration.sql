-- Fitsy computes distance from lat/lng columns and has no PostGIS columns, views or functions.
-- Dropping the extension removes public.spatial_ref_sys, the only table Supabase's rls_disabled_in_public lint reports.
-- Without CASCADE this refuses if anything comes to depend on PostGIS.
DROP EXTENSION IF EXISTS postgis;
