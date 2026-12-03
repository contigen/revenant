# Human to-do

Tasks only a person can do, most urgent first. Tick each box when it is done.

Hard deadline: **4 December 2026, 2:00 PM PST (11:00 PM Lagos)**. Target: 3 December 2026.

## Now

- [x] **Push the local commits.** Done on 2026-12-03: the push at `ocr-adapters` task 16 sent `1031b7d..875746e` to `origin/main`.

- [ ] **H2: photograph the corpus page.** The agent run is stopped until these three photos exist.
  1. Print `corpus/page.pdf` on A4 at 100 % scale. Turn off "fit to page" or any other scaling.
  2. Take three photos and save them in `corpus/photos/`:
     - `straight.jpg`: page flat, camera square to it, good light.
     - `skewed.jpg`: page rotated about 10°.
     - `dim.jpg`: dim room light, no flash.
  3. Each file is a JPEG of at most about 3 MB.
  4. Commit them. They are photos of our own page, so they are allowed in the repository.

## Soon

- [ ] **Confirm both Kiro hooks fire in a fresh Kiro session.**
  - `.kiro/hooks/listing-guard.json`: save or create any file (for example one under `docs/`). The hook output should show the listing guard ran and passed.
  - `.kiro/hooks/checksum-oracle.json`: save `packages/dialects/compute-c64-proofreader-2/checksum.ts`. The hook should run the P1, P2 and P3 property tests and pass; P1 skips when `x64sc` or `local/proofreader.bas` is absent.
- [ ] **Add the `KIRO_API_KEY` repository secret** (GitHub: Settings → Secrets and variables → Actions). Without it the advisory `kiro-review` CI job skips. The job runs on pull requests only.
- [ ] **H8: Kiro credits.** Register or claim Kiro credits if the account needs more.

## By 3 December 2026

- [ ] **H3: choose the hackathon category.**
  - Resurrection: Revenant brings dead 1980s type-in listings back to life.
  - Skeleton Crew: one shared engine (`packages/*`) behind two apps, Photo-to-Playable and Typesetter.
- [ ] **H4: record the demo video.** Under 3 minutes, public on YouTube. Show paper → photo → repair → running game, plus the Kiro evidence (specs, hooks, steering, `docs/kiro-log.md`). No third-party trademarks or copyrighted music.
- [ ] **H5: publish a blog post** that mentions Kiroween 2026.
- [ ] **H6: publish a social post** that starts with `#KiroweenHackathon26`.
- [ ] **H7: submit on Devpost.** Include the category, bonuses only where the project truly qualifies, the repository URL, the hosted app URL, the video URL and the write-up.
