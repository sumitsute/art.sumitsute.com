# Review & Implementation Artifacts Index

## Code Reviews

| Date | Trigger | Agent Report | Human Board | Session Log |
|---|---|---|---|---|
| 2026-05-18 | Uncommitted changes | [agent/2026-05-18_code-review_report.md](agent/2026-05-18_code-review_report.md) | [human/2026-05-18_annotated-review.html](human/2026-05-18_annotated-review.html) | [sessions/2026-05-18_code-review_uncommitted.md](sessions/2026-05-18_code-review_uncommitted.md) |

## Implementation Guides

| Date | Title | File | Description |
|---|---|---|---|
| 2026-12-12 | **Print orders plan (source of truth)** | [print-orders-plan.md](print-orders-plan.md) | Current plan for buy-print: rules, decisions log, open questions, numbered steps with status. Read first. Visual page: [order-design-explained/index.html](order-design-explained/index.html). Supersedes the 2026-05-25 buy-image entries below. |
| 2026-05-25 | Buy Image - Thinnest Slice (superseded by print-orders-plan.md) | [buy-image-thinnest-slice-implementation.md](buy-image-thinnest-slice-implementation.md) | Step-by-step junior-dev guide for the full print purchase flow: DB migration, API routes, Razorpay integration, webhook, and UI in ImageModal. |
| 2026-05-25 | Buy Image - Broader Plan (superseded by print-orders-plan.md) | [buy-image-broader-plan.md](buy-image-broader-plan.md) | Higher-scope implementation plan that includes cancellation, multiple orders, buyer email, fulfillment tracking, webhook backup, and launch readiness. |
| 2026-05-25 | Buy Image - Human Dashboard (superseded by print-orders-plan.md) | [human/buy-image-dashboard.html](human/buy-image-dashboard.html) | Interactive visual dashboard: progress tracker, architecture diagram, task checklists, E2E test matrix, and troubleshooting reference. Saves progress to localStorage. |

## Learnings Logs

| Date | Title | File | Description |
|---|---|---|---|
| 2026-12-10 | Auth Session Learnings | [human/auth-session-learnings.md](human/auth-session-learnings.md) | Observations, mistakes and fixes from the ProtectedAuthWrapper/AuthManager security review: BFF token model, JWT signatures, expiry UX, forged cookies, the `/me` token leak (fixed). Article source material. |
