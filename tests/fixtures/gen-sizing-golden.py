# Generates tests/fixtures/vx04-sizing-py-golden.json from the full Longbow repo.
# Usage: python3 -I tests/fixtures/gen-sizing-golden.py <path-to-longbow>/server/src > tests/fixtures/vx04-sizing-py-golden.json
import json, sys
sys.path.insert(0, sys.argv[1])
from longbow.sizing import coefficient, demand_model, doors_model, trade_model, spec_filter, decompose_gap, Sizing, Estimate, divergence
out = {}
# seed (supabase/seed/seed.sql, market_facts for ch-pcmo-iw)
doors, offtake, market, captured, unreached, competitor, unservable = 400, 2500, 1_000_000, 80_000, 184_000, 276_000, 460_000
potential = doors_model(doors, offtake)
unreached_share = unreached / (unreached + competitor)
servable_share = (potential - unservable) / potential
addressable = spec_filter(potential, servable_share)
gap = decompose_gap(potential, captured, unreached_share, unservable)
s = Sizing("ch-pcmo-iw","pcmo", Estimate("demand", potential, "L/yr", "doors"), Estimate("demand", potential, "L/yr", "doors"), addressable, captured=captured, gap=gap)
d = divergence([Estimate("demand", potential, "L/yr", "doors"), Estimate("top_down", market, "L/yr", "seed")])
out["seed"] = dict(potential=potential, unreached_share=unreached_share, servable_share=servable_share, addressable=addressable,
  gap=dict(coverage=gap.coverage, share=gap.share, spec=gap.spec, total=gap.total), capture=s.capture,
  divergence_ratio=(d.ratio if d else None))
# extra cases for parity of each function
out["coefficient"] = [list(coefficient(15000, 15000, 4.5)), list(coefficient(12000, 20000, 5.2))]
out["demand_model"] = demand_model(250000, 4.5)
out["doors_model_weighted"] = doors_model(400, 2500, {"small":0.8,"large":2.0}, {"small":0.75,"large":0.25})
out["trade_model"] = trade_model(1.2e6, 3.4e5, 1.1e5)
g2 = decompose_gap(1_000_000, 120_000, 0.25, 300_000)
out["decompose_gap_alt"] = dict(coverage=g2.coverage, share=g2.share, spec=g2.spec)
g3 = decompose_gap(100, 150, 0.5, 0)
out["decompose_gap_overcaptured"] = dict(coverage=g3.coverage, share=g3.share, spec=g3.spec)
dv = divergence([Estimate("demand", 900, "L", "a"), Estimate("trade", 1200, "L", "b"), Estimate("doors" if False else "purchased", 1000, "L", "c")], "drain interval")
out["divergence_three"] = dict(low=dv.low, high=dv.high, ratio=dv.ratio, material=dv.material)
print(json.dumps(out, indent=2))
