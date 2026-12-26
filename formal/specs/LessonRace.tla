---- MODULE LessonRace ----
\* What is shown belongs to the lesson chosen last.
\*
\* Models apps/web/src/composables/useLessons.ts: choosing a lesson (from the
\* library or popstate) starts a fetch, and the response arrives later. The
\* old code assigned activeLesson/errorMessage from every response; the fixed
\* code clears the old lesson on choose and only accepts a response whose id
\* is still the chosen id.
EXTENDS TLC

Lessons == {"A", "B"}
None == "none"

CONSTANTS Guard, ClearOnStart

VARIABLES chosen, shown, pending, errorFor

vars == <<chosen, shown, pending, errorFor>>

Init ==
  /\ chosen = None
  /\ shown = None
  /\ pending = {}
  /\ errorFor = None

Choose(id) ==
  /\ id \in Lessons
  /\ chosen' = id
  /\ pending' = pending \cup {id}
  /\ shown' = IF ClearOnStart THEN None ELSE shown
  /\ errorFor' = None

Respond(id) ==
  /\ id \in pending
  /\ pending' = pending \ {id}
  /\ shown' = IF Guard
                THEN (IF id = chosen THEN id ELSE shown)
                ELSE id
  /\ UNCHANGED <<chosen, errorFor>>

Fail(id) ==
  /\ id \in pending
  /\ pending' = pending \ {id}
  /\ errorFor' = IF Guard
                   THEN (IF id = chosen THEN id ELSE errorFor)
                   ELSE id
  /\ UNCHANGED <<chosen, shown>>

Next == \E id \in Lessons : Choose(id) \/ Respond(id) \/ Fail(id)

Spec == Init /\ [][Next]_vars

ShownBelongs == shown = None \/ shown = chosen

ErrorBelongs == errorFor = None \/ errorFor = chosen

====
