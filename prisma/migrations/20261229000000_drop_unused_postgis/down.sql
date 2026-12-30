-- Re-creates PostGIS outside public, which Supabase's advisor prefers. Stock spatial_ref_sys rows come back with it.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;
