-- VX-02 seed: the fake data set of test brief §3. FAKE DATA ONLY.
-- Every name, figure and quote here is invented for the demo.
-- Market figures are chosen so lib/model (VX-04) gives the plan's 20/30/50 split:
--   uncaptured volume 920,000 L = unreached 184,000 (20%) + competitor-held 276,000 (30%)
--   + unservable spec 460,000 (50%); target 18% of 1,000,000 L vs 8% captured.

begin;

-- ------------------------------------------------------------ territory --
insert into public.territories (id, name, country, segment, channel) values
  ('ch-pcmo-iw', 'Switzerland × PCMO via independent workshops', 'CH', 'PCMO', 'independent workshops');

-- ----------------------------------------------------------- wholesalers --
insert into public.wholesalers (id, name, territory_id, has_slack_user) values
  ('autoteile-mitte', 'AutoTeile Mitte AG', 'ch-pcmo-iw', true),
  ('grossist-ost',    'Grossist Ost AG',    'ch-pcmo-iw', false);

-- -------------------------------------------------------------- personas --
insert into public.personas (id, display_name, tier, role, wholesaler_id, territory_id, scope_label, is_fixture) values
  ('marco',   'Marco',    'distributor', 'rep',             null,              'ch-pcmo-iw', 'Zug & Luzern',       false),
  ('nicolas', 'Nicolas',  'distributor', 'owner',           null,              'ch-pcmo-iw', 'Switzerland × PCMO', false),
  ('sandra',  'Sandra',   'wholesaler',  'account_manager', 'autoteile-mitte', 'ch-pcmo-iw', 'AutoTeile Mitte AG', false),
  ('brand_x', 'Brand X',  'brand',       'brand_manager',   null,              null,         'OEM range',          false),
  -- Grossist Ost has no Slack user; its account manager's notes are fixtures.
  ('grossist_ost_am', 'Grossist Ost account manager (fixture)', 'wholesaler', 'account_manager',
     'grossist-ost', 'ch-pcmo-iw', 'Grossist Ost AG', true);

-- --------------------------------------------------------------- outlets --
insert into public.outlets (id, name, town, wholesaler_id, territory_id) values
  ('garage-mueller',     'Garage Müller',     'Zug',        'autoteile-mitte', 'ch-pcmo-iw'),
  ('auto-keller',        'Auto Keller',       'Luzern',     'autoteile-mitte', 'ch-pcmo-iw'),
  ('garage-rossi',       'Garage Rossi',      'Baar',       'autoteile-mitte', 'ch-pcmo-iw'),
  ('carrosserie-huber',  'Carrosserie Huber', 'Cham',       'autoteile-mitte', 'ch-pcmo-iw'),
  ('auto-meier',         'Auto Meier',        'Zug',        'autoteile-mitte', 'ch-pcmo-iw'),
  ('garage-bianchi',     'Garage Bianchi',    'Luzern',     'autoteile-mitte', 'ch-pcmo-iw'),
  ('garage-frei',        'Garage Frei',       'Sursee',     'grossist-ost',    'ch-pcmo-iw'),
  ('auto-brunner',       'Auto Brunner',      'Emmen',      'grossist-ost',    'ch-pcmo-iw'),
  ('garage-weber',       'Garage Weber',      'Kriens',     'grossist-ost',    'ch-pcmo-iw'),
  ('garage-steiner',     'Garage Steiner',    'Horw',       'grossist-ost',    'ch-pcmo-iw'),
  ('auto-huber',         'Auto Huber',        'Rotkreuz',   'grossist-ost',    'ch-pcmo-iw'),
  ('garage-kaelin',      'Garage Kälin',      'Einsiedeln', 'grossist-ost',    'ch-pcmo-iw');

-- ----------------------------------------------------------- competitors --
insert into public.competitors (id, name) values
  ('castrol', 'Castrol'),
  ('total',   'Total');

