-- Issue #41 ("Download my data"): the automations' tasks about a person
-- (`tasks.about_person_id`, 0075) are found by the person, not by reading
-- every task of the club (the export, merging duplicate people, erasure).
CREATE INDEX tasks_about_person_idx ON public.tasks (about_person_id)
  WHERE about_person_id IS NOT NULL;
