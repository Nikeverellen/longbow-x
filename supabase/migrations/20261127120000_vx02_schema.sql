-- VX-02: Longbow X schema (tables only; walls are in the next migration).
--
-- Conventions
--   * Reference data (territory, personas, wholesalers, outlets, competitors,
--     action library, plays) uses readable text IDs ('garage-mueller', 'P-01'),
--     so seed, tests and agents can name rows without lookups.
--   * Event data (signals, patterns, actions, labels, traces, standing rules)
--     uses uuid IDs.
--   * journey_id is text everywhere: the router (VX-03) mints it; we do not
--     constrain its format.
--   * Every number on the plan is computed in code (lib/model). Columns that
--     hold such a number say so in their comment and carry a *_source column
--     where it matters (product rule 1).
--   * All writes come from the server (Supabase service_role). Persona sessions
--     only read, inside the row-level security walls of the next migration.

-- ---------------------------------------------------------------- types --

create type public.tier as enum ('brand', 'distributor', 'wholesaler');
create type public.persona_role as enum ('rep', 'owner', 'account_manager', 'brand_manager');
create type public.gap_type as enum ('coverage', 'share', 'spec');
create type public.plan_status as enum ('open', 'live');
create type public.signal_status as enum ('pending', 'confirmed', 'listed', 'discarded');
create type public.pattern_scope as enum ('wholesaler', 'territory');
create type public.action_status as enum ('proposed', 'approved', 'rejected', 'changed');
create type public.evidence_tier as enum ('generic', 'theirs');
create type public.rule_scope as enum ('account', 'outlet', 'tier');
create type public.rule_effect as enum ('hold_until_approved');
create type public.rule_status as enum ('pending', 'active', 'removed');

-- ------------------------------------------------------------ territory --

create table public.territories (
  id          text primary key,
  name        text not null,              -- 'Switzerland × PCMO via independent workshops'
  country     text not null,
  segment     text not null,
  channel     text not null,
  created_at  timestamptz not null default now()
);

-- -------------------------------------------------------------- people --

create table public.wholesalers (
  id            text primary key,
  name          text not null unique,
  territory_id  text not null references public.territories(id),
  has_slack_user boolean not null default false,  -- Grossist Ost: fixtures only
  created_at    timestamptz not null default now()
);

-- The four demo personas plus fixture authors (no Slack user).
-- The JWT carries only the persona id; tier, role and wholesaler come from here.
create table public.personas (
  id             text primary key,          -- 'marco', 'sandra', 'nicolas', 'brand_x'
  display_name   text not null,
  tier           public.tier not null,
  role           public.persona_role not null,
  wholesaler_id  text references public.wholesalers(id),
  territory_id   text references public.territories(id),
  scope_label    text,                      -- 'Zug & Luzern', 'OEM range' …
  is_fixture     boolean not null default false,
  created_at     timestamptz not null default now(),
  constraint personas_wholesaler_tier check (
    (tier = 'wholesaler') = (wholesaler_id is not null)
  ),
  constraint personas_role_tier check (
    (tier = 'distributor' and role in ('rep', 'owner')) or
    (tier = 'wholesaler'  and role = 'account_manager') or
    (tier = 'brand'       and role = 'brand_manager')
  )
);

create table public.outlets (
  id            text primary key,           -- 'garage-mueller'
  name          text not null,              -- 'Garage Müller'
  town          text not null,              -- 'Zug'
  wholesaler_id text not null references public.wholesalers(id),
  territory_id  text not null references public.territories(id),
  created_at    timestamptz not null default now(),
  unique (name, town)
);
create index outlets_wholesaler_idx on public.outlets (wholesaler_id);

create table public.competitors (
  id          text primary key,             -- 'castrol', 'total'
  name        text not null unique,
  created_at  timestamptz not null default now()
);

-- ------------------------------------------------------------- market --