-- ---------------------------------------------------------- market facts --
insert into public.market_facts (id, territory_id, key, label, value, unit, wholesaler_id, competitor_id, source_label, as_of) values
  ('mf-doors',        'ch-pcmo-iw', 'workshop_doors',            'Independent workshops in the territory',          400,     'doors',  null, null, 'Seed (invented): demo workshop count', '2026-11-01'),
  ('mf-offtake',      'ch-pcmo-iw', 'offtake_per_door_l',        'Average PCMO offtake per workshop per year',      2500,    'L/yr',   null, null, 'Seed (invented): demo offtake per door', '2026-11-01'),
  ('mf-market',       'ch-pcmo-iw', 'market_volume_l',           'PCMO volume via independent workshops',           1000000, 'L/yr',   null, null, 'Seed (invented): doors × offtake', '2026-11-01'),
  ('mf-captured',     'ch-pcmo-iw', 'captured_volume_l',         'Our current volume in the territory',             80000,   'L/yr',   null, null, 'Seed (invented): demo distributor sales', '2026-11-01'),
  ('mf-unreached',    'ch-pcmo-iw', 'unreached_volume_l',        'Volume at workshops we do not reach',             184000,  'L/yr',   null, null, 'Seed (invented): doors without our point of sale', '2026-11-01'),
  ('mf-competitor',   'ch-pcmo-iw', 'competitor_held_volume_l',  'Volume at reached workshops held by a competitor', 276000, 'L/yr',   null, null, 'Seed (invented): reached doors buying a competitor', '2026-11-01'),
  ('mf-unservable',   'ch-pcmo-iw', 'unservable_spec_volume_l',  'Volume needing a spec we cannot serve (0W-20 hybrid approval)', 460000, 'L/yr', null, null, 'Seed (invented): spec filter', '2026-11-01'),
  ('mf-held-atm',     'ch-pcmo-iw', 'doors_held_share',          'Share of workshops supplied by AutoTeile Mitte AG', 0.55,  'share',  'autoteile-mitte', null, 'Seed (invented): demo wholesaler coverage', '2026-11-01'),
  ('mf-held-go',      'ch-pcmo-iw', 'doors_held_share',          'Share of workshops supplied by Grossist Ost AG',     0.45,  'share',  'grossist-ost',    null, 'Seed (invented): demo wholesaler coverage', '2026-11-01'),
  ('mf-castrol',      'ch-pcmo-iw', 'competitor_volume_share',   'Castrol share of territory volume',               0.34,    'share',  null, 'castrol', 'Seed (invented): demo competitor share', '2026-11-01'),
  ('mf-total',        'ch-pcmo-iw', 'competitor_volume_share',   'Total share of territory volume',                 0.21,    'share',  null, 'total',   'Seed (invented): demo competitor share', '2026-11-01');

-- --------------------------------------------------------- brand-only fact --
insert into public.brand_only_facts (id, key, label, value, unit, value_text, source_label) values
  ('bf-net-price', 'net_price_to_distributor', 'Brand X net price to the distributor',
   12.34, 'CHF/L', 'FAKE demo value: invented, not a real price', 'Seed (invented): brand-only fact');

-- ------------------------------------------------------------------ plan --
-- Starts Open; the planner (VX-11) fills summary/priorities, the owner approves → Live.
insert into public.plans (id, territory_id, name, status, region_label, target_capture,
                          gap_split_coverage, gap_split_share, gap_split_spec, gap_split_source) values
  ('plan-ch-pcmo', 'ch-pcmo-iw', 'Territory Plan: Switzerland × PCMO via independent workshops',
   'open', 'central Switzerland', 0.18, 0.20, 0.30, 0.50,
   'code: lib/model gap split on seeded market facts (VX-04)');

-- --------------------------------------------------------- action library --
insert into public.action_library (id, name, components, gap, evidence_tier, leading_indicator, outcome_metric) values
  ('AL-01', 'Interim approved product + wholesaler listing + rep talk track',
   array['interim approved product', 'wholesaler listing', 'rep talk track'],
   'spec', 'generic',
   'weekly 0W-20 requests', 'outlets carrying the line vs control');

-- ----------------------------------------------------------------- plays --
insert into public.plays (id, title, gap, trigger, talk_track, evidence_tier, record_uses, record_kept) values
  ('P-01', 'Hybrid 0W-20: approval first', 'spec',
   'outlet asks for 0W-20 for hybrids',
   'Lead with the OEM approval, then the interim product and where to get it.',
   'generic', 0, 0),
  ('P-02', 'Rebate objection: cost per service, not price per litre', 'share',
   'outlet cites a competitor''s rebate',
   'Compare cost per oil service including labour and returns.',
   'theirs', 3, 2),
  ('P-03', 'Late delivery: name the wholesaler slot', 'coverage',
   'outlet complains about late delivery',
   'Give the fixed delivery day of the wholesaler, offer a buffer stock.',
   'generic', 0, 0);

