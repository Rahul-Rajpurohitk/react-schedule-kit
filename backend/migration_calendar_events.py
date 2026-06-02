"""Calendar events — forward-looking schedule (interviews, follow-ups, deadlines).

Why this migration exists:

  The existing /calendar API surface is purely retrospective — it answers
  "what happened in the pipeline this month" via aggregates over the
  activity_events table. There's no place to land FORWARD-looking items
  the user actually plans:

    - Interviews scheduled with a recruiter (date + time + Zoom link)
    - Follow-up reminders ("ping Acme on the 12th")
    - Application deadlines from a job posting
    - Deep-work blocks for resume tailoring / portfolio polish
    - Recruiter intro calls
    - Generic todos tied to the job hunt

  This table is the substrate for that. It backs:

    - Schedule view (Month/Week/Day) on CalendarPage
    - Today's Agenda widget
    - Upcoming events rail (next 7 / 14 / 30 days)
    - iCal export (.ics download for Google / Apple / Outlook)
    - Auto-suggestion engine that proposes follow-ups derived from
      outreach state and lets the user one-click "Schedule it"

Schema design notes:

  - `event_type` is a CHECK-constrained string (NOT sa.Enum, per repo
    convention). Codes: interview, follow_up, deadline, deep_work,
    intro_call, prep, custom. Each has a UI color/icon mapped on the
    frontend.

  - Times are TIMESTAMPTZ. `start_at` is required, `end_at` optional
    (all-day or open-ended events). `all_day` boolean separates
    timed events from full-day blocks.

  - `status` tracks lifecycle: scheduled / completed / cancelled / no_show.

  - Optional FKs to job_id, contact_id, application_id, company_id link
    an event back to the entity it relates to. The detail panel uses
    these to deep-link into the source screen.

  - `recurrence_rule` (RFC 5545 RRULE string) is reserved for v2 — kept
    as nullable text for forward-compat without a follow-up migration.

  - JSONB `meta` carries event-type-specific fields without schema bloat:
    interview → { stage, interviewer_name, video_link }
    follow_up → { suggested_message, channel }
    deadline  → { source }
    deep_work → { tags[] }

  Indexes:
    - (user_id, start_at) — drives every schedule/agenda query (range
      scan over a single user's window).
    - (user_id, status, start_at) — partial for active events on the
      Today widget.
    - (user_id, job_id), (user_id, contact_id) — entity-scoped lookups
      on detail screens (e.g. CompanyDetail "upcoming events for cos").
"""
from alembic import op
import sqlalchemy as sa


revision = "z42_calendar_events"
down_revision = "z41_apollo_discovery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto")
    op.execute(
        """
        CREATE TABLE calendar_events (
            id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id         UUID NOT NULL,
            event_type      VARCHAR(20) NOT NULL,
            title           VARCHAR(300) NOT NULL,
            description     TEXT,
            start_at        TIMESTAMPTZ NOT NULL,
            end_at          TIMESTAMPTZ,
            all_day         BOOLEAN NOT NULL DEFAULT FALSE,
            timezone        VARCHAR(50) NOT NULL DEFAULT 'UTC',
            location        VARCHAR(300),
            video_link      VARCHAR(500),
            status          VARCHAR(20) NOT NULL DEFAULT 'scheduled',
            priority        VARCHAR(10) NOT NULL DEFAULT 'normal',
            color           VARCHAR(20),
            job_id          UUID REFERENCES jobs(id) ON DELETE SET NULL,
            contact_id      UUID REFERENCES contacts(id) ON DELETE SET NULL,
            application_id  UUID REFERENCES applications(id) ON DELETE SET NULL,
            company_id      UUID REFERENCES companies(id) ON DELETE SET NULL,
            reminder_minutes INTEGER,
            recurrence_rule TEXT,
            source          VARCHAR(20) NOT NULL DEFAULT 'manual',
            meta            JSONB NOT NULL DEFAULT '{}'::jsonb,
            completed_at    TIMESTAMPTZ,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

            CONSTRAINT calendar_events_event_type_chk CHECK (
                event_type IN ('interview','follow_up','deadline','deep_work',
                               'intro_call','prep','networking','reminder','custom')
            ),
            CONSTRAINT calendar_events_status_chk CHECK (
                status IN ('scheduled','completed','cancelled','no_show','rescheduled')
            ),
            CONSTRAINT calendar_events_priority_chk CHECK (
                priority IN ('low','normal','high','critical')
            ),
            CONSTRAINT calendar_events_source_chk CHECK (
                source IN ('manual','suggestion','auto','imported')
            ),
            CONSTRAINT calendar_events_end_after_start CHECK (
                end_at IS NULL OR end_at >= start_at
            )
        )
        """
    )
    op.execute(
        """
        CREATE INDEX ix_calendar_events_user_start
            ON calendar_events (user_id, start_at)
        """
    )
    op.execute(
        """
        CREATE INDEX ix_calendar_events_user_status_start
            ON calendar_events (user_id, status, start_at)
            WHERE status IN ('scheduled','rescheduled')
        """
    )
    op.execute(
        """
        CREATE INDEX ix_calendar_events_user_job
            ON calendar_events (user_id, job_id) WHERE job_id IS NOT NULL
        """
    )
    op.execute(
        """
        CREATE INDEX ix_calendar_events_user_contact
            ON calendar_events (user_id, contact_id) WHERE contact_id IS NOT NULL
        """
    )
    op.execute(
        """
        CREATE INDEX ix_calendar_events_user_company
            ON calendar_events (user_id, company_id) WHERE company_id IS NOT NULL
        """
    )

    # updated_at touch trigger — keeps the column honest without app code
    # having to remember to set it on every PATCH.
    op.execute(
        """
        CREATE OR REPLACE FUNCTION calendar_events_touch_updated_at()
        RETURNS TRIGGER AS $$
        BEGIN
            NEW.updated_at = now();
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;

        CREATE TRIGGER calendar_events_touch_updated_at
        BEFORE UPDATE ON calendar_events
        FOR EACH ROW EXECUTE FUNCTION calendar_events_touch_updated_at();
        """
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS calendar_events_touch_updated_at ON calendar_events")
    op.execute("DROP FUNCTION IF EXISTS calendar_events_touch_updated_at()")
    op.execute("DROP TABLE IF EXISTS calendar_events")
