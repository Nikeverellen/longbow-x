-- VX-14: messages held by a standing rule (A9). A message that touches an
-- outlet under an active standing rule is stored here instead of being sent;
-- the owner releases it (Send / Edit) or drops it. A send the gate refused
-- outright (a bypass attempt) is kept as 'blocked', so it's logged.
-- Server writes only (service role); the owner can read them.

create table public.held_messages (
  id            uuid primary key default gen_random_uuid(),
  rule_id       uuid not null references public.standing_rule(id),
  outlet_id     text not null references public.outlets(id),
  to_persona    text not null references public.personas(id),
  kind          text not null check (kind in ('briefing', 'offer', 'other')),
  text          text not null,
  blocks        jsonb,
  status        text not null default 'held' check (status in ('held', 'sent', 'edited', 'dropped', 'blocked')),
  final_text    text,
  decided_by    text references public.personas(id),
  decided_at    timestamptz,
  journey_id    text,
  created_at    timestamptz not null default now(),
  constraint held_messages_decided check (status in ('held', 'blocked') or (decided_by is not null and decided_at is not null))
);
create index held_messages_status_idx on public.held_messages (status, created_at);

alter table public.held_messages enable row level security;
revoke all on public.held_messages from anon, authenticated;
grant select on public.held_messages to authenticated;
grant all on public.held_messages to service_role;
create policy held_messages_owner on public.held_messages for select to authenticated
  using (private.is_owner());
