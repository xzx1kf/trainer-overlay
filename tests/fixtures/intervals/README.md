# intervals.icu recorded replies

Real replies from `GET /api/v1/athlete/0/events?category=WORKOUT&resolve=true`, recorded 2026-12-16 for #48. Athlete ids, external ids and uids are replaced; everything else is as sent.

- `events-week-resolved.json`: one week's planned workouts (rides, runs, swims). Fixed watts (`w`), `%ftp`, ramps, a power zone and repeats, each with the `_power` intervals.icu resolved.
- `events-hr-targets-resolved.json`: a test ride with heart-rate steps as `%lthr`, `hr_zone` and `%hr` (of max), each with the resolved `_hr` in bpm.

Why `workout_doc` and not `.zwo`: with `ext=zwo` (or `/download.zwo`) intervals.icu writes heart-rate steps as `<SteadyState Duration="300"/>`, with no target at all. Fixed watts become fractions of `<ftpOverride>`.
