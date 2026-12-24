-- Club budgets (P3.10, ADR 0076): a budget with a period of its own,
-- versions that are drafted, proposed and adopted, and lines per cost
-- centre (or the club) and account (with books) or budget category.
-- - An adopted version and its lines never change; lines change in a draft
--   only (the triggers below).
-- - `budget_categories.sources`: which of the modules' figures a category
--   collects when the club keeps no books (the API keeps each source in at
--   most one active category, so no amount is counted twice).
-- - `budget_papers`: PDFs for a meeting; the figures are kept as they were
--   asked for (`content`, no people) and the worker renders them.
-- - `meeting_agenda_items.key`: which item of the annual meeting a paper
--   belongs to (from the country pack's agenda template).
-- - Permissions club.budget.read and club.budget.manage; the groups'
--   follow from their cash desk's (decided in the API).

CREATE TABLE public.budget_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  -- Who adopts the club's budget, from the country pack until the club changes it.
  adopting_body text NOT NULL CONSTRAINT budget_settings_adopting_body
    CHECK (adopting_body IN ('annual_meeting', 'extraordinary_meeting', 'board')),
  -- Where generated papers go unless another folder is chosen.
  papers_folder_id uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT budget_settings_club_unique UNIQUE (club_id),
  CONSTRAINT budget_settings_folder_fk FOREIGN KEY (club_id, papers_folder_id)
    REFERENCES public.document_folders (club_id, id) ON DELETE SET NULL (papers_folder_id)
);
CREATE INDEX budget_settings_folder_idx ON public.budget_settings (papers_folder_id)
  WHERE papers_folder_id IS NOT NULL;

CREATE TABLE public.budget_categories (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  kind text NOT NULL CONSTRAINT budget_categories_kind CHECK (kind IN ('income', 'cost')),
  names jsonb NOT NULL CONSTRAINT budget_categories_names CHECK (names ?& ARRAY['sv', 'en', 'nb']),
  -- None: followed by hand (no module knows its outcome).
  sources text[] NOT NULL DEFAULT '{}' CONSTRAINT budget_categories_sources CHECK (
    sources <@ ARRAY['fees_membership', 'fees_training', 'fees_other', 'event_fees',
      'cash_desk_income', 'cash_desk_costs', 'claims', 'buyouts']::text[]),
  -- The accounts it stands for once the club keeps books.
  account_numbers text[] NOT NULL DEFAULT '{}'
    CONSTRAINT budget_categories_accounts CHECK (cardinality(account_numbers) <= 100),
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  -- The country pack's default it was seeded from.
  pack_key text CONSTRAINT budget_categories_pack_key CHECK (char_length(pack_key) BETWEEN 1 AND 40),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT budget_categories_club_id_unique UNIQUE (club_id, id)
);
CREATE INDEX budget_categories_club_idx ON public.budget_categories (club_id, kind, sort_order, id);
CREATE UNIQUE INDEX budget_categories_pack_unique ON public.budget_categories (club_id, pack_key)
  WHERE pack_key IS NOT NULL;

