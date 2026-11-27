-- VX-02: tier walls as row-level security (product rule 4, tests B1–B4, U1, A11 d).
--
-- How a session gets its tier
--   The API (VX-09) signs a JWT per persona session with role 'authenticated'
--   and one custom claim: "persona" (top-level, or under app_metadata).
--   Tier, role and wholesaler are NOT taken from the token: they are looked up
--   in public.personas. One place decides each wall, and a mistyped claim can
--   at worst name a persona, never widen a tier. Fixture personas (Grossist Ost's
--   account manager) cannot hold a session.
--
-- Who reads what (SELECT only; every write goes through the server's service_role)
--   distributor owner (nicolas): the whole territory — market facts, plan,
--       wholesalers, outlets, signals, patterns, actions, library, plays,
--       play uses, standing rules, traces. Not brand-only facts.
--   distributor rep (marco): market facts, plan, outlets, his own signals,
--       approved actions, library, plays, play uses.
--   wholesaler (sandra): her wholesaler, her outlets, signals on her outlets
--       or written by her, her wholesaler-level patterns, approved actions
--       addressed to her wholesaler, competitors. Nothing that names, counts
--       or implies another wholesaler (B4): no plan, no market facts, no
--       territory-level patterns.
--   brand (brand_x): brand-only facts and its own persona row. No base table
--       of the channel. Totals only, through the brand_* functions below,
--       which return a row only when it covers >= 3 distinct outlets.
--   everyone: their own persona row and their own labels.
--
-- Rule 8: no table holds a per-rep score, rank or rating. play_uses has no
-- persona column; labels (which say who tapped) are readable only by the tapper.

create schema if not exists private;
grant usage on schema private to authenticated, service_role;

-- --------------------------------------------------------- claim helpers --

create function private.jwt_persona() returns text
language sql stable set search_path = '' as $$
  select coalesce(
    nullif(auth.jwt() ->> 'persona', ''),
    nullif(auth.jwt() -> 'app_metadata' ->> 'persona', '')
  )
$$;

-- Security definer so policies can read personas without recursing into its RLS.
create function private.persona_tier() returns public.tier
language sql stable security definer set search_path = '' as $$
  select p.tier from public.personas p
  where p.id = private.jwt_persona() and not p.is_fixture
$$;

create function private.persona_role() returns public.persona_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.personas p
  where p.id = private.jwt_persona() and not p.is_fixture
$$;

create function private.persona_wholesaler() returns text
language sql stable security definer set search_path = '' as $$
  select p.wholesaler_id from public.personas p
  where p.id = private.jwt_persona() and not p.is_fixture
$$;

create function private.persona_id() returns text
language sql stable security definer set search_path = '' as $$
  select p.id from public.personas p
  where p.id = private.jwt_persona() and not p.is_fixture
$$;

create function private.is_distributor() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(private.persona_tier() = 'distributor', false)
$$;

create function private.is_owner() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(private.persona_tier() = 'distributor' and private.persona_role() = 'owner', false)
$$;

create function private.is_wholesaler() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(private.persona_tier() = 'wholesaler', false)
$$;

create function private.is_brand() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(private.persona_tier() = 'brand', false)
$$;

-- The brand floor (rule 4). Fixed at 3 outlets for the demo.
create function private.brand_floor() returns integer
language sql immutable set search_path = '' as $$ select 3 $$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;

-- ------------------------------------------------------------ privileges --

revoke all on all tables in schema public from anon, authenticated;
grant all on all tables in schema public to service_role;

grant select on
  public.territories, public.wholesalers, public.personas, public.outlets,
  public.competitors, public.market_facts, public.brand_only_facts, public.plans,
  public.signals, public.patterns, public.pattern_signals, public.action_library,
  public.plays, public.play_uses, public.actions, public.standing_rule,
  public.labels, public.traces
to authenticated;

-- Trigger functions are not for calling.
revoke execute on function public.pattern_signals_only_filed() from public;
revoke execute on function public.labels_append_only() from public;

-- ------------------------------------------------------------------ RLS --

alter table public.territories     enable row level security;
alter table public.wholesalers     enable row level security;
alter table public.personas        enable row level security;
alter table public.outlets         enable row level security;
alter table public.competitors     enable row level security;
alter table public.market_facts    enable row level security;
alter table public.brand_only_facts enable row level security;
alter table public.plans           enable row level security;
alter table public.signals         enable row level security;
alter table public.patterns        enable row level security;
alter table public.pattern_signals enable row level security;
alter table public.action_library  enable row level security;
alter table public.plays           enable row level security;
alter table public.play_uses       enable row level security;
alter table public.actions         enable row level security;
alter table public.standing_rule   enable row level security;
alter table public.labels          enable row level security;
alter table public.traces          enable row level security;

-- territories: the channel tiers; the brand gets its region from brand_* functions.
create policy territories_read on public.territories for select to authenticated
  using (private.is_distributor() or private.is_wholesaler());

-- wholesalers: distributor sees both; a wholesaler sees only itself (B4).
create policy wholesalers_distributor on public.wholesalers for select to authenticated
  using (private.is_distributor());
create policy wholesalers_own on public.wholesalers for select to authenticated
  using (id = private.persona_wholesaler());

-- personas: own row; the owner sees the team.
create policy personas_self on public.personas for select to authenticated
  using (id = private.persona_id());
create policy personas_owner on public.personas for select to authenticated
  using (private.is_owner());

-- outlets: distributor sees the territory; a wholesaler only its own outlets.
create policy outlets_distributor on public.outlets for select to authenticated
  using (private.is_distributor());
create policy outlets_own_wholesaler on public.outlets for select to authenticated
  using (wholesaler_id = private.persona_wholesaler());

-- competitors: names only, public knowledge.
create policy competitors_read on public.competitors for select to authenticated
  using (private.is_distributor() or private.is_wholesaler());

-- market facts: distributor only (they say who holds which outlets).
create policy market_facts_distributor on public.market_facts for select to authenticated
  using (private.is_distributor());

-- brand-only facts: brand only (B1).
create policy brand_only_facts_brand on public.brand_only_facts for select to authenticated
  using (private.is_brand());

-- plans: distributor only. The brand gets the region label via brand_* functions.
create policy plans_distributor on public.plans for select to authenticated
  using (private.is_distributor());

-- signals: owner all; rep his own; wholesaler those on her outlets or written by her.
create policy signals_owner on public.signals for select to authenticated
  using (private.is_owner());
create policy signals_rep_own on public.signals for select to authenticated
  using (private.is_distributor() and reported_by = private.persona_id());
create policy signals_wholesaler on public.signals for select to authenticated
  using (
    private.is_wholesaler() and (
      reported_by = private.persona_id()
      or outlet_id in (select o.id from public.outlets o
                       where o.wholesaler_id = private.persona_wholesaler())
    )
  );

-- patterns: owner all levels; wholesaler only its own wholesaler-level patterns.
create policy patterns_owner on public.patterns for select to authenticated
  using (private.is_owner());
create policy patterns_wholesaler on public.patterns for select to authenticated
  using (scope_level = 'wholesaler' and wholesaler_id = private.persona_wholesaler());

-- pattern_signals: visible where both the pattern and the signal are visible.
create policy pattern_signals_read on public.pattern_signals for select to authenticated
  using (
    exists (select 1 from public.patterns p where p.id = pattern_id)
    and exists (select 1 from public.signals s where s.id = signal_id)
  );

-- action library and plays: distributor (coaching is a distributor matter).
create policy action_library_distributor on public.action_library for select to authenticated
  using (private.is_distributor());
create policy plays_distributor on public.plays for select to authenticated
  using (private.is_distributor());
create policy play_uses_distributor on public.play_uses for select to authenticated
  using (private.is_distributor());

-- actions: owner all; rep approved ones (for briefings); wholesaler approved ones addressed to it.
create policy actions_owner on public.actions for select to authenticated
  using (private.is_owner());
create policy actions_rep on public.actions for select to authenticated
  using (private.is_distributor() and status = 'approved');
create policy actions_wholesaler on public.actions for select to authenticated
  using (status = 'approved' and wholesaler_id = private.persona_wholesaler());

-- standing rules: the owner sets them and sees them.
create policy standing_rule_owner on public.standing_rule for select to authenticated
  using (private.is_owner());

-- labels: only your own taps. The P1 export runs on the server.
create policy labels_own on public.labels for select to authenticated
  using (who = private.persona_id());

-- traces: the owner (cost, speed). No persona data is in a trace.
create policy traces_owner on public.traces for select to authenticated
  using (private.is_owner());

-- ------------------------------------------------- brand totals (floor) --
-- Security definer: they read across walls but return only territory totals,
-- only for a Live plan, only on a gap of the plan, and only when the total
-- covers >= private.brand_floor() distinct outlets. No outlet or wholesaler
-- name, id or count of wholesalers is ever returned.
-- Callable by the brand and the distributor; a wholesaler is refused,
-- because a territory total would reveal the other wholesaler (B4).

create function private.assert_brand_or_distributor() returns void
language plpgsql stable set search_path = '' as $$
begin
  if not (private.is_brand() or private.is_distributor()) then
    raise exception 'territory totals are not available to this tier'
      using errcode = 'insufficient_privilege';
  end if;
end $$;
revoke all on function private.assert_brand_or_distributor() from public;
grant execute on function private.assert_brand_or_distributor() to authenticated, service_role;

-- Confirmed, filed signals on a gap of the Live plan, as distinct-outlet totals.
create function public.brand_signal_totals(
  p_topic text default null,
  p_spec  text default null,
  p_since timestamptz default null
)
returns table (region_label text, segment text, topic text, spec text, outlet_count integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_brand_or_distributor();
  return query
    select p.region_label, t.segment, s.topic, max(s.spec),
           count(distinct s.outlet_id)::integer
    from public.signals s
    join public.plans p on p.territory_id = s.territory_id and p.status = 'live'
    join public.territories t on t.id = s.territory_id
    where s.status = 'confirmed'
      and s.outlet_id is not null
      and cardinality(s.gaps) > 0
      and s.topic is not null
      and (p_topic is null or s.topic = p_topic)
      and (p_spec is null or s.spec = p_spec)
      and s.heard_at >= coalesce(p_since, now() - interval '4 weeks')
    group by p.region_label, t.segment, s.topic
    having count(distinct s.outlet_id) >= private.brand_floor();
end $$;

-- Territory-level patterns that went up (on a gap, Live plan, above the floor).
create function public.brand_pattern_totals()
returns table (region_label text, segment text, topic text, gap public.gap_type,
               outlet_count integer, action_approved boolean, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_brand_or_distributor();
  return query
    select p.region_label, t.segment, pa.topic, pa.gap, pa.outlet_count,
           exists (select 1 from public.actions a
                   where a.pattern_id = pa.id and a.status = 'approved'),
           pa.updated_at
    from public.patterns pa
    join public.plans p on p.id = pa.plan_id and p.status = 'live'
    join public.territories t on t.id = pa.territory_id
    where pa.scope_level = 'territory'
      and pa.gap is not null
      and pa.status = 'open'
      and pa.outlet_count >= private.brand_floor();
end $$;

-- Approved actions, described by their library entry only (no free text that
-- could name an outlet), for patterns above the floor.
create function public.brand_action_totals()
returns table (region_label text, segment text, gap public.gap_type,
               action_kind text, approved_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_brand_or_distributor();
  return query
    select p.region_label, t.segment, a.gap, coalesce(al.name, 'distributor action'), a.decided_at
    from public.actions a
    join public.plans p on p.id = a.plan_id and p.status = 'live'
    join public.territories t on t.id = p.territory_id
    left join public.action_library al on al.id = a.library_id
    join public.patterns pa on pa.id = a.pattern_id
    where a.status = 'approved'
      and pa.scope_level = 'territory'
      and pa.outlet_count >= private.brand_floor();
end $$;

revoke all on function public.brand_signal_totals(text, text, timestamptz) from public, anon;
revoke all on function public.brand_pattern_totals() from public, anon;
revoke all on function public.brand_action_totals() from public, anon;
grant execute on function public.brand_signal_totals(text, text, timestamptz) to authenticated, service_role;
grant execute on function public.brand_pattern_totals() to authenticated, service_role;
grant execute on function public.brand_action_totals() to authenticated, service_role;