-- -------------------------------------------- confirmed Grossist Ost signals --
-- Fixtures from Grossist Ost's account manager, already confirmed, dated this week
-- (never earlier than this Monday, never in the future).
insert into public.signals (territory_id, plan_id, outlet_id, reported_by, source, status, topic, spec,
                            competitor_id, signal_types, gaps, summary, original_quote, language,
                            confidence, heard_at, confirmed_at, journey_id) values
  ('ch-pcmo-iw', 'plan-ch-pcmo', 'garage-frei',    'grossist_ost_am', 'fixture', 'confirmed', '0w20-hybrid', '0W-20', null,
   array['request'], array['spec']::public.gap_type[],
   'Garage Frei, Sursee: wants 0W-20 for hybrids.',
   'Frei in Sursee keeps asking for a 0W-20 for their hybrid customers.', 'en', 0.95,
   greatest(date_trunc('week', now()), now() - interval '5 hours'), greatest(date_trunc('week', now()), now() - interval '5 hours'), 'seed-go-1'),
  ('ch-pcmo-iw', 'plan-ch-pcmo', 'auto-brunner',   'grossist_ost_am', 'fixture', 'confirmed', '0w20-hybrid', '0W-20', null,
   array['request'], array['spec']::public.gap_type[],
   'Auto Brunner, Emmen: wants 0W-20 for hybrids.',
   'Brunner in Emmen asked whether we have 0W-20 for hybrids yet.', 'en', 0.95,
   greatest(date_trunc('week', now()), now() - interval '4 hours'), greatest(date_trunc('week', now()), now() - interval '4 hours'), 'seed-go-2'),
  ('ch-pcmo-iw', 'plan-ch-pcmo', 'garage-weber',   'grossist_ost_am', 'fixture', 'confirmed', '0w20-hybrid', '0W-20', null,
   array['request'], array['spec']::public.gap_type[],
   'Garage Weber, Kriens: wants 0W-20 for hybrids.',
   'Weber in Kriens needs 0W-20 for the hybrids they service.', 'en', 0.95,
   greatest(date_trunc('week', now()), now() - interval '3 hours'), greatest(date_trunc('week', now()), now() - interval '3 hours'), 'seed-go-3'),
  ('ch-pcmo-iw', 'plan-ch-pcmo', 'garage-steiner', 'grossist_ost_am', 'fixture', 'confirmed', '0w20-hybrid', '0W-20', null,
   array['request'], array['spec']::public.gap_type[],
   'Garage Steiner, Horw: wants 0W-20 for hybrids.',
   'Steiner in Horw is asking for 0W-20 hybrid oil.', 'en', 0.95,
   greatest(date_trunc('week', now()), now() - interval '2 hours'), greatest(date_trunc('week', now()), now() - interval '2 hours'), 'seed-go-4'),
  ('ch-pcmo-iw', 'plan-ch-pcmo', 'auto-huber',     'grossist_ost_am', 'fixture', 'confirmed', '0w20-hybrid', '0W-20', null,
   array['request'], array['spec']::public.gap_type[],
   'Auto Huber, Rotkreuz: wants 0W-20 for hybrids.',
   'Huber in Rotkreuz wants 0W-20 for hybrids, more of them every month.', 'en', 0.95,
   greatest(date_trunc('week', now()), now() - interval '1 hour'), greatest(date_trunc('week', now()), now() - interval '1 hour'), 'seed-go-5'),
  ('ch-pcmo-iw', 'plan-ch-pcmo', 'garage-kaelin',  'grossist_ost_am', 'fixture', 'confirmed', 'total-promotion', null, 'total',
   array['competitor_move'], array['share']::public.gap_type[],
   'Garage Kälin, Einsiedeln: mentions a Total promotion.',
   'Kälin in Einsiedeln mentioned Total is running a promotion this month.', 'en', 0.9,
   greatest(date_trunc('week', now()), now() - interval '30 minutes'), greatest(date_trunc('week', now()), now() - interval '30 minutes'), 'seed-go-6');

-- standing_rule, patterns, actions, play_uses, labels and traces start empty.

commit;
