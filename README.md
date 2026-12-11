# Game Company Statements

A static, source-backed archive of **official organizational statements**, not individual political profiles. Built with Astro, TypeScript, validated JSON, and GitHub Pages.

The archive contains a small, source-checked initial set. The House House and Yacht Club Games 2026 awards-stage entries are attributed to development-team representatives accepting awards, not presented as separate company press releases or as personal profiles.

## What is collected

The weekly collector discovers articles through official website links and advertised RSS/Atom feeds, and checks company Bluesky accounts directly linked from those sites. It publishes only short English passages matching explicit first-person topic rules or a standalone solidarity slogan, with exact wording, context, attribution evidence, and source URLs. HTML whitespace is normalized for extraction; translations are not generated. It rejects detected negation, third-party reporting, personal opinions, replies, reposts, and embedded quotations. Rules favor precision over recall but do not guarantee accurate interpretation.

Topics distinguish solidarity, humanitarian assistance, ceasefire advocacy, support for Palestinian creators, and BDS-led boycotts. There are no person-level directories, ideology scores, or inferred company beliefs. Personal accounts are not attributed to employers. The event remarks are attributed to development teams accepting awards, and are explicitly labelled as stage remarks rather than adopted company policy.

The December 10, 2026 Game Awards entries were manually checked against official award-organizer video clips and cross-checked with published reporting. They are attributed to development-team representatives accepting awards, not presented as separate company press releases or as personal profiles. Future event/convention recordings are not automatically transcribed or monitored. Curated records are labelled separately and are not invalidated merely because automatic extraction cannot reproduce them.

Official structured `VideoGame` catalog credits are preferred where available; Wikidata provides supplementary developer/publisher credits. Catalogs remain incomplete. Palestinian Voices in Games' supported projects are explicitly labeled as supported projects, not games developed by the network. Game titles are not unique IDs.

## Free-source limits

- X, general video/audio transcription, and arbitrary convention/interview attribution are unsupported, not silently treated as checked. The cited Game Awards clips are a manually verified exception.
- Only supported English passages are processed; long or ambiguous contexts are skipped.
- Wikidata discovery is bounded and cross-checks official website identity. Wikidata itself is editable and not infallible.
- Existing coalition directories, charity bundles, and convention programs are listed in `config/discovery-resources.json`. Charity-bundle participation and coalition membership are not treated as statements by participating studios. The coalition's own statement is attributed only to the coalition.
- No matching structured game-company political-statement repository was found in the initial targeted GitHub search; this is not proof none exists.
- There is no paid search, paid API, runtime LLM, login bypass, or whole-web completeness claim.

## Local commands

Use Node.js 24 or newer:

```sh
npm ci
npm run check
npm test
npm run collect
npm run build
npm run dev
```

`collect` writes validated data locally; it does not push or deploy. Exit code 2 means all monitored websites failed or could not be verified, with explicit coverage records preserved. Other nonzero codes indicate unexpected failures and must block publication.

`config/sources.json` stores official monitoring seeds, not findings. `data/organizations.json` stores cross-checked identities; the site lists a company in the statement archive only when a qualifying statement exists. Website, social, discovery, and catalog failures are visible in source coverage.

## Weekly publication

`.github/workflows/update-and-deploy.yml` runs Sundays at 04:17 UTC and supports manual dispatch. Set `collect` to false to retry deployment of the last persisted data without collecting again. Code pushes also build and deploy.

The workflow checks types and tests, collects, validates, builds, commits data, and deploys the exact build artifact in the same run. A token-generated commit need not trigger another workflow. Workflow concurrency prevents overlapping updates; non-fast-forward pushes fail rather than overwrite changes.

Configure Pages to use **GitHub Actions**. The update job needs repository contents write permission, while only deployment has Pages/OIDC permissions. Checkout does not persist credentials, and the token is exposed only to the commit/push step. Branch and environment rules must permit the approved unattended workflow without general protection bypass.

If all websites fail, validated source-health updates can still deploy without adding findings, and the final reporting job marks the workflow failed. Unexpected collector failures, invalid data, failed builds, or failed pushes block deployment. Previously verified excerpts become visibly unavailable on source errors rather than being erased or labeled retracted.

The site displays the content revision it actually serves and last successful collection separately. GitHub's deployment record identifies the successful deployment. Schedules are best-effort; inactive public repositories may have schedules disabled. Enable GitHub Actions failure notifications for the repository owner. No service promises permanent zero-maintenance operation.

## Limits and network safeguards

Each run permits 100 network requests, six website sources, three linked pages per source, five discovery candidates, and bounded Bluesky pagination. Source queues are persisted and old records are rechecked on a rotation. Free API throttling and blocked robots rules produce visible gaps.

Only credential-free HTTPS URLs are fetched. Redirect hosts are checked, DNS results must be public unicast addresses, connections are pinned to checked addresses, and response size/deadline limits apply. Website robots rules are respected. Remote text is never executed; Astro escapes it during rendering.

## Corrections

Use the correction issue template with a record ID and primary-source evidence. Edited/retracted records are suppressed from the active site and downloadable excerpts; historical Git data may still retain prior records. A deleted or inaccessible source alone does not establish retraction. Do not post private information or allegations about individuals.

## Testing scope

Fixtures use a fictional studio and statements, not real allegations. Tests cover attribution rejection, exact context, topic distinctions, deduplication, source edits/unavailability, game-credit roles, and unsafe network targets. Live source availability is reported separately from fixture correctness.