-- Seeded market facts. Every fact carries the label of where it came from.
create table public.market_facts (
  id            text primary key,
  territory_id  text not null references public.territories(id),
  key           text not null,              -- 'market_volume_l', 'captured_volume_l' …
  label         text not null,              -- human wording for the screen
  value         numeric,
  unit          text,
  value_text    text,
  wholesaler_id text references public.wholesalers(id),  -- 'who holds which outlets'
  competitor_id text references public.competitors(id),
  source_label  text not null,              -- shown next to the number on screen
  source_kind   text not null default 'seed' check (source_kind in ('seed', 'code', 'target')),
  as_of         date not null,
  created_at    timestamptz not null default now(),
  constraint market_facts_has_value check (value is not null or value_text is not null),
  unique (territory_id, key, wholesaler_id, competitor_id)
);

-- Facts only the brand may read (B1). Not joined to anything else.
create table public.brand_only_facts (
  id            text primary key,
  key           text not null unique,
  label         text not null,
  value         numeric,
  unit          text,
  value_text    text,
  source_label  text not null,
  created_at    timestamptz not null default now()
);

-- --------------------------------------------------------------- plan --

create table public.plans (
  id                  text primary key,
  territory_id        text not null references public.territories(id),
  name                text not null,
  status              public.plan_status not null default 'open',
  region_label        text not null,        -- what the brand sees: 'central Switzerland'
  target_capture      numeric(5,4) not null check (target_capture > 0 and target_capture < 1),
  gap_split_coverage  numeric(5,4) not null check (gap_split_coverage between 0 and 1),
  gap_split_share     numeric(5,4) not null check (gap_split_share between 0 and 1),
  gap_split_spec      numeric(5,4) not null check (gap_split_spec between 0 and 1),
  gap_split_source    text not null default 'code: lib/model gap split',
  numbers             jsonb not null default '{}'::jsonb,  -- full lib/model output, with sources
  summary             text,                 -- planner text, from code numbers only
  priorities          jsonb not null default '[]'::jsonb,
  model               text,
  prompt_version      text,
  journey_id          text,
  approved_by         text references public.personas(id),
  approved_at         timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint plans_gap_split_sums_to_one check (
    abs(gap_split_coverage + gap_split_share + gap_split_spec - 1) < 0.0001
  ),
  constraint plans_live_is_approved check (
    status <> 'live' or (approved_by is not null and approved_at is not null)
  )
);
-- At most one Live plan per territory.
create unique index plans_one_live_per_territory on public.plans (territory_id) where status = 'live';

-- ------------------------------------------------------------ signals --

create table public.signals (
  id                  uuid primary key default gen_random_uuid(),
  territory_id        text not null references public.territories(id),
  plan_id             text references public.plans(id),  -- the plan whose gap it sits on
  outlet_id           text references public.outlets(id),  -- null when listed, not filed
  reported_by         text not null references public.personas(id),
  source              text not null check (source in ('voice', 'text', 'fixture')),
  status              public.signal_status not null default 'pending',
  topic               text,                 -- normalised "same thing" key: '0w20-hybrid'
  spec                text,                 -- '0W-20'
  product             text,
  competitor_id       text references public.competitors(id),
  signal_types        text[] not null default '{}',  -- request, complaint, competitor_move, price …
  gaps                public.gap_type[] not null default '{}',  -- empty = heard, not in the plan
  summary             text,                 -- English summary shown for Confirm / Correct
  original_quote      text not null,        -- words as spoken or typed
  transcript          text,
  language            text not null default 'en',
  confidence          numeric(4,3) check (confidence between 0 and 1),
  suggested_outlet_id text references public.outlets(id),  -- for one-tap filing of a listed note
  suggested_gap       public.gap_type,
  heard_at            timestamptz not null default now(),
  confirmed_at        timestamptz,
  journey_id          text,
  model               text,
  prompt_version      text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  -- Rule 5: a listed note is attached to no account and no gap.
  constraint signals_listed_is_unfiled check (
    status <> 'listed' or (outlet_id is null and gaps = '{}')
  ),
  constraint signals_confirmed_has_outlet check (
    status <> 'confirmed' or outlet_id is not null
  ),
  constraint signals_confirmed_at check (
    status <> 'confirmed' or confirmed_at is not null
  )
);
create index signals_outlet_idx on public.signals (outlet_id);
create index signals_topic_idx on public.signals (territory_id, topic, heard_at);
create index signals_reported_by_idx on public.signals (reported_by);

