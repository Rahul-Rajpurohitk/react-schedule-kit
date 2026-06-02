"""Calendar feature taxonomy — maps EventBus event_types into a 3-level
hierarchy (domain → feature → outcome) so the calendar can show how each
piece of the system performed across a month, with deep links back into
the screen that drove each event.

Tree structure:

  Scraping (domain)
    ├─ Master Jobs (feature)        → company.scrape_completed, job.discovered (non-LinkedIn)
    ├─ LinkedIn Jobs (feature)      → linkedin.job_discovered, sweep.completed
    └─ Posts (feature)              → linkedin.post_discovered, post.scored

  Scoring (domain)
    ├─ Job Scoring                  → scoring.batch_completed
    ├─ Hard Gates                   → job.hard_gated
    └─ Re-scoring                   → scoring.profile_recomputed

  Applier (domain)
    ├─ Submitted                    → application.submitted, applier.auto_approved
    ├─ Flagged                      → application.flagged
    ├─ Manual Approved              → application.approved_from_review
    ├─ Failed                       → application.failed
    └─ CAPTCHA / Auth               → applier.captcha_hit, applier.login_required

  Outreach (domain)
    ├─ Sent                         → outreach.send_completed
    ├─ Replies                      → outreach.reply_received
    ├─ Engagement                   → outreach.opened, outreach.clicked
    └─ Drafts                       → outreach.draft_created

  Network (domain)
    ├─ Contact Discovery            → contact.discovery_completed, contact.scan_completed
    └─ Enrichment                   → contact.enriched

  Pipeline (domain)
    ├─ Cycle Runs                   → cycle.completed
    ├─ Batch Completion             → batch.completed
    └─ Sweep                        → sweep.completed

  System (domain)
    ├─ Errors                       → system.error, application.failed (severity)
    └─ Anomalies                    → system.waf_detected, system.rate_limited

Each leaf links to its primary screen so calendar events deep-link into
the correct dashboard view.
"""
from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Feature:
    """One feature lane on the calendar."""
    code: str                # e.g. "scraping.master_jobs"
    domain: str              # e.g. "scraping"
    label: str               # e.g. "Master Jobs"
    icon: str                # lucide-react icon name
    color: str               # tailwind color base — emerald, sky, violet, etc.
    weight: int              # default point weight for events in this feature
    deep_link: str           # frontend route this feature surfaces in
    event_patterns: tuple[str, ...]  # event_type prefixes/exact matches that map here
    description: str = ""    # surface in tooltip


@dataclass(frozen=True)
class Domain:
    code: str
    label: str
    icon: str
    accent: str              # tailwind color base for the domain
    description: str


# ── Domains ───────────────────────────────────────────────────────────

DOMAINS: tuple[Domain, ...] = (
    Domain("scraping", "Scraping", "Compass", "blue",
           "Job + post discovery across all sources"),
    Domain("scoring", "Scoring", "Target", "violet",
           "Relevance scoring, hard gates, re-runs"),
    Domain("applier", "Applier", "Send", "emerald",
           "ATS form filling — submissions, flags, failures"),
    Domain("outreach", "Outreach", "Mail", "amber",
           "Recruiter emails — sends, opens, replies"),
    Domain("network", "Network", "Users", "cyan",
           "Contact discovery + enrichment"),
    Domain("pipeline", "Pipeline", "Workflow", "indigo",
           "Cycle orchestration, batches, sweeps"),
    Domain("profile", "Profile", "User", "pink",
           "Resume + profile updates that power scoring"),
    Domain("system", "System", "Settings", "rose",
           "Errors, anti-bot, rate limits"),
)


# ── Features ──────────────────────────────────────────────────────────

