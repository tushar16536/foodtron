# Foodtron — Verified Free Community Food Map

Foodtron connects generous people serving free food with neighbors in need using a real interactive map, photo verification, a 20 km radius search, and a live **Supabase** backend.

## Supabase Backend (`ap-south-1`, Mumbai)
- **Database**: Postgres 17 + **PostGIS** (`extensions.geography(point, 4326)` with partial GiST spatial index)
  - `public.food_listings` — all free food drives with verification metadata
  - `public.verification_logs` — moderator audit log of every approve/reject/re-review action
  - RPC `public.nearby_food_listings(user_lat, user_lng, radius_km, food_type_filter)` — fast PostGIS `ST_DWithin` 20 km radius search
  - RPC `public.get_public_foodtron_stats()` — public verified counts respecting RLS
- **Storage**: `food-photos` public bucket (8 MB max, image MIME types only) storing real uploaded photos under `submissions/`
- **Security (RLS & Auth)**:
  - **No `service_role` key is stored in the app.** `.env` uses only the safe `SUPABASE_PUBLISHABLE_KEY`.
  - Anonymous visitors can view **only `verified` food drives**, submit **`pending` drives**, and upload photos to `food-photos/submissions/`.
  - The **Verify** tab requires **Supabase Auth email/password sign-in** where the user has `app_metadata.role = "verifier"`.

## Create Your First Verifier Account
1. Open your Supabase Dashboard → **Authentication → Users → Add user** (email + password, tick **Auto Confirm User**).
2. Open **SQL Editor** and run:
```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role": "verifier"}'::jsonb
where email = 'your-admin@example.com';
```
3. Sign in on the **Verify** tab at **http://localhost:3000**.

## Run Locally
Double-click **`start-foodtron.bat`**, or run:
```powershell
node server.js
```
Then open **http://localhost:3000**.