-- ----------------------------------------------------------- patterns --

-- A pattern is counted in code (lib/model): >= 3 distinct outlets, 4 weeks.
-- One row per level it is grouped at: one per wholesaler, one for the territory.
create table public.patterns (
  id             uuid primary key default gen_random_uuid(),
  plan_id        text references public.plans(id),
  territory_id   text not null references public.territories(id),
  scope_level    public.pattern_scope not null,
  wholesaler_id  text references public.wholesalers(id),
  topic          text not null,
  gap            public.gap_type,           -- null = heard, not in the plan
  outlet_count   integer not null check (outlet_count >= 0),  -- code count, distinct outlets
  count_source   text not null default 'code: lib/model pattern count',
  window_start   timestamptz not null,
  window_end     timestamptz not null,
  status         text not null default 'open' check (status in ('open', 'closed')),
  journey_id     text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint patterns_scope_wholesaler check (
    (scope_level = 'wholesaler') = (wholesaler_id is not null)
  ),
  constraint patterns_window check (window_end > window_start)
);

create table public.pattern_signals (
  pattern_id  uuid not null references public.patterns(id) on delete cascade,
  signal_id   uuid not null references public.signals(id),
  primary key (pattern_id, signal_id)
);

-- Listed or unconfirmed notes never form a pattern until filed (A8).
create function public.pattern_signals_only_filed()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.signals s
    where s.id = new.signal_id and s.status = 'confirmed' and s.outlet_id is not null
  ) then
    raise exception 'only confirmed, filed signals can join a pattern (signal %)', new.signal_id;
  end if;
  return new;
end $$;
create trigger pattern_signals_only_filed
  before insert or update on public.pattern_signals
  for each row execute function public.pattern_signals_only_filed();

-- -------------------------------------------------- action library, plays --

create table public.action_library (
  id                  text primary key,     -- 'AL-01'
  name                text not null,
  components          text[] not null,
  gap                 public.gap_type not null,
  evidence_tier       public.evidence_tier not null,
  leading_indicator   text not null,
  outcome_metric      text not null,
  created_at          timestamptz not null default now()
);

-- Best-practice library. The record is updated in code (A11 c), never by a model.
create table public.plays (
  id              text primary key,         -- 'P-01'
  title           text not null,
  gap             public.gap_type not null,
  trigger         text not null,
  talk_track      text not null,
  evidence_tier   public.evidence_tier not null,
  record_uses     integer not null default 0 check (record_uses >= 0),
  record_kept     integer not null default 0 check (record_kept >= 0),  -- outlet stayed or ordered
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint plays_kept_le_uses check (record_kept <= record_uses)
);

-- One row per "Play used / not used" tap. Deliberately no persona column:
-- rule 8, no per-rep figure in any table the owner or brand can query.
-- Who tapped is in labels, which only the tapper (and the server) can read.
create table public.play_uses (
  id          uuid primary key default gen_random_uuid(),
  play_id     text not null references public.plays(id),
  outlet_id   text references public.outlets(id),
  signal_id   uuid references public.signals(id),
  used        boolean not null,
  outcome     text not null default 'open' check (outcome in ('open', 'kept', 'lost')),
  journey_id  text,
  created_at  timestamptz not null default now()
);

-- ------------------------------------------------------------ actions --

create table public.actions (
  id                  uuid primary key default gen_random_uuid(),
  plan_id             text not null references public.plans(id),
  pattern_id          uuid references public.patterns(id),
  library_id          text references public.action_library(id),
  gap                 public.gap_type not null,
  title               text not null,
  status              public.action_status not null default 'proposed',
  wholesaler_id       text references public.wholesalers(id),  -- set when the action asks this wholesaler for a listing
  owner_persona_id    text references public.personas(id),
  evidence_tier       public.evidence_tier,
  leading_indicator   text,
  baseline            numeric,              -- code: e.g. weekly 0W-20 requests = 8
  baseline_source     text,
  outcome_metric      text,
  decided_by          text references public.personas(id),
  decided_at          timestamptz,
  model               text,
  prompt_version      text,
  journey_id          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint actions_decided check (
    status = 'proposed' or (decided_by is not null and decided_at is not null)
  ),
  constraint actions_approved_has_indicator check (
    status <> 'approved' or (leading_indicator is not null and outcome_metric is not null)
  )
);