FEATURES: tuple[Feature, ...] = (
    # Scraping
    Feature("scraping.master_jobs", "scraping", "Master Jobs", "Briefcase", "blue", 1,
            "/jobs", ("company.scrape_completed", "job.discovered"),
            "Generic ATS scrapes — Greenhouse, Lever, Ashby, Workday, etc."),
    Feature("scraping.linkedin_jobs", "scraping", "LinkedIn Jobs", "Linkedin", "sky", 1,
            "/jobs?source=linkedin",
            ("linkedin.job_discovered", "linkedin.role_completed"),
            "LinkedIn-sourced job discovery"),
    Feature("scraping.posts", "scraping", "Hiring Posts", "MessageSquare", "indigo", 1,
            "/posts", ("linkedin.post_discovered", "post.scraped", "post.discovered"),
            "LinkedIn hiring posts (recruiter announcements)"),

    # Scoring
    Feature("scoring.jobs", "scoring", "Job Scoring", "Target", "violet", 1,
            "/pipeline/scorer",
            ("scoring.batch_completed", "job.scored", "scoring.profile_recomputed"),
            "5-dimension job relevance scoring"),
    Feature("scoring.hard_gates", "scoring", "Hard Gates", "ShieldCheck", "purple", 2,
            "/pipeline/scorer", ("job.hard_gated", "scoring.gate_failed"),
            "Hard requirements failed (location, salary, work auth)"),
    Feature("scoring.posts", "scoring", "Post Quality", "Sparkles", "fuchsia", 1,
            "/posts", ("post.scored",),
            "Post lead-quality scoring"),

    # Applier
    Feature("applier.submitted", "applier", "Submitted", "Send", "emerald", 10,
            "/applications?status=submitted",
            ("application.submitted", "applier.auto_approved"),
            "Applications successfully submitted to ATS"),
    Feature("applier.flagged", "applier", "Flagged for Review", "Flag", "amber", 5,
            "/jobs?queue=review_queue", ("application.flagged",),
            "Routed to review queue for human approval"),
    Feature("applier.approved", "applier", "Manually Approved", "CheckCircle2", "lime", 6,
            "/applications", ("application.approved_from_review", "approved_from_review"),
            "User-approved review-queue items routed to applier worker"),
    Feature("applier.failed", "applier", "Failed", "XCircle", "rose", 2,
            "/applications?status=failed", ("application.failed",),
            "Application attempts that errored mid-flow"),
    Feature("applier.blocked", "applier", "Blocked", "ShieldAlert", "red", 3,
            "/pipeline/applier",
            ("applier.captcha_hit", "applier.login_required", "applier.waf_detected"),
            "CAPTCHA, login, or anti-bot challenge"),

    # Outreach
    Feature("outreach.sent", "outreach", "Sent", "Send", "amber", 2,
            "/outreach", ("outreach.send_completed", "outreach.sent"),
            "Recruiter outreach emails sent"),
    Feature("outreach.replies", "outreach", "Replies", "MessageCircle", "orange", 8,
            "/outreach?tab=replies", ("outreach.reply_received",),
            "Recruiter responses received"),
    Feature("outreach.engagement", "outreach", "Engagement", "TrendingUp", "yellow", 1,
            "/outreach", ("outreach.opened", "outreach.clicked"),
            "Email opens + clicks"),
    Feature("outreach.drafts", "outreach", "Drafts", "PenTool", "stone", 1,
            "/outreach/review", ("outreach.draft_created", "outreach.draft_pending"),
            "Drafts pending review"),
    Feature("outreach.failed", "outreach", "Send Failures", "AlertCircle", "red", 2,
            "/outreach", ("outreach.send_failed",),
            "Outreach email batches that failed to send"),

    # Network
    Feature("network.discovery", "network", "Contact Discovery", "Search", "cyan", 2,
            "/contacts", ("contact.discovery_completed", "contact.scan_completed"),
            "Contact discovery scans (LinkedIn / scraping)"),
    Feature("network.enrichment", "network", "Enrichment", "UserPlus", "teal", 3,
            "/contacts", ("contact.enriched",),
            "Contact details enriched (email, role, warmth)"),

    # Pipeline
    Feature("pipeline.cycles", "pipeline", "Cycle Runs", "RefreshCw", "indigo", 3,
            "/pipeline", ("cycle.completed",),
            "Full pipeline cycles (scrape → score → apply)"),
    Feature("pipeline.batches", "pipeline", "Batch Completion", "Layers", "blue", 2,
            "/jobs", ("batch.completed",),
            "Individual scrape/apply batches finishing"),
    Feature("pipeline.sweep", "pipeline", "Sweep", "Radar", "violet", 2,
            "/pipeline/scraper", ("sweep.completed",),
            "LinkedIn company-sweep runs"),

    # Profile / Resume
    Feature("profile.resume", "profile", "Resume Updates", "FileText", "pink", 3,
            "/resume", ("resume.uploaded",),
            "Uploaded, parsed, or switched default resume"),

    # System
    Feature("system.errors", "system", "Errors", "AlertTriangle", "rose", 1,
            "/pipeline", ("system.error", "pipeline.error"),
            "Operational errors (transient + fatal)"),
    Feature("system.anomalies", "system", "Anomalies", "Activity", "red", 2,
            "/pipeline", ("system.waf_detected", "system.rate_limited", "system.anomaly"),
            "WAF blocks, rate limits, scraper health alerts"),
)


# ── Lookup tables ─────────────────────────────────────────────────────

DOMAINS_BY_CODE: dict[str, Domain] = {d.code: d for d in DOMAINS}
FEATURES_BY_CODE: dict[str, Feature] = {f.code: f for f in FEATURES}

# Pre-build pattern → feature map for fast resolution
_PATTERN_INDEX: list[tuple[re.Pattern, Feature]] = []
for feat in FEATURES:
    for pattern in feat.event_patterns:
        # Convert "company.scrape_completed" → exact match,
        # "linkedin.*" → prefix match
        if pattern.endswith(".*"):
            rx = re.compile(rf"^{re.escape(pattern[:-2])}\.")
        else:
            rx = re.compile(rf"^{re.escape(pattern)}(\.|$)")
        _PATTERN_INDEX.append((rx, feat))


def feature_for(event_type: str | None, event_category: str | None = None) -> Feature | None:
    """Return the Feature that owns *event_type*, or None when unmapped.

    Falls back to a category match when event_type doesn't match any pattern,
    so legacy rows still get bucketed sensibly.
    """
    if not event_type:
        return None
    for rx, feat in _PATTERN_INDEX:
        if rx.match(event_type):
            return feat
    # Category fallback — pick the first feature in that domain
    if event_category:
        for f in FEATURES:
            if f.domain == event_category:
                return f
    return None


def weight_for(event_type: str | None, event_category: str | None = None) -> int:
    """Point weight for an event — uses feature weight, falls back to 1."""
    f = feature_for(event_type, event_category)
    return f.weight if f else 1


# ── JSON helpers (for API responses) ──────────────────────────────────

def domain_to_dict(d: Domain) -> dict:
    return {
        "code": d.code, "label": d.label, "icon": d.icon,
        "accent": d.accent, "description": d.description,
    }


def feature_to_dict(f: Feature) -> dict:
    return {
        "code": f.code, "domain": f.domain, "label": f.label,
        "icon": f.icon, "color": f.color, "weight": f.weight,
        "deep_link": f.deep_link, "description": f.description,
    }