CREATE TABLE public.budgets (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  name text NOT NULL CONSTRAINT budgets_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  currency text NOT NULL CONSTRAINT budgets_currency CHECK (currency ~ '^[A-Z]{3}$'),
  mode text NOT NULL CONSTRAINT budgets_mode CHECK (mode IN ('accounts', 'categories')),
  -- Where the outcome comes from: the books, or the modules' own records.
  outcome_from text NOT NULL CONSTRAINT budgets_outcome_from CHECK (outcome_from IN ('books', 'modules')),
  -- Fees of the modules when invoiced (accrual) or when paid (cash).
  method text NOT NULL DEFAULT 'cash' CONSTRAINT budgets_method CHECK (method IN ('cash', 'accrual')),
  fiscal_year_id uuid,
  created_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT budgets_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT budgets_year_fk FOREIGN KEY (club_id, fiscal_year_id)
    REFERENCES public.accounting_fiscal_years (club_id, id) ON DELETE SET NULL (fiscal_year_id),
  -- One to eighteen whole calendar months (the books' sums are per month).
  CONSTRAINT budgets_whole_months CHECK (extract(day FROM starts_on) = 1
    AND ends_on = (date_trunc('month', ends_on::timestamp) + interval '1 month - 1 day')::date),
  CONSTRAINT budgets_length CHECK (ends_on > starts_on
    AND ends_on < (starts_on + interval '18 months')::date),
  CONSTRAINT budgets_accounts_from_books CHECK (mode = 'categories' OR outcome_from = 'books')
);
-- The club's budgets, and the one that covers a day.
CREATE INDEX budgets_club_idx ON public.budgets (club_id, id);
CREATE UNIQUE INDEX budgets_period_unique ON public.budgets (club_id, starts_on, ends_on);
-- Retention finds the budgets that ended long ago.
CREATE INDEX budgets_ends_on_idx ON public.budgets (ends_on, id);
CREATE INDEX budgets_year_idx ON public.budgets (fiscal_year_id) WHERE fiscal_year_id IS NOT NULL;
CREATE INDEX budgets_created_by_idx ON public.budgets (created_by_person_id)
  WHERE created_by_person_id IS NOT NULL;

CREATE TABLE public.budget_versions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  budget_id uuid NOT NULL,
  number integer NOT NULL CONSTRAINT budget_versions_number CHECK (number >= 1),
  status text NOT NULL DEFAULT 'draft'
    CONSTRAINT budget_versions_status CHECK (status IN ('draft', 'proposed', 'adopted', 'superseded')),
  note text CONSTRAINT budget_versions_note CHECK (char_length(btrim(note)) BETWEEN 1 AND 2000),
  proposed_at timestamptz,
  proposed_by_person_id uuid REFERENCES public.people (id),
  adopted_by_body text CONSTRAINT budget_versions_body
    CHECK (adopted_by_body IN ('annual_meeting', 'extraordinary_meeting', 'board')),
  adopted_on date,
  -- The meeting (an event or an activity) and its decision, when recorded there.
  event_id uuid,
  activity_id uuid,
  decision_id uuid,
  adoption_recorded_by_person_id uuid REFERENCES public.people (id),
  created_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT budget_versions_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT budget_versions_number_unique UNIQUE (budget_id, number),
  CONSTRAINT budget_versions_budget_fk FOREIGN KEY (club_id, budget_id) REFERENCES public.budgets (club_id, id),
  CONSTRAINT budget_versions_event_fk FOREIGN KEY (club_id, event_id)
    REFERENCES public.events (club_id, id) ON DELETE SET NULL (event_id),
  CONSTRAINT budget_versions_activity_fk FOREIGN KEY (club_id, activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE SET NULL (activity_id),
  CONSTRAINT budget_versions_decision_fk FOREIGN KEY (decision_id)
    REFERENCES public.meeting_decisions (id) ON DELETE SET NULL,
  CONSTRAINT budget_versions_one_meeting CHECK (event_id IS NULL OR activity_id IS NULL),
  CONSTRAINT budget_versions_proposed CHECK ((status = 'draft') = (proposed_at IS NULL)),
  CONSTRAINT budget_versions_adopted CHECK ((adopted_on IS NULL) = (adopted_by_body IS NULL)
    AND (status <> 'adopted' OR adopted_on IS NOT NULL)
    AND (status NOT IN ('draft', 'proposed') OR adopted_on IS NULL))
);
-- The version the follow-up compares with: one at a time; one draft at a time.
CREATE UNIQUE INDEX budget_versions_adopted_unique ON public.budget_versions (budget_id)
  WHERE status = 'adopted';
CREATE UNIQUE INDEX budget_versions_draft_unique ON public.budget_versions (budget_id)
  WHERE status = 'draft';
CREATE INDEX budget_versions_event_idx ON public.budget_versions (event_id) WHERE event_id IS NOT NULL;
CREATE INDEX budget_versions_activity_idx ON public.budget_versions (activity_id) WHERE activity_id IS NOT NULL;
CREATE INDEX budget_versions_decision_idx ON public.budget_versions (decision_id) WHERE decision_id IS NOT NULL;
CREATE INDEX budget_versions_proposed_by_idx ON public.budget_versions (proposed_by_person_id)
  WHERE proposed_by_person_id IS NOT NULL;
CREATE INDEX budget_versions_adoption_by_idx ON public.budget_versions (adoption_recorded_by_person_id)
  WHERE adoption_recorded_by_person_id IS NOT NULL;
CREATE INDEX budget_versions_created_by_idx ON public.budget_versions (created_by_person_id)
  WHERE created_by_person_id IS NOT NULL;

CREATE TABLE public.budget_lines (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  version_id uuid NOT NULL,
  -- The group whose line it is, and with books its cost centre; neither: the club itself.
  group_id uuid,
  cost_centre_id uuid,
  account_id uuid,
  category_id uuid,
  -- Income and costs are both positive; what it is follows the account or the category.
  amount_minor bigint NOT NULL
    CONSTRAINT budget_lines_amount CHECK (amount_minor BETWEEN -100000000000 AND 100000000000),
  -- The amount per month of the period; null: spread evenly.
  months bigint[] CONSTRAINT budget_lines_months
    CHECK (cardinality(months) BETWEEN 1 AND 18 AND array_position(months, NULL) IS NULL),
  -- The treasurer accepted the group's lines: only the treasurer changes them.
  locked boolean NOT NULL DEFAULT false,
  edited_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT budget_lines_version_fk FOREIGN KEY (club_id, version_id)
    REFERENCES public.budget_versions (club_id, id) ON DELETE CASCADE,
  CONSTRAINT budget_lines_group_fk FOREIGN KEY (club_id, group_id) REFERENCES public.groups (club_id, id),
  CONSTRAINT budget_lines_cost_centre_fk FOREIGN KEY (club_id, cost_centre_id)
    REFERENCES public.accounting_objects (club_id, id),
  CONSTRAINT budget_lines_account_fk FOREIGN KEY (club_id, account_id)
    REFERENCES public.accounting_accounts (club_id, id),
  CONSTRAINT budget_lines_category_fk FOREIGN KEY (club_id, category_id)
    REFERENCES public.budget_categories (club_id, id),
  CONSTRAINT budget_lines_what CHECK ((account_id IS NULL) <> (category_id IS NULL)),
  CONSTRAINT budget_lines_unique UNIQUE NULLS NOT DISTINCT
    (version_id, group_id, cost_centre_id, account_id, category_id)
);
CREATE INDEX budget_lines_group_idx ON public.budget_lines (group_id) WHERE group_id IS NOT NULL;
CREATE INDEX budget_lines_cost_centre_idx ON public.budget_lines (cost_centre_id) WHERE cost_centre_id IS NOT NULL;
CREATE INDEX budget_lines_account_idx ON public.budget_lines (account_id) WHERE account_id IS NOT NULL;
CREATE INDEX budget_lines_category_idx ON public.budget_lines (category_id) WHERE category_id IS NOT NULL;
CREATE INDEX budget_lines_edited_by_idx ON public.budget_lines (edited_by_person_id)
  WHERE edited_by_person_id IS NOT NULL;

CREATE TABLE public.budget_papers (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  budget_version_id uuid NOT NULL,
  kind text NOT NULL CONSTRAINT budget_papers_kind
    CHECK (kind IN ('proposal', 'follow_up', 'income_statement', 'balance_sheet')),
  event_id uuid,
  activity_id uuid,
  document_id uuid NOT NULL,
  document_version_id uuid NOT NULL,
  -- The figures when it was asked for: amounts, and names of groups, accounts and categories.
  content jsonb NOT NULL CONSTRAINT budget_papers_content CHECK (jsonb_typeof(content) = 'object'),
  requested_by_person_id uuid REFERENCES public.people (id),
  rendered_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT budget_papers_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT budget_papers_version_fk FOREIGN KEY (club_id, budget_version_id)
    REFERENCES public.budget_versions (club_id, id) ON DELETE CASCADE,
  CONSTRAINT budget_papers_event_fk FOREIGN KEY (club_id, event_id)
    REFERENCES public.events (club_id, id) ON DELETE SET NULL (event_id),
  CONSTRAINT budget_papers_activity_fk FOREIGN KEY (club_id, activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE SET NULL (activity_id),
  CONSTRAINT budget_papers_document_fk FOREIGN KEY (club_id, document_id) REFERENCES public.documents (club_id, id),
  CONSTRAINT budget_papers_document_version_fk FOREIGN KEY (club_id, document_version_id)
    REFERENCES public.document_versions (club_id, id)
);
CREATE INDEX budget_papers_version_idx ON public.budget_papers (budget_version_id, id);
CREATE INDEX budget_papers_event_idx ON public.budget_papers (event_id) WHERE event_id IS NOT NULL;
CREATE INDEX budget_papers_activity_idx ON public.budget_papers (activity_id) WHERE activity_id IS NOT NULL;
CREATE INDEX budget_papers_document_idx ON public.budget_papers (document_id);
CREATE INDEX budget_papers_document_version_idx ON public.budget_papers (document_version_id);
CREATE INDEX budget_papers_requested_by_idx ON public.budget_papers (requested_by_person_id)
  WHERE requested_by_person_id IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.budget_settings'), app.enable_updated_at('public.budget_settings'),
  history.enable_history('public.budget_settings');
SELECT app.enable_tenant_rls('public.budget_categories'), app.enable_updated_at('public.budget_categories'),
  history.enable_history('public.budget_categories');
SELECT app.enable_tenant_rls('public.budgets'), app.enable_updated_at('public.budgets'),
  history.enable_history('public.budgets');
SELECT app.enable_tenant_rls('public.budget_versions'), app.enable_updated_at('public.budget_versions'),
  history.enable_history('public.budget_versions');
SELECT app.enable_tenant_rls('public.budget_lines'), app.enable_updated_at('public.budget_lines'),
  history.enable_history('public.budget_lines');
SELECT app.enable_tenant_rls('public.budget_papers'), app.enable_updated_at('public.budget_papers'),
  history.enable_history('public.budget_papers');
REVOKE DELETE ON public.budget_settings, public.budget_categories FROM laganda_app, laganda_operator;
-- Retention (accounting:retention): a budget goes with the books of its period.
GRANT DELETE ON public.budgets, public.budget_versions, public.budget_lines, public.budget_papers
  TO laganda_retention;
--> statement-breakpoint

-- A version goes draft → proposed → adopted → superseded (a proposal that
-- another version replaced: proposed → superseded). What was adopted, when
-- and by whom never changes; only a draft is deleted, or any version by
-- retention once no country pack keeps books that long.
CREATE FUNCTION app.budget_versions_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' AND NOT (current_user = 'laganda_retention' AND EXISTS (
      SELECT 1 FROM public.budgets b
      WHERE b.id = OLD.budget_id AND b.ends_on < (current_date - interval '5 years')::date)) THEN
      RAISE EXCEPTION 'budget version % is kept', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.budget_id IS DISTINCT FROM OLD.budget_id OR NEW.club_id IS DISTINCT FROM OLD.club_id
    OR NEW.number IS DISTINCT FROM OLD.number
    OR (NEW.status IS DISTINCT FROM OLD.status AND (OLD.status, NEW.status) NOT IN (
      ('draft', 'proposed'), ('proposed', 'adopted'), ('proposed', 'superseded'), ('adopted', 'superseded')))
  THEN
    RAISE EXCEPTION 'budget version % cannot change that way', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  -- The people columns may change (merging duplicates), and a reference to a deleted meeting is cleared.
  IF OLD.status IN ('adopted', 'superseded') AND (
    NEW.note IS DISTINCT FROM OLD.note OR NEW.proposed_at IS DISTINCT FROM OLD.proposed_at
    OR NEW.adopted_on IS DISTINCT FROM OLD.adopted_on
    OR NEW.adopted_by_body IS DISTINCT FROM OLD.adopted_by_body
    OR (NEW.event_id IS DISTINCT FROM OLD.event_id AND NEW.event_id IS NOT NULL)
    OR (NEW.activity_id IS DISTINCT FROM OLD.activity_id AND NEW.activity_id IS NOT NULL)
    OR (NEW.decision_id IS DISTINCT FROM OLD.decision_id AND NEW.decision_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'budget version % is adopted and locked', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER budget_versions_guard BEFORE UPDATE OR DELETE ON public.budget_versions
  FOR EACH ROW EXECUTE FUNCTION app.budget_versions_guard();

-- Lines change in a draft only. The version is locked FOR SHARE: several
-- groups fill in their lines at once, and a proposal waits for them (its
-- update of the version conflicts), so no line changes after it.
CREATE FUNCTION app.budget_lines_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_status text;
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'laganda_retention' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.version_id IS DISTINCT FROM OLD.version_id THEN
      RAISE EXCEPTION 'a budget line stays in its version' USING ERRCODE = 'check_violation';
    END IF;
    -- Merging duplicate people moves who edited it, in any version.
    IF (NEW.group_id, NEW.cost_centre_id, NEW.account_id, NEW.category_id, NEW.amount_minor, NEW.months,
        NEW.locked) IS NOT DISTINCT FROM (OLD.group_id, OLD.cost_centre_id, OLD.account_id,
        OLD.category_id, OLD.amount_minor, OLD.months, OLD.locked) THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT status INTO v_status FROM public.budget_versions
  WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.version_id ELSE NEW.version_id END FOR SHARE;
  -- No version: it is being deleted (a draft, budget_versions_guard).
  IF v_status <> 'draft' THEN
    RAISE EXCEPTION 'the lines of a % budget version cannot be changed', v_status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
CREATE TRIGGER budget_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON public.budget_lines
  FOR EACH ROW EXECUTE FUNCTION app.budget_lines_guard();
--> statement-breakpoint

-- What an agenda item is for, from the template it was made from.
ALTER TABLE public.meeting_agenda_items ADD COLUMN key text
  CONSTRAINT meeting_agenda_items_key CHECK (key IN ('budget', 'annual_report'));
--> statement-breakpoint

-- The outcome of a period without books: each module's records by date.
CREATE INDEX fee_invoices_issue_date_idx ON public.fee_invoices (club_id, issue_date);
CREATE INDEX fee_invoice_payments_paid_on_idx ON public.fee_invoice_payments (club_id, paid_on);
CREATE INDEX payments_paid_at_idx ON public.payments (club_id, paid_at) WHERE paid_at IS NOT NULL;
CREATE INDEX payment_refunds_refunded_at_idx ON public.payment_refunds (club_id, refunded_at)
  WHERE refunded_at IS NOT NULL;
--> statement-breakpoint

-- The role template: what there was, plus this package's permissions. The
-- earlier function is kept under another name instead of copying its list,
-- so whatever an earlier migration added stays.
ALTER FUNCTION app.builtin_role_template() RENAME TO builtin_role_template_before_0102;
CREATE FUNCTION app.builtin_role_template()
  RETURNS TABLE (template_key text, scope text, permission text)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM app.builtin_role_template_before_0102()
  UNION ALL
  SELECT * FROM (VALUES
    ('treasurer', 'club', 'club.budget.read'),
    ('treasurer', 'club', 'club.budget.manage'),
    ('chair', 'club', 'club.budget.read'),
    ('vice_chair', 'club', 'club.budget.read'),
    ('board_member', 'club', 'club.budget.read'),
    ('auditor', 'club', 'club.budget.read')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission IN ('club.budget.read', 'club.budget.manage')
ON CONFLICT (club_type_role_id, permission) DO NOTHING;

DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    WITH added AS (
      INSERT INTO public.role_permissions (club_id, role_id, permission)
      SELECT v_club, r.id, t.permission
      FROM app.builtin_role_template() t
      JOIN public.roles r ON r.club_id = v_club AND r.scope = t.scope AND r.template_key = t.template_key
      WHERE t.permission IN ('club.budget.read', 'club.budget.manage')
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