-- ------------------------------------------------------ standing rules --

-- Empty at start. Enforced in code before any send (rule 6, VX-14).
create table public.standing_rule (
  id              uuid primary key default gen_random_uuid(),
  scope_kind      public.rule_scope not null,
  outlet_id       text references public.outlets(id),
  wholesaler_id   text references public.wholesalers(id),
  tier            public.tier,
  effect          public.rule_effect not null default 'hold_until_approved',
  status          public.rule_status not null default 'pending',
  original_words  text not null,            -- what the person typed
  understood_as   text,                     -- the echo they confirmed
  set_by          text not null references public.personas(id),
  set_at          timestamptz not null default now(),
  confirmed_at    timestamptz,
  removed_by      text references public.personas(id),
  removed_at      timestamptz,
  removal_words   text,
  journey_id      text,
  constraint standing_rule_scope_target check (
    (scope_kind = 'outlet'  and outlet_id is not null) or
    (scope_kind = 'account' and (outlet_id is not null or wholesaler_id is not null)) or
    (scope_kind = 'tier'    and tier is not null)
  ),
  constraint standing_rule_active_confirmed check (status <> 'active' or confirmed_at is not null),
  constraint standing_rule_removed check (status <> 'removed' or (removed_by is not null and removed_at is not null))
);

-- -------------------------------------------------------------- labels --

-- Every tap is a label (rule 9, test P1). Append-only: rejects are kept.
create table public.labels (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in (
                     'confirm', 'correct', 'gap_correct', 'file', 'approve', 'reject', 'change',
                     'send', 'edit', 'drop', 'play_used', 'play_not_used',
                     'rule_confirm', 'rule_remove')),
  subject_table    text not null,           -- 'signals', 'plans', 'actions', 'standing_rule', 'plays' …
  subject_id       text not null,
  original_output  jsonb not null,          -- what the model or system proposed
  change           jsonb,                   -- what the person changed (null for a plain confirm)
  who              text not null references public.personas(id),
  model            text,
  prompt_version   text,
  plan_id          text references public.plans(id),
  journey_id       text not null,
  created_at       timestamptz not null default now()
);
create index labels_subject_idx on public.labels (subject_table, subject_id);
create index labels_journey_idx on public.labels (journey_id);

create function public.labels_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'labels are append-only (rule 9): % refused', tg_op;
end $$;
create trigger labels_append_only
  before update or delete on public.labels
  for each row execute function public.labels_append_only();

-- -------------------------------------------------------------- traces --

-- One row per model call, written by lib/router (VX-03). No prompt text and no
-- persona id here: journey_id links a trace to the labels and signals.
create table public.traces (
  id              uuid primary key default gen_random_uuid(),
  journey_id      text not null,
  agent           text not null check (agent in ('planner', 'intake', 'structuring', 'routing', 'briefs', 'ask')),
  route           text not null,            -- router route name, e.g. 'small', 'large'
  provider        text,
  model           text not null,
  region          text,                     -- inference region set on the request
  prompt_version  text not null,
  input_tokens    integer check (input_tokens >= 0),
  output_tokens   integer check (output_tokens >= 0),
  cached_tokens   integer check (cached_tokens >= 0),
  audio_seconds   numeric check (audio_seconds >= 0),  -- voice-to-text calls
  cost_usd        numeric(12,6) check (cost_usd >= 0),
  latency_ms      integer check (latency_ms >= 0),
  status          text not null default 'ok' check (status in ('ok', 'error')),
  error           text,
  plan_id         text references public.plans(id),
  idempotency_key text unique,              -- lets a resumed step skip a call it already made (C2)
  metadata        jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);
create index traces_journey_idx on public.traces (journey_id);
create index traces_created_idx on public.traces (created_at);
