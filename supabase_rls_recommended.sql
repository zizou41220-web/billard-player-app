-- ============================================================================
-- MONCLUBBILLARD — SCRIPT SQL RECOMMANDÉ : ROW LEVEL SECURITY (RLS) MULTI-CLUB
-- ============================================================================
-- ⚠️ IMPORTANT — À N'APPLIQUER QU'APRÈS AVOIR ACTIVÉ SUPABASE AUTH DANS L'APP !
-- Tant que le client front-end utilise uniquement la clé `anon` sans session
-- authentifiée (`supabase.auth.signInWithPassword` / `signInAnonymously`),
-- activer ces politiques bloquerait les écritures existantes.
--
-- Prérequis avant exécution :
--   1. Avoir exécuté `supabase_migration.sql` (colonne `club_id` + index).
--   2. Activer Supabase Auth (Email/Password pour les Gérants + Anonymous/JWT
--      scopé par `club_id` pour les smartphones joueurs).
--   3. Créer un premier compte Gérant dans Supabase Auth puis insérer sa ligne
--      dans `tournoi2_club_members` (voir étape 5 en bas de ce fichier).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Table d'appartenance & rôles par club (admin / player)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tournoi2_club_members (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  club_id text NOT NULL CHECK (club_id ~ '^[a-z0-9_-]{2,32}$'),
  role text NOT NULL CHECK (role IN ('admin', 'player')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, club_id)
);

CREATE INDEX IF NOT EXISTS idx_tournoi2_club_members_club
  ON public.tournoi2_club_members(club_id);

ALTER TABLE public.tournoi2_club_members ENABLE ROW LEVEL SECURITY;

-- Chaque utilisateur authentifié peut lire ses propres appartenances de club
DROP POLICY IF EXISTS "club_members_select_self" ON public.tournoi2_club_members;
CREATE POLICY "club_members_select_self"
  ON public.tournoi2_club_members
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 2. Fonctions utilitaires SECURITY DEFINER (évite la récursion RLS)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_club_member(target_club_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.tournoi2_club_members
    WHERE user_id = auth.uid()
      AND club_id = target_club_id
  );
$$;

CREATE OR REPLACE FUNCTION public.is_club_admin(target_club_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.tournoi2_club_members
    WHERE user_id = auth.uid()
      AND club_id = target_club_id
      AND role = 'admin'
  );
$$;

-- Verrouiller `club_id` non nul sur toutes les tables métier
ALTER TABLE public.tournoi2_players     ALTER COLUMN club_id SET NOT NULL;
ALTER TABLE public.tournoi2_tables      ALTER COLUMN club_id SET NOT NULL;
ALTER TABLE public.tournoi2_matches     ALTER COLUMN club_id SET NOT NULL;
ALTER TABLE public.tournoi2_tournaments ALTER COLUMN club_id SET NOT NULL;

-- Recommandé pour que Supabase Realtime puisse filtrer les DELETE par club_id
ALTER TABLE public.tournoi2_players     REPLICA IDENTITY FULL;
ALTER TABLE public.tournoi2_tables      REPLICA IDENTITY FULL;
ALTER TABLE public.tournoi2_matches     REPLICA IDENTITY FULL;
ALTER TABLE public.tournoi2_tournaments REPLICA IDENTITY FULL;

-- ----------------------------------------------------------------------------
-- 3. Activation RLS sur les 4 tables métier
-- ----------------------------------------------------------------------------
ALTER TABLE public.tournoi2_players     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournoi2_tables      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournoi2_matches     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournoi2_tournaments ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 4. Politiques RLS multi-club
--    - Lecture (SELECT) : membres authentifiés du club uniquement
--      (Astuce : pour autoriser des écrans TV/spectateurs sans login, créez
--       un compte anonyme relié au club via un lien d'invitation temporaire.)
--    - Administration (INSERT/UPDATE/DELETE) : réservé aux `admin` du club
--    - Joueurs (`player`) : autorisés à mettre à jour le score des matchs de
--      leur club et à créer un match libre (`id LIKE 'm_friendly_%'`).
-- ----------------------------------------------------------------------------

-- === tournoi2_players ===
DROP POLICY IF EXISTS "players_select_member" ON public.tournoi2_players;
CREATE POLICY "players_select_member"
  ON public.tournoi2_players FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "players_write_admin" ON public.tournoi2_players;
CREATE POLICY "players_write_admin"
  ON public.tournoi2_players FOR ALL TO authenticated
  USING (public.is_club_admin(club_id))
  WITH CHECK (public.is_club_admin(club_id));

-- === tournoi2_tables ===
DROP POLICY IF EXISTS "tables_select_member" ON public.tournoi2_tables;
CREATE POLICY "tables_select_member"
  ON public.tournoi2_tables FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "tables_write_admin" ON public.tournoi2_tables;
CREATE POLICY "tables_write_admin"
  ON public.tournoi2_tables FOR ALL TO authenticated
  USING (public.is_club_admin(club_id))
  WITH CHECK (public.is_club_admin(club_id));

-- === tournoi2_tournaments ===
DROP POLICY IF EXISTS "tournaments_select_member" ON public.tournoi2_tournaments;
CREATE POLICY "tournaments_select_member"
  ON public.tournoi2_tournaments FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "tournaments_write_admin" ON public.tournoi2_tournaments;
CREATE POLICY "tournaments_write_admin"
  ON public.tournoi2_tournaments FOR ALL TO authenticated
  USING (public.is_club_admin(club_id))
  WITH CHECK (public.is_club_admin(club_id));

-- === tournoi2_matches ===
DROP POLICY IF EXISTS "matches_select_member" ON public.tournoi2_matches;
CREATE POLICY "matches_select_member"
  ON public.tournoi2_matches FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "matches_admin_all" ON public.tournoi2_matches;
CREATE POLICY "matches_admin_all"
  ON public.tournoi2_matches FOR ALL TO authenticated
  USING (public.is_club_admin(club_id))
  WITH CHECK (public.is_club_admin(club_id));

-- Les joueurs du club peuvent saisir les scores des matchs de leur club
DROP POLICY IF EXISTS "matches_player_update_score" ON public.tournoi2_matches;
CREATE POLICY "matches_player_update_score"
  ON public.tournoi2_matches FOR UPDATE TO authenticated
  USING (public.is_club_member(club_id))
  WITH CHECK (public.is_club_member(club_id));

-- Les joueurs du club peuvent démarrer un match libre / défi club
DROP POLICY IF EXISTS "matches_player_insert_friendly" ON public.tournoi2_matches;
CREATE POLICY "matches_player_insert_friendly"
  ON public.tournoi2_matches FOR INSERT TO authenticated
  WITH CHECK (
    public.is_club_member(club_id)
    AND tournament_id IS NULL
    AND id LIKE 'm_friendly_%'
  );

-- ----------------------------------------------------------------------------
-- 5. Exemple d'amorçage du premier Gérant (à adapter avec votre UUID auth.users)
-- ----------------------------------------------------------------------------
-- INSERT INTO public.tournoi2_club_members (user_id, club_id, role)
-- VALUES ('00000000-0000-0000-0000-000000000000', 'bc41', 'admin')
-- ON CONFLICT (user_id, club_id) DO UPDATE SET role = EXCLUDED.role;
